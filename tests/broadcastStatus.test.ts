import { afterEach, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { IvsClient, ListTagsForResourceCommand, StopStreamCommand } from '@aws-sdk/client-ivs';

const CHANNEL = 'arn:aws:ivs:ap-southeast-2:123456789012:channel/abc';

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

function mockIvs(tags: Record<string, string> | undefined) {
  const sent: unknown[] = [];
  vi.spyOn(IvsClient.prototype, 'send').mockImplementation((async (command: unknown) => {
    sent.push(command);
    if (command instanceof ListTagsForResourceCommand) return { tags };
    if (command instanceof StopStreamCommand) return {};
    throw new Error('Unexpected IVS command');
  }) as never);
  return sent;
}

function mockDynamo(handlers: { get?: () => unknown; update?: (command: UpdateCommand) => unknown }) {
  const updates: UpdateCommand[] = [];
  vi.spyOn(DynamoDBDocumentClient.prototype, 'send').mockImplementation((async (command: unknown) => {
    if (command instanceof GetCommand) return { Item: handlers.get?.() };
    if (command instanceof UpdateCommand) { updates.push(command); return handlers.update?.(command) ?? {}; }
    throw new Error('Unexpected DynamoDB command');
  }) as never);
  return updates;
}

function conditionalFailure() {
  return Object.assign(new Error('The conditional request failed'), { name: 'ConditionalCheckFailedException' });
}

const streamEvent = (eventName: string) => ({ resources: [CHANNEL], detail: { event_name: eventName } });

describe('IVS stream state events', () => {
  it('marks a LIVE broadcast INTERRUPTED when its stream ends', async () => {
    mockIvs({ application: 'StreamX', broadcastId: 'bc_1' });
    const updates = mockDynamo({});
    const { ivsEventHandler } = await import('../backend/src/functions/apiHandler');

    await ivsEventHandler(streamEvent('Stream End'));

    expect(updates).toHaveLength(1);
    expect(updates[0].input.Key).toEqual({ broadcastId: 'bc_1' });
    expect(updates[0].input.ConditionExpression).toBe('#status = :from AND channelArn = :channelArn');
    expect(updates[0].input.ExpressionAttributeValues).toMatchObject({ ':from': 'LIVE', ':to': 'INTERRUPTED', ':channelArn': CHANNEL });
  });

  it('treats a stream failure like a stream end', async () => {
    mockIvs({ application: 'StreamX', broadcastId: 'bc_1' });
    const updates = mockDynamo({});
    const { ivsEventHandler } = await import('../backend/src/functions/apiHandler');

    await ivsEventHandler(streamEvent('Stream Failure'));

    expect(updates[0].input.ExpressionAttributeValues).toMatchObject({ ':from': 'LIVE', ':to': 'INTERRUPTED' });
  });

  it('returns an INTERRUPTED broadcast to LIVE when the stream reconnects', async () => {
    mockIvs({ application: 'StreamX', broadcastId: 'bc_1' });
    const updates = mockDynamo({});
    const { ivsEventHandler } = await import('../backend/src/functions/apiHandler');

    await ivsEventHandler(streamEvent('Stream Start'));

    expect(updates[0].input.ExpressionAttributeValues).toMatchObject({ ':from': 'INTERRUPTED', ':to': 'LIVE' });
  });

  it('ignores channels that StreamX did not create', async () => {
    mockIvs({ owner: 'someone-else' });
    const updates = mockDynamo({});
    const { ivsEventHandler } = await import('../backend/src/functions/apiHandler');

    await ivsEventHandler(streamEvent('Stream End'));

    expect(updates).toHaveLength(0);
  });

  it('ignores unrelated IVS events without calling IVS', async () => {
    const ivsCalls = mockIvs({ application: 'StreamX', broadcastId: 'bc_1' });
    const updates = mockDynamo({});
    const { ivsEventHandler } = await import('../backend/src/functions/apiHandler');

    await ivsEventHandler(streamEvent('Session Created'));

    expect(ivsCalls).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it('leaves READY or ENDED broadcasts alone (conditional check fails quietly)', async () => {
    mockIvs({ application: 'StreamX', broadcastId: 'bc_1' });
    mockDynamo({ update: () => { throw conditionalFailure(); } });
    const { ivsEventHandler } = await import('../backend/src/functions/apiHandler');

    await expect(ivsEventHandler(streamEvent('Stream End'))).resolves.toBeUndefined();
  });
});

describe('host start and end actions', () => {
  const host = { sub: 'host_1' };
  const action = (path: 'start' | 'stop') => ({
    rawPath: `/broadcasts/bc_1/${path}`,
    pathParameters: { broadcastId: 'bc_1' },
    isBase64Encoded: false,
    requestContext: { http: { method: 'POST' }, authorizer: { jwt: { claims: host } } },
  }) as unknown as APIGatewayProxyEventV2;

  it('lets the host end an INTERRUPTED broadcast', async () => {
    mockIvs(undefined);
    const updates = mockDynamo({ get: () => ({ broadcastId: 'bc_1', hostId: 'host_1', status: 'INTERRUPTED', channelArn: CHANNEL }) });
    const { handler } = await import('../backend/src/functions/apiHandler');

    const result = await handler(action('stop'));

    expect(result.statusCode).toBe(200);
    expect(updates[0].input.ConditionExpression).toBe('#status IN (:live, :interrupted)');
    expect(updates[0].input.ExpressionAttributeValues).toMatchObject({ ':status': 'ENDED' });
  });

  it('succeeds when a "Stream Start" event already moved the broadcast to LIVE', async () => {
    mockIvs(undefined);
    let reads = 0;
    mockDynamo({
      get: () => ({ broadcastId: 'bc_1', hostId: 'host_1', status: reads++ === 0 ? 'INTERRUPTED' : 'LIVE', channelArn: CHANNEL }),
      update: () => { throw conditionalFailure(); },
    });
    const { handler } = await import('../backend/src/functions/apiHandler');

    const result = await handler(action('start'));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(String(result.body))).toEqual({ broadcastId: 'bc_1', status: 'LIVE' });
  });

  it('reports a conflict when the status moved somewhere else', async () => {
    mockIvs(undefined);
    let reads = 0;
    mockDynamo({
      get: () => ({ broadcastId: 'bc_1', hostId: 'host_1', status: reads++ === 0 ? 'READY' : 'ENDED', channelArn: CHANNEL }),
      update: () => { throw conditionalFailure(); },
    });
    const { handler } = await import('../backend/src/functions/apiHandler');

    const result = await handler(action('start'));

    expect(result.statusCode).toBe(409);
  });
});
