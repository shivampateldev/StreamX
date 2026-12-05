import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { CloudWatchClient, GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { CreateChannelCommand, GetStreamCommand, GetStreamKeyCommand, IvsClient, ListTagsForResourceCommand, StopStreamCommand } from '@aws-sdk/client-ivs';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { validateCreateBroadcast, validateCreatePoll } from '@streamx/validation';
import type { Broadcast, BroadcastStatus, Poll, StreamHealth, StreamMetric } from '@streamx/shared';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const ivs = new IvsClient({});
const cloudWatch = new CloudWatchClient({});
const s3 = new S3Client({});
const table = {
  broadcasts: process.env.BROADCASTS_TABLE ?? 'streamx-broadcasts',
  polls: process.env.POLLS_TABLE ?? 'streamx-polls',
  votes: process.env.VOTES_TABLE ?? 'streamx-votes',
  metrics: process.env.METRICS_TABLE ?? 'streamx-stream-metrics',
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

function userOf(event: APIGatewayProxyEventV2): { userId: string; email?: string; name?: string } {
  const claims = (event.requestContext as typeof event.requestContext & { authorizer?: { jwt?: { claims?: Record<string, unknown> } } }).authorizer?.jwt?.claims;
  const userId = claims?.sub;
  if (typeof userId !== 'string' || !userId) throw new HttpError(401, 'Sign in to continue.');
  return { userId, email: typeof claims?.email === 'string' ? claims.email : undefined, name: typeof claims?.name === 'string' ? claims.name : undefined };
}

function pathId(event: APIGatewayProxyEventV2): string {
  const id = event.pathParameters?.broadcastId;
  if (!id || id.length > 128) throw new HttpError(400, 'A valid broadcast ID is required.');
  return id;
}

async function findBroadcast(broadcastId: string): Promise<Broadcast & { streamKeyArn?: string; channelName?: string }> {
  const result = await doc.send(new GetCommand({ TableName: table.broadcasts, Key: { broadcastId }, ConsistentRead: true }));
  if (!result.Item) throw new HttpError(404, 'Broadcast not found.');
  return result.Item as Broadcast & { streamKeyArn?: string; channelName?: string };
}

async function ownedBroadcast(broadcastId: string, userId: string) {
  const broadcast = await findBroadcast(broadcastId);
  if (broadcast.hostId !== userId) throw new HttpError(403, 'Only the broadcaster can manage this broadcast.');
  return broadcast;
}

async function createBroadcast(input: Record<string, unknown>, user: { userId: string; email?: string; name?: string }) {
  const validation = validateCreateBroadcast(input);
  if (!validation.valid || !validation.data) throw new HttpError(400, validation.errors[0] ?? 'Invalid broadcast details.');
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
      UpdateExpression: 'SET #status = :to, statusChangedAt = :now',
      ConditionExpression: '#status = :from AND channelArn = :channelArn',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':to': transition.to, ':from': transition.from, ':channelArn': channelArn, ':now': new Date().toISOString() },
    }));
  } catch (error) {
    if (errorName(error) === 'ConditionalCheckFailedException') return;
    throw error;
  }
  await publish({ type: 'BROADCAST_STATUS', payload: { broadcastId, status: transition.to }, broadcastId });
}

async function metrics(broadcast: Broadcast & { channelName?: string }): Promise<StreamMetric[]> {
  if (!broadcast.channelName) return [];
  const end = new Date();
  const start = new Date(end.getTime() - 60 * 60_000);
  const result = await cloudWatch.send(new GetMetricDataCommand({
    StartTime: start,
    EndTime: end,
    ScanBy: 'TimestampAscending',
    MetricDataQueries: [{
      Id: 'concurrentviews',
      MetricStat: { Metric: { Namespace: 'AWS/IVS', MetricName: 'ConcurrentViews', Dimensions: [{ Name: 'Channel', Value: broadcast.channelArn! }] }, Period: 60, Stat: 'Maximum' },
      ReturnData: true,
    }],
  }));
  const series = result.MetricDataResults?.find((item) => item.Id === 'concurrentviews');
  return (series?.Timestamps ?? []).map((timestamp, index) => ({
    broadcastId: broadcast.broadcastId,
    timestamp: timestamp.toISOString(),
    concurrentViewers: series?.Values?.[index] ?? 0,
    peakViewers: Math.max(...(series?.Values ?? [0]).slice(0, index + 1)),
    playbackErrors: null,
    origin: 'live',
  }));
}

export async function handler(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const method = event.requestContext.http.method.toUpperCase();
    const route = event.rawPath.replace(/\/$/, '') || '/';
    const body = bodyOf(event);

    if (method === 'GET' && route === '/broadcasts') return response(200, await listBroadcasts(userOf(event).userId));
    if (method === 'POST' && route === '/broadcasts') return response(201, await createBroadcast(body, userOf(event)));
    if (method === 'POST' && route === '/media/upload-url') {
      const user = userOf(event);
      const contentType = String(body.contentType ?? '').toLowerCase();
      const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']);
      if (!allowedTypes.has(contentType)) throw new HttpError(400, 'Use a JPEG, PNG, WebP, GIF, MP4, WebM, or QuickTime file.');
      const extension = contentType.split('/')[1].replace('jpeg', 'jpg').replace('quicktime', 'mov');
      const bucket = process.env.MEDIA_BUCKET;
      if (!bucket) throw new Error('Media storage is not configured.');
      const key = `media/${user.userId}/${randomUUID()}.${extension}`;
      const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }), { expiresIn: 300 });
      return response(200, { uploadUrl, mediaUrl: `${process.env.MEDIA_CDN_URL}/${key}`, expiresIn: 300 });
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route === `/broadcasts/${event.pathParameters.broadcastId}`) {
      const broadcast = await findBroadcast(pathId(event));
      const { streamKeyArn: _secret, ...publicBroadcast } = broadcast;
      return response(200, publicBroadcast);
    }
    if (method === 'POST' && route === '/ivs/stream-key') {
      const broadcast = await ownedBroadcast(String(body.broadcastId ?? ''), userOf(event).userId);
      if (!broadcast.streamKeyArn) throw new HttpError(409, 'No IVS stream key is configured for this broadcast.');
      const result = await ivs.send(new GetStreamKeyCommand({ arn: broadcast.streamKeyArn }));
      if (!result.streamKey?.value) throw new Error('IVS returned no stream key.');
      return response(200, { streamKey: result.streamKey.value });
    }
    if (method === 'POST' && route === '/ivs/channels') {
      const broadcast = await createBroadcast({ title: body.name, description: '' }, userOf(event));
      return response(201, { channelArn: broadcast.channelArn, playbackUrl: broadcast.playbackUrl, ingestEndpoint: broadcast.ingestEndpoint, latencyMode: 'LOW', isMock: false });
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
      return response(200, await metrics(await findBroadcast(pathId(event))));
    }
    if (method === 'GET' && event.pathParameters?.broadcastId && route.endsWith('/health')) {
      const broadcast = await findBroadcast(pathId(event));
      let liveStream: { stream?: { state?: string; viewerCount?: number } } | undefined;
      try { liveStream = await ivs.send(new GetStreamCommand({ channelArn: broadcast.channelArn })); }
      catch (error) {
        const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
        if (name !== 'ChannelNotBroadcasting') throw error;
      }
      const health: StreamHealth = {
        connectionState: liveStream?.stream?.state === 'LIVE' ? 'CONNECTED' : 'DISCONNECTED',
        viewerCount: typeof liveStream?.stream?.viewerCount === 'number' && liveStream.stream.viewerCount >= 0 ? liveStream.stream.viewerCount : null,
        broadcastState: broadcast.status,
        resolution: null,
        frameRate: null,
        audioAvailable: null,
        playbackErrors: null,
        reconnectionEvents: null,
        interruptions: null,
        lastUpdated: new Date().toISOString(),
        provider: 'aws-ivs',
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
