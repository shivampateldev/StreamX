import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { ApiGatewayManagementApiClient, PostToConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import { CognitoJwtVerifier } from 'aws-jwt-verify';

interface SocketEvent {
  requestContext: { connectionId?: string; routeKey: string; domainName?: string; stage?: string };
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
}

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const verifier = CognitoJwtVerifier.create({
  userPoolId: process.env.COGNITO_USER_POOL_ID ?? '',
  tokenUse: 'access',
  clientId: process.env.COGNITO_CLIENT_ID ?? '',
});
const connectionsTable = process.env.CONNECTIONS_TABLE ?? 'streamx-connections';
const broadcastsTable = process.env.BROADCASTS_TABLE ?? 'streamx-broadcasts';

export async function handler(event: SocketEvent) {
  const { connectionId, routeKey, domainName, stage } = event.requestContext;
  if (!connectionId) return { statusCode: 400, body: 'Missing connection ID.' };

  if (routeKey === '$connect') {
    const broadcastId = event.queryStringParameters?.broadcastId;
    const token = event.queryStringParameters?.token;
    if (!broadcastId || !token) return { statusCode: 401, body: 'A signed-in viewer and broadcast ID are required.' };
    try {
      const claims = await verifier.verify(token);
      const endpoint = `https://${domainName}/${stage}`;
      await doc.send(new PutCommand({ TableName: connectionsTable, Item: { connectionId, broadcastId, userId: claims.sub, endpoint, connectedAt: new Date().toISOString(), expiresAt: Math.floor(Date.now() / 1000) + 2 * 60 * 60 } }));
      return { statusCode: 200, body: 'Connected.' };
    } catch {
      return { statusCode: 401, body: 'Sign in again to join realtime updates.' };
    }
  }

  if (routeKey === '$disconnect') {
    await doc.send(new DeleteCommand({ TableName: connectionsTable, Key: { connectionId } }));
    return { statusCode: 200, body: 'Disconnected.' };
  }

  const connection = await doc.send(new GetCommand({ TableName: connectionsTable, Key: { connectionId } }));
  const record = connection.Item as { broadcastId?: string; userId?: string; endpoint?: string } | undefined;
  if (!record?.broadcastId || !record.userId || !record.endpoint) return { statusCode: 410, body: 'Realtime session expired.' };
  let message: { type?: string; payload?: { broadcastId?: string; text?: string; isMock?: boolean } };
  try { message = JSON.parse(event.body ?? '') as typeof message; }
  catch { return { statusCode: 400, body: 'Message must be valid JSON.' }; }

  if (message.type === 'PING') {
    const client = new ApiGatewayManagementApiClient({ endpoint: record.endpoint });
    await client.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify({ type: 'PONG', payload: { timestamp: Date.now() } })) }));
    return { statusCode: 200, body: 'Pong.' };
  }

  const webrtcTypes = new Set(['WEBRTC_JOIN', 'WEBRTC_OFFER', 'WEBRTC_ANSWER', 'WEBRTC_ICE', 'WEBRTC_LEAVE']);
  if (message.type && webrtcTypes.has(message.type)) {
    if (message.payload?.broadcastId !== record.broadcastId) {
      return { statusCode: 400, body: 'Signaling broadcast does not match this connection.' };
    }
    if (message.type === 'WEBRTC_OFFER') {
      const broadcast = await doc.send(new GetCommand({ TableName: broadcastsTable, Key: { broadcastId: record.broadcastId } }));
      if ((broadcast.Item as { hostId?: string } | undefined)?.hostId !== record.userId) {
        return { statusCode: 403, body: 'Only the broadcaster can send WebRTC offers.' };
      }
    }
    const clients = await doc.send(new QueryCommand({ TableName: connectionsTable, IndexName: 'broadcastId-index', KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': record.broadcastId } }));
    await Promise.all((clients.Items ?? []).map(async (item) => {
      const target = item as { connectionId: string; endpoint: string };
      if (target.connectionId === connectionId) return;
      try {
        await new ApiGatewayManagementApiClient({ endpoint: target.endpoint }).send(
          new PostToConnectionCommand({ ConnectionId: target.connectionId, Data: Buffer.from(JSON.stringify(message)) })
        );
      } catch (error) {
        if (error && typeof error === 'object' && '$metadata' in error && (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 410) {
          await doc.send(new DeleteCommand({ TableName: connectionsTable, Key: { connectionId: target.connectionId } }));
        }
      }
    }));
    return { statusCode: 200, body: 'Signaling relayed.' };
  }

  if (message.type !== 'TRANSCRIPT') return { statusCode: 403, body: 'This event must be submitted through the application API.' };
  const broadcast = await doc.send(new GetCommand({ TableName: broadcastsTable, Key: { broadcastId: record.broadcastId } }));
  if ((broadcast.Item as { hostId?: string } | undefined)?.hostId !== record.userId) return { statusCode: 403, body: 'Only the broadcaster can publish captions.' };
  if (message.payload?.broadcastId !== record.broadcastId) return { statusCode: 400, body: 'Caption broadcast does not match this connection.' };
  if (typeof message.payload.text !== 'string' || message.payload.text.length > 800 || message.payload.isMock) return { statusCode: 400, body: 'A valid production caption segment is required.' };

  const clients = await doc.send(new QueryCommand({ TableName: connectionsTable, IndexName: 'broadcastId-index', KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': record.broadcastId } }));
  await Promise.all((clients.Items ?? []).map(async (item) => {
    const target = item as { connectionId: string; endpoint: string };
    try { await new ApiGatewayManagementApiClient({ endpoint: target.endpoint }).send(new PostToConnectionCommand({ ConnectionId: target.connectionId, Data: Buffer.from(JSON.stringify({ type: message.type, payload: message.payload })) })); }
    catch (error) {
      if (error && typeof error === 'object' && '$metadata' in error && (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 410) await doc.send(new DeleteCommand({ TableName: connectionsTable, Key: { connectionId: target.connectionId } }));
      else console.warn('Could not deliver realtime event', error);
    }
  }));
  return { statusCode: 200, body: 'Caption published.' };
}
