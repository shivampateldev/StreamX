import { randomUUID } from 'node:crypto';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { CHAT_MAX_LENGTH, type ChatMessage } from '@streamx/shared';

interface SocketEvent {
  requestContext: { connectionId?: string; routeKey: string; domainName?: string; stage?: string };
  queryStringParameters?: Record<string, string | undefined> | null;
  headers?: Record<string, string | undefined> | null;
  body?: string | null;
}

interface ConnectionRecord {
  connectionId: string;
  broadcastId?: string;
  userId?: string;
  displayName?: string;
  isHost?: boolean;
  endpoint?: string;
}

/**
 * Browsers cannot set headers on a WebSocket, so the client sends its access token as a
 * subprotocol ("streamx.v1, auth.<token>") instead of in the URL, where it would end up in
 * access logs, proxies and browser history.
 */
export const STREAMX_PROTOCOL = 'streamx.v1';
const TOKEN_PREFIX = 'auth.';
/** Minimum gap between two chat messages from one connection. */
export const CHAT_INTERVAL_MS = 1000;
/** Chat history is kept for a week, then DynamoDB's TTL removes it. */
const CHAT_RETENTION_SECONDS = 7 * 24 * 60 * 60;

export function readSubprotocols(headers: SocketEvent['headers']): { offered: boolean; token?: string } {
  const raw = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === 'sec-websocket-protocol')?.[1];
  const protocols = (raw ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  const token = protocols.find((value) => value.startsWith(TOKEN_PREFIX))?.slice(TOKEN_PREFIX.length);
  return { offered: protocols.includes(STREAMX_PROTOCOL), token: token || undefined };
}

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const verifier = CognitoJwtVerifier.create({
  userPoolId: process.env.COGNITO_USER_POOL_ID ?? '',
  tokenUse: 'access',
  clientId: process.env.COGNITO_CLIENT_ID ?? '',
});
const connectionsTable = process.env.CONNECTIONS_TABLE ?? 'streamx-connections';
const broadcastsTable = process.env.BROADCASTS_TABLE ?? 'streamx-broadcasts';
const chatTable = process.env.CHAT_TABLE ?? 'streamx-chat';
const transcriptsTable = process.env.TRANSCRIPTS_TABLE ?? 'streamx-transcripts';

/**
 * Access tokens carry no name, so the chat display name comes from Cognito's userInfo
 * endpoint (allowed by the openid scope). Falls back to a generic name if unreachable.
 */
async function displayNameFor(token: string, userId: string): Promise<string> {
  const domain = process.env.COGNITO_DOMAIN;
  if (!domain) return 'Viewer';
  try {
    const response = await fetch(`${domain.replace(/\/+$/, '')}/oauth2/userInfo`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) return 'Viewer';
    const profile = await response.json() as { sub?: string; name?: string; email?: string };
    if (profile.sub !== userId) return 'Viewer';
    return (profile.name || profile.email?.split('@')[0] || 'Viewer').slice(0, 60);
  } catch {
    return 'Viewer';
  }
}

async function postTo(endpoint: string, connectionId: string, message: unknown) {
  await new ApiGatewayManagementApiClient({ endpoint }).send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify(message)) }));
}

/** Sends a message to everyone connected to a broadcast, removing connections that are gone. */
async function broadcastTo(broadcastId: string, message: unknown) {
  const clients = await doc.send(new QueryCommand({ TableName: connectionsTable, IndexName: 'broadcastId-index', KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': broadcastId } }));
  await Promise.all((clients.Items ?? []).map(async (item) => {
    const target = item as { connectionId: string; endpoint: string };
    try { await postTo(target.endpoint, target.connectionId, message); }
    catch (error) {
      if (error && typeof error === 'object' && '$metadata' in error && (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 410) await doc.send(new DeleteCommand({ TableName: connectionsTable, Key: { connectionId: target.connectionId } }));
      else console.warn('Could not deliver realtime event', error);
    }
  }));
}

async function sendChat(record: ConnectionRecord & { broadcastId: string; endpoint: string }, payload: { broadcastId?: string; text?: unknown } | undefined) {
  const reply = (message: string) => postTo(record.endpoint, record.connectionId, { type: 'CHAT_ERROR', payload: { message } });
  if (!record.userId) { await reply('Sign in to chat.'); return { statusCode: 403, body: 'Sign in to chat.' }; }
  if (payload?.broadcastId !== record.broadcastId) return { statusCode: 400, body: 'Chat broadcast does not match this connection.' };
  const text = typeof payload.text === 'string' ? payload.text.replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > CHAT_MAX_LENGTH) { await reply(`Messages must be 1 to ${CHAT_MAX_LENGTH} characters.`); return { statusCode: 400, body: 'Invalid chat message.' }; }

  // One message per second per connection, enforced atomically on the connection record.
  const now = Date.now();
  try {
    await doc.send(new UpdateCommand({ TableName: connectionsTable, Key: { connectionId: record.connectionId }, UpdateExpression: 'SET lastChatAt = :now', ConditionExpression: 'attribute_not_exists(lastChatAt) OR lastChatAt < :cutoff', ExpressionAttributeValues: { ':now': now, ':cutoff': now - CHAT_INTERVAL_MS } }));
  } catch (error) {
    if (error && typeof error === 'object' && 'name' in error && error.name === 'ConditionalCheckFailedException') { await reply('You are sending messages too quickly.'); return { statusCode: 429, body: 'Slow down.' }; }
    throw error;
  }

  const sentAt = new Date(now).toISOString();
  const message: ChatMessage = { messageId: `${sentAt}#${randomUUID().slice(0, 8)}`, broadcastId: record.broadcastId, userName: record.displayName ?? 'Viewer', isHost: Boolean(record.isHost), text, sentAt };
  await doc.send(new PutCommand({ TableName: chatTable, Item: { ...message, userId: record.userId, expiresAt: Math.floor(now / 1000) + CHAT_RETENTION_SECONDS } }));
  await broadcastTo(record.broadcastId, { type: 'CHAT_MESSAGE', payload: message });
  return { statusCode: 200, body: 'Message sent.' };
}

export async function handler(event: SocketEvent) {
  const { connectionId, routeKey, domainName, stage } = event.requestContext;
  if (!connectionId) return { statusCode: 400, body: 'Missing connection ID.' };

  if (routeKey === '$connect') {
    const broadcastId = event.queryStringParameters?.broadcastId;
    const { offered, token } = readSubprotocols(event.headers);
    if (!broadcastId || broadcastId.length > 128) return { statusCode: 400, body: 'A broadcast ID is required.' };
    // Signed-out viewers may connect to receive updates; they cannot publish anything.
    // A token that is present must be valid, so an expired session is not silently downgraded.
    let userId: string | undefined;
    if (token) {
      try { userId = (await verifier.verify(token)).sub; }
      catch { return { statusCode: 401, body: 'Sign in again to join realtime updates.' }; }
    }
    // Only real broadcasts get connections, so made-up IDs cannot fill the table.
    const broadcast = await doc.send(new GetCommand({ TableName: broadcastsTable, Key: { broadcastId }, ProjectionExpression: 'broadcastId, hostId' }));
    if (!broadcast.Item) return { statusCode: 404, body: 'Broadcast not found.' };
    const displayName = userId && token ? await displayNameFor(token, userId) : undefined;
    const endpoint = `https://${domainName}/${stage}`;
    await doc.send(new PutCommand({ TableName: connectionsTable, Item: { connectionId, broadcastId, userId, displayName, isHost: Boolean(userId) && broadcast.Item.hostId === userId, anonymous: !userId, endpoint, connectedAt: new Date().toISOString(), expiresAt: Math.floor(Date.now() / 1000) + 2 * 60 * 60 } }));
    // A browser that offered subprotocols closes the socket unless one is echoed back.
    return { statusCode: 200, body: 'Connected.', ...(offered ? { headers: { 'Sec-WebSocket-Protocol': STREAMX_PROTOCOL } } : {}) };
  }

  if (routeKey === '$disconnect') {
    await doc.send(new DeleteCommand({ TableName: connectionsTable, Key: { connectionId } }));
    return { statusCode: 200, body: 'Disconnected.' };
  }

  const connection = await doc.send(new GetCommand({ TableName: connectionsTable, Key: { connectionId } }));
  const record = connection.Item as ConnectionRecord | undefined;
  if (!record?.broadcastId || !record.endpoint) return { statusCode: 410, body: 'Realtime session expired.' };
  const active = record as ConnectionRecord & { broadcastId: string; endpoint: string };
  let message: { type?: string; payload?: { broadcastId?: string; text?: unknown; isMock?: boolean; isFinal?: boolean; timestamp?: unknown; language?: unknown } };
  try { message = JSON.parse(event.body ?? '') as typeof message; }
  catch { return { statusCode: 400, body: 'Message must be valid JSON.' }; }

  if (message.type === 'PING') {
    await postTo(active.endpoint, connectionId, { type: 'PONG', payload: { timestamp: Date.now() } });
    return { statusCode: 200, body: 'Pong.' };
  }

  if (message.type === 'CHAT_SEND') return sendChat(active, message.payload);

  if (message.type !== 'TRANSCRIPT') return { statusCode: 403, body: 'This event must be submitted through the application API.' };
  const broadcast = await doc.send(new GetCommand({ TableName: broadcastsTable, Key: { broadcastId: active.broadcastId } }));
  if (!active.userId || (broadcast.Item as { hostId?: string } | undefined)?.hostId !== active.userId) return { statusCode: 403, body: 'Only the broadcaster can publish captions.' };
  if (message.payload?.broadcastId !== active.broadcastId) return { statusCode: 400, body: 'Caption broadcast does not match this connection.' };
  if (typeof message.payload.text !== 'string' || message.payload.text.length > 800 || message.payload.isMock) return { statusCode: 400, body: 'A valid production caption segment is required.' };

  // Finished caption lines are saved so the host can read or download the transcript later.
  if (message.payload.isFinal && message.payload.text.trim()) {
    const now = new Date();
    const spokenAt = typeof message.payload.timestamp === 'string' && !Number.isNaN(Date.parse(message.payload.timestamp)) ? new Date(message.payload.timestamp).toISOString() : now.toISOString();
    const language = typeof message.payload.language === 'string' ? message.payload.language.slice(0, 20) : undefined;
    await doc.send(new PutCommand({ TableName: transcriptsTable, Item: { broadcastId: active.broadcastId, timestamp: `${now.toISOString()}#${randomUUID().slice(0, 8)}`, spokenAt, text: message.payload.text.trim(), language } }));
  }
  await broadcastTo(active.broadcastId, { type: message.type, payload: message.payload });
  return { statusCode: 200, body: 'Caption published.' };
}
