import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { CloudWatchClient, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { CreateChannelCommand, DeleteChannelCommand, GetStreamCommand, GetStreamKeyCommand, GetStreamSessionCommand, IvsClient, ListTagsForResourceCommand, StopStreamCommand } from '@aws-sdk/client-ivs';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { validateCreateBroadcast, validateCreatePoll } from '@streamx/validation';
import type { Broadcast, BroadcastStatus, ChatMessage, Poll, StreamHealth, StreamMetric, TranscriptLine } from '@streamx/shared';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const ivs = new IvsClient({});
const cloudWatch = new CloudWatchClient({});
const s3 = new S3Client({});
const table = {
  broadcasts: process.env.BROADCASTS_TABLE ?? 'streamx-broadcasts',
  polls: process.env.POLLS_TABLE ?? 'streamx-polls',
  votes: process.env.VOTES_TABLE ?? 'streamx-votes',
  chat: process.env.CHAT_TABLE ?? 'streamx-chat',
  transcripts: process.env.TRANSCRIPTS_TABLE ?? 'streamx-transcripts',
};

class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

function response(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, body: JSON.stringify(body) };
}

function bodyOf(event: APIGatewayProxyEventV2): Record<string, unknown> {
  if (!event.body) return {};
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch { throw new HttpError(400, 'Request body must be a JSON object.'); }
}

function claimsOf(event: APIGatewayProxyEventV2): Record<string, unknown> | undefined {
  return (event.requestContext as typeof event.requestContext & { authorizer?: { jwt?: { claims?: Record<string, unknown> } } }).authorizer?.jwt?.claims;
}

function userOf(event: APIGatewayProxyEventV2): { userId: string; email?: string; name?: string } {
  const claims = claimsOf(event);
  const userId = claims?.sub;
  if (typeof userId !== 'string' || !userId) throw new HttpError(401, 'Sign in to continue.');
  return { userId, email: typeof claims?.email === 'string' ? claims.email : undefined, name: typeof claims?.name === 'string' ? claims.name : undefined };
}

export const ADMIN_GROUP = 'admins';

/**
 * Cognito puts group membership in the `cognito:groups` claim. The HTTP API authorizer
 * passes array claims as a string such as "[admins editors]", so both forms are accepted.
 */
export function groupsOf(event: APIGatewayProxyEventV2): string[] {
  const raw = claimsOf(event)?.['cognito:groups'];
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== 'string') return [];
  return raw.replace(/^\[|\]$/g, '').split(/[\s,]+/).map((group) => group.replace(/^"|"$/g, '')).filter(Boolean);
}

function requireAdmin(event: APIGatewayProxyEventV2): string {
  const { userId } = userOf(event);
  if (!groupsOf(event).includes(ADMIN_GROUP)) throw new HttpError(403, 'Administrator access is required.');
  return userId;
}

/**
 * Access tokens carry no name or email, so the display name comes from Cognito's userInfo
 * endpoint (allowed by the openid scope). Falls back quietly if it is unreachable.
 */
async function profileOf(event: APIGatewayProxyEventV2): Promise<{ userId: string; email?: string; name?: string }> {
  const user = userOf(event);
  const domain = process.env.COGNITO_DOMAIN;
  const authorization = Object.entries(event.headers ?? {}).find(([name]) => name.toLowerCase() === 'authorization')?.[1];
  if (!domain || !authorization) return user;
  try {
    const response = await fetch(`${domain.replace(/\/+$/, '')}/oauth2/userInfo`, { headers: { authorization }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) return user;
    const profile = await response.json() as { sub?: string; email?: string; name?: string };
    if (profile.sub !== user.userId) return user;
    return { userId: user.userId, email: profile.email ?? user.email, name: profile.name ?? user.name };
  } catch {
    return user;
  }
}

export const CHAT_HISTORY_LIMIT = 50;

/** The latest chat messages, oldest first, without the senders' account IDs. */
async function recentChat(broadcastId: string): Promise<ChatMessage[]> {
  const result = await doc.send(new QueryCommand({ TableName: table.chat, KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': broadcastId }, ScanIndexForward: false, Limit: CHAT_HISTORY_LIMIT }));
  return (result.Items ?? []).reverse().map((item) => ({
    messageId: String(item.messageId), broadcastId: String(item.broadcastId), userName: String(item.userName ?? 'Viewer'),
    isHost: Boolean(item.isHost), text: String(item.text ?? ''), sentAt: String(item.sentAt),
  }));
}

async function listAllBroadcasts(): Promise<Broadcast[]> {
  const items: StoredBroadcast[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(new ScanCommand({ TableName: table.broadcasts, ExclusiveStartKey: startKey, Limit: 200 }));
    items.push(...((page.Items ?? []) as StoredBroadcast[]));
    startKey = page.LastEvaluatedKey;
  } while (startKey && items.length < 1000);
  return items.map(ownerView).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

/** Ends any live or interrupted broadcast: stops its IVS stream and marks it ENDED. */
async function forceEndBroadcast(broadcastId: string) {
  const broadcast = await findBroadcast(broadcastId);
  if (!ENDABLE_STATUSES.includes(broadcast.status)) throw new HttpError(409, 'This broadcast is not live.');
  if (broadcast.channelArn) {
    try { await ivs.send(new StopStreamCommand({ channelArn: broadcast.channelArn })); }
    catch (error) { if (errorName(error) !== 'ChannelNotBroadcasting') throw error; }
  }
  try {
    await doc.send(new UpdateCommand({ TableName: table.broadcasts, Key: { broadcastId }, UpdateExpression: 'SET #status = :ended, endedAt = :now, endedBy = :admin', ConditionExpression: '#status IN (:live, :interrupted)', ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':ended': 'ENDED', ':now': new Date().toISOString(), ':admin': 'administrator', ':live': 'LIVE', ':interrupted': 'INTERRUPTED' } }));
  } catch (error) {
    if (errorName(error) !== 'ConditionalCheckFailedException') throw error;
  }
  await publish({ type: 'BROADCAST_STATUS', payload: { broadcastId, status: 'ENDED' }, broadcastId });
  return { broadcastId, status: 'ENDED' as const };
}

function pathId(event: APIGatewayProxyEventV2): string {
  const id = event.pathParameters?.broadcastId;
  if (!id || id.length > 128) throw new HttpError(400, 'A valid broadcast ID is required.');
  return id;
}

type StoredBroadcast = Broadcast & { streamKeyArn?: string; channelName?: string };

async function findBroadcast(broadcastId: string): Promise<StoredBroadcast> {
  const result = await doc.send(new GetCommand({ TableName: table.broadcasts, Key: { broadcastId }, ConsistentRead: true }));
  if (!result.Item) throw new HttpError(404, 'Broadcast not found.');
  return result.Item as StoredBroadcast;
}

/** What anyone with a viewer link may see: no host account ID, ingest server or channel details. */
function publicView(broadcast: StoredBroadcast): Broadcast {
  const { broadcastId, hostName, title, description, thumbnailUrl, status, playbackUrl, createdAt, startedAt, endedAt } = broadcast;
  return { broadcastId, hostName, title, description, thumbnailUrl, status, playbackUrl, createdAt, startedAt, endedAt };
}

/** What the broadcast's owner sees: everything except the stream key's ARN. */
function ownerView(broadcast: StoredBroadcast): Broadcast {
  const { streamKeyArn: _streamKeyArn, ...rest } = broadcast;
  return rest;
}

async function ownedBroadcast(broadcastId: string, userId: string) {
  const broadcast = await findBroadcast(broadcastId);
  if (broadcast.hostId !== userId) throw new HttpError(403, 'Only the broadcaster can manage this broadcast.');
  return broadcast;
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

/** Each broadcast owns an IVS channel, so unfinished broadcasts per account are capped. */
export const maxOpenBroadcasts = () => Math.max(1, Number(process.env.MAX_OPEN_BROADCASTS ?? 5) || 5);

async function countOpenBroadcasts(userId: string): Promise<number> {
  const result = await doc.send(new QueryCommand({ TableName: table.broadcasts, IndexName: 'hostId-index', KeyConditionExpression: 'hostId = :hostId', FilterExpression: '#status <> :ended', ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':hostId': userId, ':ended': 'ENDED' }, Select: 'COUNT' }));
  return result.Count ?? 0;
}

async function createBroadcast(input: Record<string, unknown>, user: { userId: string; email?: string; name?: string }) {
  const validation = validateCreateBroadcast(input);
  if (!validation.valid || !validation.data) throw new HttpError(400, validation.errors[0] ?? 'Invalid broadcast details.');
  // In AWS mode a thumbnail can only be the user's own upload, so it cannot point anywhere else.
  const ownMedia = `${process.env.MEDIA_CDN_URL}/media/${user.userId}/`;
  if (validation.data.thumbnailUrl && (!process.env.MEDIA_CDN_URL || !validation.data.thumbnailUrl.startsWith(ownMedia) || validation.data.thumbnailUrl.includes('..'))) throw new HttpError(400, 'The thumbnail must be an image you uploaded.');
  const limit = maxOpenBroadcasts();
  if (await countOpenBroadcasts(user.userId) >= limit) throw new HttpError(429, `You can have at most ${limit} broadcasts that are not ended. End or delete one first.`);
  const broadcastId = `bc_${randomUUID()}`;
  const channelName = `streamx-${broadcastId.slice(-12)}`;
  const created = await ivs.send(new CreateChannelCommand({ name: channelName, latencyMode: 'LOW', type: 'STANDARD', authorized: false, tags: { application: 'StreamX', broadcastId, ownerId: user.userId } }));
  const channel = created.channel;
  if (!channel?.arn || !channel.playbackUrl || !channel.ingestEndpoint || !created.streamKey?.arn) {
    throw new Error('Amazon IVS did not return complete channel configuration.');
  }
  const broadcast: Broadcast & { streamKeyArn: string; channelName: string } = {
    ...validation.data,
    broadcastId,
    hostId: user.userId,
    hostName: user.name ?? user.email?.split('@')[0] ?? 'Broadcaster',
    status: 'READY',
    channelArn: channel.arn,
    playbackUrl: channel.playbackUrl,
    ingestEndpoint: channel.ingestEndpoint,
    streamKeyArn: created.streamKey.arn,
    channelName,
    createdAt: new Date().toISOString(),
  };
  await doc.send(new PutCommand({ TableName: table.broadcasts, Item: broadcast, ConditionExpression: 'attribute_not_exists(broadcastId)' }));
  return broadcast;
}

async function deleteKeys(tableName: string, keys: Array<Record<string, unknown>>) {
  for (let index = 0; index < keys.length; index += 25) {
    let pending: Array<{ DeleteRequest: { Key: Record<string, unknown> } }> = keys.slice(index, index + 25).map((Key) => ({ DeleteRequest: { Key } }));
    for (let attempt = 0; pending.length && attempt < 5; attempt += 1) {
      const result = await doc.send(new BatchWriteCommand({ RequestItems: { [tableName]: pending } }));
      pending = (result.UnprocessedItems?.[tableName] ?? []) as typeof pending;
    }
    if (pending.length) throw new Error('DynamoDB did not finish deleting broadcast data.');
  }
}

/** Deletes every item of a broadcast from a table keyed by broadcastId plus a sort key. */
async function deletePartition(tableName: string, broadcastId: string, sortKey: string) {
  let start: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(new QueryCommand({ TableName: tableName, KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': broadcastId }, ProjectionExpression: '#pk, #sk', ExpressionAttributeNames: { '#pk': 'broadcastId', '#sk': sortKey }, ExclusiveStartKey: start }));
    await deleteKeys(tableName, (page.Items ?? []).map((item) => ({ broadcastId: item.broadcastId, [sortKey]: item[sortKey] })));
    start = page.LastEvaluatedKey;
  } while (start);
}

async function deleteBroadcast(broadcastId: string, userId: string) {
  const broadcast = await ownedBroadcast(broadcastId, userId);
  if (ENDABLE_STATUSES.includes(broadcast.status)) throw new HttpError(409, 'End the broadcast before deleting it.');
  if (broadcast.channelArn) {
    try { await ivs.send(new DeleteChannelCommand({ arn: broadcast.channelArn })); }
    catch (error) {
      const name = errorName(error);
      if (name === 'ConflictException') throw new HttpError(409, 'Amazon IVS reports this channel is still streaming. Stop the stream first.');
      if (name !== 'ResourceNotFoundException') throw error;
    }
  }
  const polls = await listPolls(broadcastId);
  for (const poll of polls) {
    const votes = await doc.send(new QueryCommand({ TableName: table.votes, KeyConditionExpression: 'pollId = :pollId', ExpressionAttributeValues: { ':pollId': poll.pollId }, ProjectionExpression: 'pollId, userId' }));
    await deleteKeys(table.votes, (votes.Items ?? []).map((vote) => ({ pollId: vote.pollId, userId: vote.userId })));
  }
  await deleteKeys(table.polls, polls.map((poll) => ({ pollId: poll.pollId })));
  await deletePartition(table.chat, broadcastId, 'messageId');
  await deletePartition(table.transcripts, broadcastId, 'timestamp');
  const mediaPrefix = `${process.env.MEDIA_CDN_URL}/media/${userId}/`;
  if (process.env.MEDIA_BUCKET && broadcast.thumbnailUrl?.startsWith(mediaPrefix)) {
    await s3.send(new DeleteObjectCommand({ Bucket: process.env.MEDIA_BUCKET, Key: broadcast.thumbnailUrl.slice(`${process.env.MEDIA_CDN_URL}/`.length) }));
  }
  await doc.send(new DeleteCommand({ TableName: table.broadcasts, Key: { broadcastId }, ConditionExpression: 'hostId = :hostId', ExpressionAttributeValues: { ':hostId': userId } }));
  await publish({ type: 'BROADCAST_STATUS', payload: { broadcastId, status: 'ENDED' }, broadcastId });
}

async function listBroadcasts(userId: string) {
  const result = await doc.send(new QueryCommand({ TableName: table.broadcasts, IndexName: 'hostId-index', KeyConditionExpression: 'hostId = :hostId', ExpressionAttributeValues: { ':hostId': userId }, ScanIndexForward: false }));
  return result.Items ?? [];
}

async function listPolls(broadcastId: string) {
  const result = await doc.send(new QueryCommand({ TableName: table.polls, IndexName: 'broadcastId-index', KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': broadcastId }, ScanIndexForward: false }));
  return result.Items ?? [];
}

async function createPoll(input: Record<string, unknown>, userId: string): Promise<Poll> {
  const validation = validateCreatePoll(input);
  if (!validation.valid || !validation.data) throw new HttpError(400, validation.errors[0] ?? 'Invalid poll.');
  await ownedBroadcast(validation.data.broadcastId, userId);
  const poll: Poll = {
    pollId: `poll_${randomUUID()}`,
    broadcastId: validation.data.broadcastId,
    question: validation.data.question,
    options: validation.data.options.map((text) => ({ id: `opt_${randomUUID()}`, text, votes: 0 })),
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    totalVotes: 0,
  };
  await doc.send(new PutCommand({ TableName: table.polls, Item: poll, ConditionExpression: 'attribute_not_exists(pollId)' }));
  return poll;
}

async function publish(message: unknown) {
  const endpoint = process.env.WS_PUBLISH_ENDPOINT;
  if (!endpoint) return;
  // Realtime delivery is enabled once a WebSocket API endpoint is configured.
  const { ApiGatewayManagementApiClient, PostToConnectionCommand } = await import('@aws-sdk/client-apigatewaymanagementapi');
  const ws = new ApiGatewayManagementApiClient({ endpoint });
  const { broadcastId } = message as { broadcastId: string };
  const result = await doc.send(new QueryCommand({ TableName: process.env.CONNECTIONS_TABLE ?? 'streamx-connections', IndexName: 'broadcastId-index', KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': broadcastId } }));
  await Promise.all((result.Items ?? []).map(async (item) => {
    try { await ws.send(new PostToConnectionCommand({ ConnectionId: item.connectionId as string, Data: Buffer.from(JSON.stringify(message)) })); }
    catch (error) {
      if (error && typeof error === 'object' && '$metadata' in error && (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 410) {
        await doc.send(new DeleteCommand({ TableName: process.env.CONNECTIONS_TABLE ?? 'streamx-connections', Key: { connectionId: item.connectionId } }));
      } else console.warn('Realtime delivery failed for one connection', error);
    }
  }));
}

const ENDABLE_STATUSES: BroadcastStatus[] = ['LIVE', 'INTERRUPTED'];

function errorName(error: unknown): string {
  return error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
}

/** Amazon EventBridge "IVS Stream State Change" event (only the fields used here). */
export interface IvsStreamStateEvent {
  resources?: string[];
  detail?: { event_name?: string };
}

/**
 * Keeps the stored status in step with what IVS actually sees, so a broadcast whose host
 * closed the tab or lost connection stops showing as LIVE. A dropped stream is marked
 * INTERRUPTED (not ENDED) so the host's reconnect, which IVS reports as "Stream Start",
 * can return it to LIVE. READY and ENDED are never changed here: those belong to the
 * host's explicit start and end actions.
 */
export async function ivsEventHandler(event: IvsStreamStateEvent): Promise<void> {
  const channelArn = event.resources?.[0];
  const name = event.detail?.event_name;
  const transition: { from: BroadcastStatus; to: BroadcastStatus } | undefined =
    name === 'Stream Start' ? { from: 'INTERRUPTED', to: 'LIVE' }
      : name === 'Stream End' || name === 'Stream Failure' ? { from: 'LIVE', to: 'INTERRUPTED' }
        : undefined;
  if (!channelArn || !transition) return;

  const { tags } = await ivs.send(new ListTagsForResourceCommand({ resourceArn: channelArn }));
  const broadcastId = tags?.broadcastId;
  if (tags?.application !== 'StreamX' || !broadcastId) return;

  try {
    await doc.send(new UpdateCommand({
      TableName: table.broadcasts,
      Key: { broadcastId },
      // Counts drops and recoveries for the stream health panel.
      UpdateExpression: `SET #status = :to, statusChangedAt = :now ADD ${transition.to === 'INTERRUPTED' ? 'interruptions' : 'reconnections'} :one`,
      ConditionExpression: '#status = :from AND channelArn = :channelArn',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':to': transition.to, ':from': transition.from, ':channelArn': channelArn, ':now': new Date().toISOString(), ':one': 1 },
    }));
  } catch (error) {
    if (errorName(error) === 'ConditionalCheckFailedException') return;
    throw error;
  }
  await publish({ type: 'BROADCAST_STATUS', payload: { broadcastId, status: transition.to }, broadcastId });
}

/**
 * The AWS docs disagree on whether IVS channel metrics use the channel ARN or its resource
 * ID as the Channel dimension, so each metric is requested both ways and whichever form has
 * data is used.
 */
const IVS_METRICS = [
  { key: 'views', name: 'ConcurrentViews', stat: 'Maximum' },
  { key: 'bitrate', name: 'IngestVideoBitrate', stat: 'Average' },
  { key: 'framerate', name: 'IngestFramerate', stat: 'Average' },
] as const;

async function metrics(broadcast: StoredBroadcast): Promise<StreamMetric[]> {
  if (!broadcast.channelArn) return [];
  const end = new Date();
  // Covers the broadcast from its start (up to 6 hours back) so a finished show still has a chart.
  const startedAt = broadcast.startedAt ? new Date(broadcast.startedAt).getTime() : end.getTime() - 60 * 60_000;
  const start = new Date(Math.max(startedAt - 5 * 60_000, end.getTime() - 6 * 60 * 60_000));
  const endedAt = broadcast.endedAt ? new Date(new Date(broadcast.endedAt).getTime() + 5 * 60_000) : end;
  const dimensions = { arn: broadcast.channelArn, id: broadcast.channelArn.split('/').pop() ?? broadcast.channelArn };
  const result = await cloudWatch.send(new GetMetricDataCommand({
    StartTime: start,
    EndTime: endedAt < end ? endedAt : end,
    ScanBy: 'TimestampAscending',
    MetricDataQueries: IVS_METRICS.flatMap((metric) => Object.entries(dimensions).map(([form, value]) => ({
      Id: `${metric.key}_${form}`,
      MetricStat: { Metric: { Namespace: 'AWS/IVS', MetricName: metric.name, Dimensions: [{ Name: 'Channel', Value: value }] }, Period: 60, Stat: metric.stat },
      ReturnData: true,
    }))),
  }));
  const series = (key: string) => {
    const forms = ['arn', 'id'].map((form) => result.MetricDataResults?.find((item) => item.Id === `${key}_${form}`));
    const found = forms.find((item) => item?.Timestamps?.length) ?? forms[0];
    return new Map((found?.Timestamps ?? []).map((timestamp, index) => [timestamp.toISOString(), found?.Values?.[index] ?? 0]));
  };
  const views = series('views');
  const bitrate = series('bitrate');
  const framerate = series('framerate');
  const timestamps = [...new Set([...views.keys(), ...bitrate.keys(), ...framerate.keys()])].sort();
  let peak = 0;
  return timestamps.map((timestamp) => {
    const concurrentViewers = views.get(timestamp) ?? 0;
    peak = Math.max(peak, concurrentViewers);
    const bits = bitrate.get(timestamp);
    const fps = framerate.get(timestamp);
    return {
      broadcastId: broadcast.broadcastId,
      timestamp,
      concurrentViewers,
      peakViewers: peak,
      playbackErrors: null,
      origin: 'live' as const,
      ingestBitrateKbps: bits === undefined ? null : Math.round(bits / 1000),
      ingestFramerate: fps === undefined ? null : Math.round(fps * 10) / 10,
    };
  });
}

/** Saved caption lines, oldest first (up to 5,000 lines). */
async function transcript(broadcastId: string): Promise<TranscriptLine[]> {
  const lines: TranscriptLine[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(new QueryCommand({ TableName: table.transcripts, KeyConditionExpression: 'broadcastId = :broadcastId', ExpressionAttributeValues: { ':broadcastId': broadcastId }, ExclusiveStartKey: start }));
    for (const item of page.Items ?? []) lines.push({ broadcastId, timestamp: String(item.spokenAt ?? item.timestamp), text: String(item.text ?? ''), language: item.language ? String(item.language) : undefined });
    start = page.LastEvaluatedKey;
  } while (start && lines.length < 5000);
  return lines;
}

/** The host or an admin. Analytics and transcripts are not public. */
async function viewableByOwner(event: APIGatewayProxyEventV2): Promise<StoredBroadcast> {
  const broadcast = await findBroadcast(pathId(event));
  const { userId } = userOf(event);
  if (broadcast.hostId !== userId && !groupsOf(event).includes(ADMIN_GROUP)) throw new HttpError(403, 'Only the broadcaster can view this broadcast\'s analytics.');
  return broadcast;
}

/** Resolution, frame rate, bitrate and audio from the current IVS stream session. */
async function sessionDetails(channelArn: string, streamId?: string) {
  try {
    const { streamSession } = await ivs.send(new GetStreamSessionCommand({ channelArn, streamId }));
    const video = streamSession?.ingestConfigurations?.videoConfigurations?.[0] ?? streamSession?.ingestConfiguration?.video;
    const audio = streamSession?.ingestConfigurations?.audioConfigurations?.[0] ?? streamSession?.ingestConfiguration?.audio;
    return {
      resolution: video?.videoWidth && video.videoHeight ? `${video.videoWidth}x${video.videoHeight}` : null,
      frameRate: video?.targetFramerate ?? null,
      bitrateKbps: video?.targetBitrate ? Math.round(video.targetBitrate / 1000) : null,
      audioAvailable: audio ? (audio.channels ?? 0) > 0 : null,
    };
  } catch (error) {
    console.warn('Stream session details unavailable', errorName(error));
    return { resolution: null, frameRate: null, bitrateKbps: null, audioAvailable: null };
  }
}

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const method = event.requestContext.http.method.toUpperCase();
    const route = event.rawPath.replace(/\/$/, '') || '/';
    const body = bodyOf(event);

    if (method === 'GET' && route === '/broadcasts') return response(200, (await listBroadcasts(userOf(event).userId)).map((item) => ownerView(item as StoredBroadcast)));
    if (method === 'POST' && route === '/broadcasts') return response(201, ownerView(await createBroadcast(body, await profileOf(event))));
    if (method === 'GET' && route === '/admin/broadcasts') {
      requireAdmin(event);
      return response(200, await listAllBroadcasts());
    }
    if (method === 'POST' && event.pathParameters?.broadcastId && route === `/admin/broadcasts/${event.pathParameters.broadcastId}/end`) {
      requireAdmin(event);
      return response(200, await forceEndBroadcast(pathId(event)));
    }
    if (method === 'POST' && route === '/media/upload-url') {
      const user = userOf(event);
      const contentType = String(body.contentType ?? '').toLowerCase();
      const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']);
      if (!allowedTypes.has(contentType)) throw new HttpError(400, 'Use a JPEG, PNG, WebP, GIF, MP4, WebM, or QuickTime file.');
      const size = Number(body.size);
      const maxBytes = contentType.startsWith('image/') ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
      if (!Number.isInteger(size) || size <= 0) throw new HttpError(400, 'The file size is required.');
      if (size > maxBytes) throw new HttpError(413, `Files of this type can be at most ${maxBytes / 1024 / 1024} MB.`);
      const extension = contentType.split('/')[1].replace('jpeg', 'jpg').replace('quicktime', 'mov');
      const bucket = process.env.MEDIA_BUCKET;
      if (!bucket) throw new Error('Media storage is not configured.');
      const key = `media/${user.userId}/${randomUUID()}.${extension}`;
      // Content-Length and Content-Type are signed, so S3 rejects any other size or type.
      const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: size }), { expiresIn: 300, signableHeaders: new Set(['content-type', 'content-length']) });
      return response(200, { uploadUrl, mediaUrl: `${process.env.MEDIA_CDN_URL}/${key}`, expiresIn: 300 });
    }
    if (method === 'DELETE' && event.pathParameters?.broadcastId && route === `/broadcasts/${event.pathParameters.broadcastId}`) {
      await deleteBroadcast(pathId(event), userOf(event).userId);
      return response(200, { broadcastId: pathId(event), deleted: true });
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route === `/broadcasts/${event.pathParameters.broadcastId}`) {
      return response(200, publicView(await findBroadcast(pathId(event))));
    }
    if (method === 'POST' && route === '/ivs/stream-key') {
      const broadcast = await ownedBroadcast(String(body.broadcastId ?? ''), userOf(event).userId);
      if (!broadcast.streamKeyArn || !broadcast.ingestEndpoint) throw new HttpError(409, 'No IVS stream key is configured for this broadcast.');
      const result = await ivs.send(new GetStreamKeyCommand({ arn: broadcast.streamKeyArn }));
      if (!result.streamKey?.value) throw new Error('IVS returned no stream key.');
      return response(200, { streamKey: result.streamKey.value, ingestEndpoint: broadcast.ingestEndpoint });
    }
    if (method === 'POST' && route === '/ivs/channels') {
      const broadcast = await createBroadcast({ title: body.name, description: '' }, await profileOf(event));
      return response(201, { channelArn: broadcast.channelArn, playbackUrl: broadcast.playbackUrl, ingestEndpoint: broadcast.ingestEndpoint, latencyMode: 'LOW', isMock: false });
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route === `/broadcasts/${event.pathParameters.broadcastId}/chat`) {
      const broadcastId = pathId(event);
      await findBroadcast(broadcastId);
      return response(200, await recentChat(broadcastId));
    }
    if (method === 'POST' && event.pathParameters?.broadcastId && route === `/broadcasts/${event.pathParameters.broadcastId}/chat/delete`) {
      const broadcastId = pathId(event);
      const broadcast = await findBroadcast(broadcastId);
      const { userId } = userOf(event);
      if (broadcast.hostId !== userId && !groupsOf(event).includes(ADMIN_GROUP)) throw new HttpError(403, 'Only the broadcaster can remove chat messages.');
      const messageId = String(body.messageId ?? '');
      if (!messageId || messageId.length > 100) throw new HttpError(400, 'A chat message ID is required.');
      await doc.send(new DeleteCommand({ TableName: table.chat, Key: { broadcastId, messageId } }));
      await publish({ type: 'CHAT_DELETED', payload: { broadcastId, messageId }, broadcastId });
      return response(200, { broadcastId, messageId, deleted: true });
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route.endsWith('/polls')) {
      const broadcastId = pathId(event);
      await findBroadcast(broadcastId);
      return response(200, await listPolls(broadcastId));
    }
    if (method === 'POST' && route === '/polls') {
      const poll = await createPoll(body, userOf(event).userId);
      await publish({ type: 'POLL_CREATED', payload: poll, broadcastId: poll.broadcastId });
      return response(201, poll);
    }
    if (method === 'POST' && event.pathParameters?.pollId && route.endsWith('/vote')) {
      const user = userOf(event);
      const pollId = event.pathParameters.pollId;
      const pollResult = await doc.send(new GetCommand({ TableName: table.polls, Key: { pollId }, ConsistentRead: true }));
      const poll = pollResult.Item as Poll | undefined;
      if (!poll) throw new HttpError(404, 'Poll not found.');
      if (poll.status !== 'ACTIVE') throw new HttpError(409, 'This poll is closed.');
      const optionId = String(body.optionId ?? '');
      const optionIndex = poll.options.findIndex((option) => option.id === optionId);
      if (optionIndex < 0) throw new HttpError(400, 'Choose a valid poll option.');
      const now = new Date().toISOString();
      try {
        await doc.send(new TransactWriteCommand({ TransactItems: [
          { Put: { TableName: table.votes, Item: { pollId, userId: user.userId, optionId, votedAt: now }, ConditionExpression: 'attribute_not_exists(pollId) AND attribute_not_exists(userId)' } },
          { Update: { TableName: table.polls, Key: { pollId }, UpdateExpression: `SET totalVotes = totalVotes + :one, options[${optionIndex}].votes = options[${optionIndex}].votes + :one`, ConditionExpression: `#status = :active AND options[${optionIndex}].id = :optionId`, ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':one': 1, ':active': 'ACTIVE', ':optionId': optionId } } },
        ] }));
      } catch (error) {
        const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
        if (name === 'TransactionCanceledException' || name === 'ConditionalCheckFailedException') throw new HttpError(409, 'You have already voted, or this poll has closed.');
        throw error;
      }
      const updated = await doc.send(new GetCommand({ TableName: table.polls, Key: { pollId }, ConsistentRead: true }));
      const updatedPoll = updated.Item as Poll;
      await publish({ type: 'POLL_UPDATED', payload: updatedPoll, broadcastId: poll.broadcastId });
      return response(200, updatedPoll);
    }
    if (method === 'POST' && event.pathParameters?.pollId && route.endsWith('/close')) {
      const pollId = event.pathParameters.pollId;
      const found = await doc.send(new GetCommand({ TableName: table.polls, Key: { pollId } }));
      const poll = found.Item as Poll | undefined;
      if (!poll) throw new HttpError(404, 'Poll not found.');
      await ownedBroadcast(poll.broadcastId, userOf(event).userId);
      const now = new Date().toISOString();
      await doc.send(new UpdateCommand({ TableName: table.polls, Key: { pollId }, UpdateExpression: 'SET #status = :closed, closedAt = :now', ConditionExpression: '#status = :active', ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':closed': 'CLOSED', ':active': 'ACTIVE', ':now': now } }));
      const updated = { ...poll, status: 'CLOSED' as const, closedAt: now };
      await publish({ type: 'POLL_CLOSED', payload: updated, broadcastId: poll.broadcastId });
      return response(200, updated);
    }
    if (method === 'POST' && event.pathParameters?.broadcastId && (route.endsWith('/start') || route.endsWith('/stop'))) {
      const broadcastId = pathId(event);
      const broadcast = await ownedBroadcast(broadcastId, userOf(event).userId);
      const status: BroadcastStatus = route.endsWith('/start') ? 'LIVE' : 'ENDED';
      if (status === 'LIVE' && broadcast.status === 'LIVE') throw new HttpError(409, 'This broadcast is already marked live.');
      if (status === 'ENDED' && !ENDABLE_STATUSES.includes(broadcast.status)) throw new HttpError(409, 'This broadcast is not live.');
      const now = new Date().toISOString();
      if (status === 'ENDED' && broadcast.channelArn) {
        try { await ivs.send(new StopStreamCommand({ channelArn: broadcast.channelArn })); }
        catch (error) {
          const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
          if (name !== 'ChannelNotBroadcasting') throw error;
        }
      }
      // Stopping the stream makes IVS emit "Stream End", which can mark the broadcast
      // INTERRUPTED before this write lands, so ending accepts either live state.
      try {
        await doc.send(new UpdateCommand(status === 'LIVE'
          ? { TableName: table.broadcasts, Key: { broadcastId }, UpdateExpression: 'SET #status = :status, startedAt = :now REMOVE endedAt', ConditionExpression: '#status = :previous', ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':status': status, ':now': now, ':previous': broadcast.status } }
          : { TableName: table.broadcasts, Key: { broadcastId }, UpdateExpression: 'SET #status = :status, endedAt = :now', ConditionExpression: '#status IN (:live, :interrupted)', ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':status': status, ':now': now, ':live': 'LIVE', ':interrupted': 'INTERRUPTED' } }));
      } catch (error) {
        if (errorName(error) !== 'ConditionalCheckFailedException') throw error;
        // An IVS stream event may have moved the status first; if it already reached
        // the requested state, the host's action has succeeded.
        if ((await findBroadcast(broadcastId)).status !== status) throw new HttpError(409, 'The broadcast status changed. Reload and try again.');
      }
      await publish({ type: 'BROADCAST_STATUS', payload: { broadcastId, status }, broadcastId });
      return response(200, { broadcastId, status });
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route.endsWith('/metrics')) {
      return response(200, await metrics(await viewableByOwner(event)));
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route.endsWith('/transcript')) {
      const broadcast = await viewableByOwner(event);
      return response(200, await transcript(broadcast.broadcastId));
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route.endsWith('/health')) {
      const broadcast = await findBroadcast(pathId(event)) as StoredBroadcast & { interruptions?: number; reconnections?: number };
      let liveStream: { stream?: { state?: string; viewerCount?: number; streamId?: string; health?: string } } | undefined;
      if (broadcast.channelArn) {
        try { liveStream = await ivs.send(new GetStreamCommand({ channelArn: broadcast.channelArn })); }
        catch (error) {
          if (errorName(error) !== 'ChannelNotBroadcasting') throw error;
        }
      }
      const isStreaming = liveStream?.stream?.state === 'LIVE';
      const session = isStreaming && broadcast.channelArn ? await sessionDetails(broadcast.channelArn, liveStream?.stream?.streamId) : { resolution: null, frameRate: null, bitrateKbps: null, audioAvailable: null };
      const ingestHealth = liveStream?.stream?.health;
      const health: StreamHealth = {
        connectionState: isStreaming ? (ingestHealth === 'STARVING' ? 'RECONNECTING' : 'CONNECTED') : 'DISCONNECTED',
        viewerCount: typeof liveStream?.stream?.viewerCount === 'number' && liveStream.stream.viewerCount >= 0 ? liveStream.stream.viewerCount : null,
        broadcastState: broadcast.status,
        resolution: session.resolution,
        frameRate: session.frameRate,
        audioAvailable: session.audioAvailable,
        playbackErrors: null,
        reconnectionEvents: broadcast.reconnections ?? 0,
        interruptions: broadcast.interruptions ?? 0,
        lastUpdated: new Date().toISOString(),
        provider: 'aws-ivs',
        bitrateKbps: session.bitrateKbps,
        ingestHealth: ingestHealth === 'HEALTHY' || ingestHealth === 'STARVING' || ingestHealth === 'UNKNOWN' ? ingestHealth : null,
      };
      return response(200, health);
    }
    return response(404, { message: 'Route not found.' });
  } catch (error) {
    if (error instanceof HttpError) return response(error.statusCode, { message: error.message });
    console.error('API request failed', error);
    return response(500, { message: 'The request could not be completed.' });
  }
}
