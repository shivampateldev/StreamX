import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudWatchClient } from '@aws-sdk/client-cloudwatch';
import { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { awsError, httpEvent, mockDynamo, mockIvs, parse } from './helpers/aws';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

const loadApi = async () => (await import('../backend/src/functions/apiHandler'));
const channelArn = 'arn:aws:ivs:ap-southeast-2:123456789012:channel/abcDEF123';
const broadcast = { broadcastId: 'bc_1', hostId: 'host_1', title: 'Show', status: 'LIVE', channelArn, startedAt: '2026-12-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z' };
const params = { pathParameters: { broadcastId: 'bc_1' } };

describe('stream metrics', () => {
  it('uses whichever Channel dimension form CloudWatch has data for, and adds ingest quality', async () => {
    mockDynamo({ GetCommand: () => ({ Item: broadcast }) });
    const t1 = new Date('2026-12-01T00:01:00.000Z');
    const t2 = new Date('2026-12-01T00:02:00.000Z');
    const cw = vi.spyOn(CloudWatchClient.prototype, 'send').mockResolvedValue({
      MetricDataResults: [
        { Id: 'views_arn', Timestamps: [t1, t2], Values: [3, 7] },
        { Id: 'views_id', Timestamps: [], Values: [] },
        { Id: 'bitrate_arn', Timestamps: [], Values: [] },
        { Id: 'bitrate_id', Timestamps: [t1, t2], Values: [2_500_000, 3_000_000] },
        { Id: 'framerate_arn', Timestamps: [], Values: [] },
        { Id: 'framerate_id', Timestamps: [t1], Values: [29.97] },
      ],
    } as never);
    const { handler } = await loadApi();

    const result = await handler(httpEvent('GET', '/broadcasts/bc_1/metrics', { ...params, user: { sub: 'host_1' } }));

    expect(result.statusCode).toBe(200);
    expect(parse(result)).toEqual([
      expect.objectContaining({ timestamp: t1.toISOString(), concurrentViewers: 3, peakViewers: 3, ingestBitrateKbps: 2500, ingestFramerate: 30 }),
      expect.objectContaining({ timestamp: t2.toISOString(), concurrentViewers: 7, peakViewers: 7, ingestBitrateKbps: 3000, ingestFramerate: null }),
    ]);
    const queries = (cw.mock.calls[0][0] as unknown as { input: { MetricDataQueries: Array<{ Id: string; MetricStat: { Metric: { Dimensions: Array<{ Value: string }> } } }> } }).input.MetricDataQueries;
    expect(queries.find((query) => query.Id === 'views_arn')?.MetricStat.Metric.Dimensions[0].Value).toBe(channelArn);
    expect(queries.find((query) => query.Id === 'views_id')?.MetricStat.Metric.Dimensions[0].Value).toBe('abcDEF123');
  });

  it('are only for the broadcaster or an admin', async () => {
    mockDynamo({ GetCommand: () => ({ Item: broadcast }) });
    const cw = vi.spyOn(CloudWatchClient.prototype, 'send').mockResolvedValue({ MetricDataResults: [] } as never);
    const { handler } = await loadApi();

    expect((await handler(httpEvent('GET', '/broadcasts/bc_1/metrics', { ...params, user: { sub: 'viewer_1' } }))).statusCode).toBe(403);
    expect((await handler(httpEvent('GET', '/broadcasts/bc_1/metrics', { ...params, user: { sub: 'admin_1', 'cognito:groups': '[admins]' } }))).statusCode).toBe(200);
    expect(cw).toHaveBeenCalledTimes(1);
  });
});

describe('stream health', () => {
  it('reports resolution, frame rate, bitrate and audio from the IVS stream session', async () => {
    mockDynamo({ GetCommand: () => ({ Item: { ...broadcast, interruptions: 2, reconnections: 1 } }) });
    const ivs = mockIvs({
      GetStreamCommand: () => ({ stream: { state: 'LIVE', health: 'HEALTHY', viewerCount: 12, streamId: 'st-1234567890abcdefghijklmn' } }),
      GetStreamSessionCommand: () => ({ streamSession: { ingestConfiguration: { video: { videoWidth: 1280, videoHeight: 720, targetFramerate: 30, targetBitrate: 3_500_000 }, audio: { channels: 2 } } } }),
    });
    const { handler } = await loadApi();

    const result = await handler(httpEvent('GET', '/broadcasts/bc_1/health', params));

    expect(parse(result)).toMatchObject({ connectionState: 'CONNECTED', viewerCount: 12, resolution: '1280x720', frameRate: 30, bitrateKbps: 3500, audioAvailable: true, ingestHealth: 'HEALTHY', interruptions: 2, reconnectionEvents: 1 });
    expect(ivs.of('GetStreamSessionCommand')[0]).toEqual({ channelArn, streamId: 'st-1234567890abcdefghijklmn' });
  });

  it('flags a starving encoder', async () => {
    mockDynamo({ GetCommand: () => ({ Item: broadcast }) });
    mockIvs({
      GetStreamCommand: () => ({ stream: { state: 'LIVE', health: 'STARVING', viewerCount: 1, streamId: 'st-1' } }),
      GetStreamSessionCommand: () => ({ streamSession: { ingestConfigurations: { videoConfigurations: [{ videoWidth: 640, videoHeight: 360, targetFramerate: 15 }], audioConfigurations: [] } } }),
    });
    const { handler } = await loadApi();

    expect(parse(await handler(httpEvent('GET', '/broadcasts/bc_1/health', params)))).toMatchObject({ connectionState: 'RECONNECTING', ingestHealth: 'STARVING', resolution: '640x360', frameRate: 15 });
  });

  it('still answers when the session details cannot be read', async () => {
    mockDynamo({ GetCommand: () => ({ Item: broadcast }) });
    mockIvs({ GetStreamCommand: () => ({ stream: { state: 'LIVE', health: 'HEALTHY', viewerCount: 4 } }), GetStreamSessionCommand: () => { throw awsError('AccessDeniedException'); } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { handler } = await loadApi();

    const result = await handler(httpEvent('GET', '/broadcasts/bc_1/health', params));

    expect(result.statusCode).toBe(200);
    expect(parse(result)).toMatchObject({ connectionState: 'CONNECTED', viewerCount: 4, resolution: null, bitrateKbps: null });
  });

  it('reports an offline channel without asking for a session', async () => {
    mockDynamo({ GetCommand: () => ({ Item: { ...broadcast, status: 'READY' } }) });
    const ivs = mockIvs({ GetStreamCommand: () => { throw awsError('ChannelNotBroadcasting'); } });
    const { handler } = await loadApi();

    expect(parse(await handler(httpEvent('GET', '/broadcasts/bc_1/health', params)))).toMatchObject({ connectionState: 'DISCONNECTED', viewerCount: null, interruptions: 0 });
    expect(ivs.of('GetStreamSessionCommand')).toHaveLength(0);
  });

  it('counts interruptions and reconnections from IVS stream events', async () => {
    const dynamo = mockDynamo({ QueryCommand: () => ({ Items: [] }) });
    mockIvs({ ListTagsForResourceCommand: () => ({ tags: { application: 'StreamX', broadcastId: 'bc_1' } }) });
    const { ivsEventHandler } = await loadApi();

    await ivsEventHandler({ resources: [channelArn], detail: { event_name: 'Stream End' } } as never);
    await ivsEventHandler({ resources: [channelArn], detail: { event_name: 'Stream Start' } } as never);

    const [drop, recover] = dynamo.of('UpdateCommand');
    expect(drop.UpdateExpression).toContain('ADD interruptions :one');
    expect(recover.UpdateExpression).toContain('ADD reconnections :one');
  });
});

describe('caption transcripts', () => {
  it('returns saved captions to the broadcaster only', async () => {
    mockDynamo({
      GetCommand: () => ({ Item: broadcast }),
      QueryCommand: () => ({ Items: [{ broadcastId: 'bc_1', timestamp: '2026-12-01T00:00:05.000Z#a', spokenAt: '2026-12-01T00:00:04.000Z', text: 'Hello everyone', language: 'en-US' }] }),
    });
    const { handler } = await loadApi();

    const owner = await handler(httpEvent('GET', '/broadcasts/bc_1/transcript', { ...params, user: { sub: 'host_1' } }));
    expect(owner.statusCode).toBe(200);
    expect(parse(owner)).toEqual([{ broadcastId: 'bc_1', timestamp: '2026-12-01T00:00:04.000Z', text: 'Hello everyone', language: 'en-US' }]);
    expect((await handler(httpEvent('GET', '/broadcasts/bc_1/transcript', { ...params, user: { sub: 'viewer_1' } }))).statusCode).toBe(403);
  });

  it('saves final caption lines from the host, and skips partial ones', async () => {
    vi.stubEnv('COGNITO_USER_POOL_ID', 'ap-southeast-2_TestPool1');
    vi.stubEnv('COGNITO_CLIENT_ID', 'test-client');
    const dynamo = mockDynamo({
      GetCommand: (command) => command.input.TableName === 'streamx-connections'
        ? { Item: { connectionId: 'conn_1', broadcastId: 'bc_1', userId: 'host_1', endpoint: 'https://ws.example/prod' } }
        : { Item: { broadcastId: 'bc_1', hostId: 'host_1' } },
      QueryCommand: () => ({ Items: [] }),
    });
    vi.spyOn(ApiGatewayManagementApiClient.prototype, 'send').mockResolvedValue({} as never);
    const { handler } = await import('../backend/src/functions/websocketHandler');
    const caption = (payload: Record<string, unknown>) => handler({ requestContext: { connectionId: 'conn_1', routeKey: '$default', domainName: 'ws.example', stage: 'prod' }, body: JSON.stringify({ type: 'TRANSCRIPT', payload: { broadcastId: 'bc_1', id: 'r1', ...payload } }) });

    expect((await caption({ text: 'Hello ev', isFinal: false, timestamp: '2026-12-01T00:00:04.000Z' })).statusCode).toBe(200);
    expect((await caption({ text: 'Hello everyone', isFinal: true, timestamp: '2026-12-01T00:00:04.000Z', language: 'en-US' })).statusCode).toBe(200);

    const saved = dynamo.of('PutCommand');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ TableName: 'streamx-transcripts', Item: { broadcastId: 'bc_1', spokenAt: '2026-12-01T00:00:04.000Z', text: 'Hello everyone', language: 'en-US' } });
  });
});
