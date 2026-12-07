import { afterEach, describe, expect, it, vi } from 'vitest';
import { awsError, httpEvent, mockDynamo, mockIvs, parse } from './helpers/aws';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

const stored = {
  broadcastId: 'bc_1', hostId: 'host_1', hostName: 'Host', title: 'Show', description: 'About the show', status: 'READY',
  channelArn: 'arn:aws:ivs:ap-southeast-2:123456789012:channel/abc', channelName: 'streamx-abc', playbackUrl: 'https://play.example/abc.m3u8',
  ingestEndpoint: 'abc.global-contribute.live-video.net', streamKeyArn: 'arn:aws:ivs:ap-southeast-2:123456789012:stream-key/xyz', createdAt: '2026-12-01T00:00:00.000Z',
};

const load = async () => (await import('../backend/src/functions/apiHandler')).handler;

describe('broadcast visibility', () => {
  it('shows viewers only public fields', async () => {
    mockDynamo({ GetCommand: () => ({ Item: stored }) });
    const handler = await load();

    const result = await handler(httpEvent('GET', '/broadcasts/bc_1', { pathParameters: { broadcastId: 'bc_1' } }));

    expect(result.statusCode).toBe(200);
    const body = parse(result);
    expect(body).toMatchObject({ broadcastId: 'bc_1', title: 'Show', hostName: 'Host', status: 'READY', playbackUrl: stored.playbackUrl });
    for (const secret of ['hostId', 'ingestEndpoint', 'channelArn', 'channelName', 'streamKeyArn']) expect(body).not.toHaveProperty(secret);
  });

  it('never returns the stream key ARN to the owner either', async () => {
    mockDynamo({ QueryCommand: () => ({ Items: [stored] }) });
    const handler = await load();

    const result = await handler(httpEvent('GET', '/broadcasts', { user: { sub: 'host_1' } }));

    expect(parse(result)[0]).not.toHaveProperty('streamKeyArn');
    expect(parse(result)[0]).toHaveProperty('ingestEndpoint');
  });

  it('gives the owner the ingest server together with the stream key', async () => {
    mockDynamo({ GetCommand: () => ({ Item: stored }) });
    mockIvs({ GetStreamKeyCommand: () => ({ streamKey: { value: 'sk_secret' } }) });
    const handler = await load();

    const result = await handler(httpEvent('POST', '/ivs/stream-key', { body: { broadcastId: 'bc_1' }, user: { sub: 'host_1' } }));

    expect(parse(result)).toEqual({ streamKey: 'sk_secret', ingestEndpoint: stored.ingestEndpoint });
  });

  it('refuses the stream key to anyone but the owner', async () => {
    mockDynamo({ GetCommand: () => ({ Item: stored }) });
    mockIvs();
    const handler = await load();

    const result = await handler(httpEvent('POST', '/ivs/stream-key', { body: { broadcastId: 'bc_1' }, user: { sub: 'someone_else' } }));

    expect(result.statusCode).toBe(403);
  });
});

describe('broadcast limits', () => {
  it('refuses a new broadcast once the account has the maximum open broadcasts', async () => {
    vi.stubEnv('MAX_OPEN_BROADCASTS', '2');
    const dynamo = mockDynamo({ QueryCommand: () => ({ Count: 2 }) });
    const ivs = mockIvs();
    const handler = await load();

    const result = await handler(httpEvent('POST', '/broadcasts', { body: { title: 'One more show', description: '' }, user: { sub: 'host_1' } }));

    expect(result.statusCode).toBe(429);
    expect(parse(result).message).toContain('at most 2');
    expect(ivs.sent).toHaveLength(0);
    expect(dynamo.of('QueryCommand')[0]).toMatchObject({ FilterExpression: '#status <> :ended', Select: 'COUNT' });
  });

  it('creates a broadcast while under the limit', async () => {
    mockDynamo({ QueryCommand: () => ({ Count: 1 }) });
    mockIvs({ CreateChannelCommand: () => ({ channel: { arn: stored.channelArn, playbackUrl: stored.playbackUrl, ingestEndpoint: stored.ingestEndpoint }, streamKey: { arn: stored.streamKeyArn } }) });
    const handler = await load();

    const result = await handler(httpEvent('POST', '/broadcasts', { body: { title: 'My show', description: '' }, user: { sub: 'host_1' } }));

    expect(result.statusCode).toBe(201);
    expect(parse(result)).not.toHaveProperty('streamKeyArn');
  });
});

describe('deleting a broadcast', () => {
  const del = (sub = 'host_1') => httpEvent('DELETE', '/broadcasts/bc_1', { pathParameters: { broadcastId: 'bc_1' }, user: { sub } });

  it('removes the IVS channel, polls, votes and thumbnail, then the broadcast', async () => {
    vi.stubEnv('MEDIA_BUCKET', 'media-bucket');
    vi.stubEnv('MEDIA_CDN_URL', 'https://cdn.example');
    const { S3Client } = await import('@aws-sdk/client-s3');
    const s3 = vi.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never);
    const dynamo = mockDynamo({
      GetCommand: () => ({ Item: { ...stored, status: 'ENDED', thumbnailUrl: 'https://cdn.example/media/host_1/t.png' } }),
      QueryCommand: (command) => command.input.IndexName === 'broadcastId-index'
        ? { Items: [{ pollId: 'poll_1' }] }
        : { Items: [{ pollId: 'poll_1', userId: 'viewer_1' }] },
      BatchWriteCommand: () => ({ UnprocessedItems: {} }),
    });
    const ivs = mockIvs({ DeleteChannelCommand: () => ({}) });
    const handler = await load();

    const result = await handler(del());

    expect(result.statusCode).toBe(200);
    expect(ivs.of('DeleteChannelCommand')[0]).toEqual({ arn: stored.channelArn });
    const batches = dynamo.of('BatchWriteCommand').map((input) => JSON.stringify(input.RequestItems));
    expect(batches.some((batch) => batch.includes('viewer_1'))).toBe(true);
    expect(batches.some((batch) => batch.includes('poll_1'))).toBe(true);
    expect((s3.mock.calls[0][0] as { input: unknown }).input).toEqual({ Bucket: 'media-bucket', Key: 'media/host_1/t.png' });
    expect(dynamo.of('DeleteCommand')[0]).toMatchObject({ Key: { broadcastId: 'bc_1' }, ConditionExpression: 'hostId = :hostId' });
  });

  it('refuses to delete a broadcast that is live', async () => {
    mockDynamo({ GetCommand: () => ({ Item: { ...stored, status: 'LIVE' } }) });
    const ivs = mockIvs();
    const handler = await load();

    expect((await handler(del())).statusCode).toBe(409);
    expect(ivs.sent).toHaveLength(0);
  });

  it('refuses to delete another host\'s broadcast', async () => {
    mockDynamo({ GetCommand: () => ({ Item: { ...stored, status: 'ENDED' } }) });
    mockIvs();
    const handler = await load();

    expect((await handler(del('intruder'))).statusCode).toBe(403);
  });

  it('carries on when the IVS channel is already gone', async () => {
    mockDynamo({ GetCommand: () => ({ Item: { ...stored, status: 'READY' } }), QueryCommand: () => ({ Items: [] }) });
    mockIvs({ DeleteChannelCommand: () => { throw awsError('ResourceNotFoundException'); } });
    const handler = await load();

    expect((await handler(del())).statusCode).toBe(200);
  });
});

describe('media uploads', () => {
  const upload = (body: unknown) => httpEvent('POST', '/media/upload-url', { body, user: { sub: 'host_1' } });

  it('signs the exact file size and type into the upload URL', async () => {
    vi.stubEnv('MEDIA_BUCKET', 'media-bucket');
    vi.stubEnv('MEDIA_CDN_URL', 'https://cdn.example');
    vi.stubEnv('AWS_REGION', 'ap-southeast-2');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'AKIDEXAMPLE');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test-secret');
    const handler = await load();

    const result = await handler(upload({ contentType: 'image/png', size: 2048 }));

    expect(result.statusCode).toBe(200);
    const url = new URL(parse(result).uploadUrl);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(parse(result).mediaUrl).toMatch(/^https:\/\/cdn\.example\/media\/host_1\/.+\.png$/);
  });

  it('rejects images over 5 MB and files without a size', async () => {
    vi.stubEnv('MEDIA_BUCKET', 'media-bucket');
    vi.stubEnv('AWS_REGION', 'ap-southeast-2');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
    const handler = await load();

    expect((await handler(upload({ contentType: 'image/png', size: 5 * 1024 * 1024 + 1 }))).statusCode).toBe(413);
    expect((await handler(upload({ contentType: 'image/png' }))).statusCode).toBe(400);
    expect((await handler(upload({ contentType: 'video/mp4', size: 50 * 1024 * 1024 }))).statusCode).toBe(200);
  });
});

describe('administration', () => {
  const admin = { sub: 'admin_1', 'cognito:groups': '[admins]' };

  it('reads Cognito groups from both array and API Gateway string forms', async () => {
    const { groupsOf } = await import('../backend/src/functions/apiHandler');
    expect(groupsOf(httpEvent('GET', '/', { user: { sub: 'u', 'cognito:groups': '[admins editors]' } }))).toEqual(['admins', 'editors']);
    expect(groupsOf(httpEvent('GET', '/', { user: { sub: 'u', 'cognito:groups': ['admins'] } }))).toEqual(['admins']);
    expect(groupsOf(httpEvent('GET', '/', { user: { sub: 'u' } }))).toEqual([]);
  });

  it('refuses the broadcast list to non-admins', async () => {
    mockDynamo();
    const handler = await load();

    expect((await handler(httpEvent('GET', '/admin/broadcasts', { user: { sub: 'host_1', 'cognito:groups': '[editors]' } }))).statusCode).toBe(403);
    expect((await handler(httpEvent('GET', '/admin/broadcasts', { user: { sub: 'host_1' } }))).statusCode).toBe(403);
  });

  it('lists every broadcast for admins, without stream key ARNs', async () => {
    const dynamo = mockDynamo({ ScanCommand: () => ({ Items: [stored, { ...stored, broadcastId: 'bc_2', hostId: 'host_2', createdAt: '2026-12-02T00:00:00.000Z' }] }) });
    const handler = await load();

    const result = await handler(httpEvent('GET', '/admin/broadcasts', { user: admin }));

    expect(result.statusCode).toBe(200);
    expect(parse(result).map((b: { broadcastId: string }) => b.broadcastId)).toEqual(['bc_2', 'bc_1']);
    expect(parse(result)[0]).not.toHaveProperty('streamKeyArn');
    expect(dynamo.of('ScanCommand')).toHaveLength(1);
  });

  it('lets an admin end anyone\'s live broadcast', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { ...stored, status: 'LIVE' } }) });
    const ivs = mockIvs({ StopStreamCommand: () => ({}) });
    const handler = await load();

    const result = await handler(httpEvent('POST', '/admin/broadcasts/bc_1/end', { pathParameters: { broadcastId: 'bc_1' }, user: admin }));

    expect(result.statusCode).toBe(200);
    expect(ivs.of('StopStreamCommand')[0]).toEqual({ channelArn: stored.channelArn });
    expect(dynamo.of('UpdateCommand')[0].ExpressionAttributeValues).toMatchObject({ ':ended': 'ENDED' });
  });
});

describe('host display name', () => {
  const create = () => ({ ...httpEvent('POST', '/broadcasts', { body: { title: 'Named show', description: '' }, user: { sub: 'host_1' } }), headers: { authorization: 'Bearer access-token' } });
  const ivsCreated = () => mockIvs({ CreateChannelCommand: () => ({ channel: { arn: stored.channelArn, playbackUrl: stored.playbackUrl, ingestEndpoint: stored.ingestEndpoint }, streamKey: { arn: stored.streamKeyArn } }) });

  it('comes from Cognito userInfo, since access tokens carry no name', async () => {
    vi.stubEnv('COGNITO_DOMAIN', 'https://auth.example');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sub: 'host_1', name: 'Ada Host', email: 'ada@example.test' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    mockDynamo({ QueryCommand: () => ({ Count: 0 }) });
    ivsCreated();
    const handler = await load();

    const result = await handler(create() as never);

    expect(parse(result).hostName).toBe('Ada Host');
    expect(fetchMock).toHaveBeenCalledWith('https://auth.example/oauth2/userInfo', expect.objectContaining({ headers: { authorization: 'Bearer access-token' } }));
    vi.unstubAllGlobals();
  });

  it('falls back when userInfo is unavailable', async () => {
    vi.stubEnv('COGNITO_DOMAIN', 'https://auth.example');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    mockDynamo({ QueryCommand: () => ({ Count: 0 }) });
    ivsCreated();
    const handler = await load();

    const result = await handler(create() as never);

    expect(result.statusCode).toBe(201);
    expect(parse(result).hostName).toBe('Broadcaster');
    vi.unstubAllGlobals();
  });
});

describe('poll voting', () => {
  const poll = {
    pollId: 'poll_1', broadcastId: 'bc_1', question: 'Ready?', status: 'ACTIVE', totalVotes: 0, createdAt: '2026-12-01T00:00:00.000Z',
    options: [{ id: 'o1', text: 'Yes', votes: 0 }, { id: 'o2', text: 'No', votes: 0 }],
  };
  const vote = (optionId: string, sub = 'user_1') => httpEvent('POST', '/polls/poll_1/vote', { body: { optionId }, user: { sub }, pathParameters: { pollId: 'poll_1' } });

  it('records one vote per viewer with a conditional write', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: poll }), QueryCommand: () => ({ Items: [] }) });
    const handler = await load();

    expect((await handler(vote('o1'))).statusCode).toBe(200);
    const put = (dynamo.of('TransactWriteCommand')[0].TransactItems as Array<{ Put?: { ConditionExpression: string; Item: Record<string, unknown> } }>)[0].Put;
    expect(put?.ConditionExpression).toBe('attribute_not_exists(pollId) AND attribute_not_exists(userId)');
    expect(put?.Item).toMatchObject({ pollId: 'poll_1', userId: 'user_1', optionId: 'o1' });
  });

  it('rejects a second vote from the same viewer', async () => {
    mockDynamo({ GetCommand: () => ({ Item: poll }), TransactWriteCommand: () => { throw awsError('TransactionCanceledException'); } });
    const handler = await load();

    expect((await handler(vote('o2'))).statusCode).toBe(409);
  });

  it('rejects unknown options and closed polls', async () => {
    mockDynamo({ GetCommand: () => ({ Item: poll }) });
    let handler = await load();
    expect((await handler(vote('nope'))).statusCode).toBe(400);

    vi.restoreAllMocks();
    vi.resetModules();
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { ...poll, status: 'CLOSED' } }) });
    handler = await load();
    expect((await handler(vote('o1'))).statusCode).toBe(409);
    expect(dynamo.of('TransactWriteCommand')).toHaveLength(0);
  });
});

describe('broadcast thumbnails', () => {
  it('accepts only the creator\'s own uploads', async () => {
    vi.stubEnv('MEDIA_CDN_URL', 'https://cdn.example');
    mockDynamo({ QueryCommand: () => ({ Count: 0, Items: [] }) });
    mockIvs({ CreateChannelCommand: () => ({ channel: { arn: stored.channelArn, playbackUrl: stored.playbackUrl, ingestEndpoint: stored.ingestEndpoint }, streamKey: { arn: stored.streamKeyArn } }) });
    const handler = await load();
    const create = (thumbnailUrl: string) => handler(httpEvent('POST', '/broadcasts', { body: { title: 'My show', description: '', thumbnailUrl }, user: { sub: 'host_1' } }));

    expect((await create('https://cdn.example/media/host_1/a.png')).statusCode).toBe(201);
    expect((await create('https://cdn.example/media/someone_else/a.png')).statusCode).toBe(400);
    expect((await create('https://tracker.example/pixel.gif')).statusCode).toBe(400);
    expect((await create('javascript:alert(1)')).statusCode).toBe(400);
  });
});
