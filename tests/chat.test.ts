import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { awsError, httpEvent, mockDynamo, parse } from './helpers/aws';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

const loadSocket = () => {
  vi.stubEnv('COGNITO_USER_POOL_ID', 'ap-southeast-2_TestPool1');
  vi.stubEnv('COGNITO_CLIENT_ID', 'test-client');
  return import('../backend/src/functions/websocketHandler');
};
const loadApi = async () => (await import('../backend/src/functions/apiHandler')).handler;

const endpoint = 'https://ws.example/prod';
const viewer = { connectionId: 'conn_1', broadcastId: 'bc_1', userId: 'user_1', displayName: 'Sam', isHost: false, endpoint };

function chatEvent(payload: unknown) {
  return { requestContext: { connectionId: 'conn_1', routeKey: '$default', domainName: 'ws.example', stage: 'prod' }, body: JSON.stringify({ type: 'CHAT_SEND', payload }) };
}

/** Captures every frame posted to WebSocket clients. */
function capturePosts() {
  const post = vi.spyOn(ApiGatewayManagementApiClient.prototype, 'send').mockResolvedValue({} as never);
  return () => post.mock.calls.map(([command]) => {
    const input = (command as { input: { ConnectionId: string; Data: Uint8Array } }).input;
    return { to: input.ConnectionId, frame: JSON.parse(Buffer.from(input.Data).toString()) as { type: string; payload: Record<string, unknown> } };
  });
}

describe('sending chat over the WebSocket', () => {
  it('saves the message with a TTL and delivers it to everyone watching', async () => {
    const dynamo = mockDynamo({
      GetCommand: () => ({ Item: viewer }),
      QueryCommand: () => ({ Items: [{ connectionId: 'conn_1', endpoint }, { connectionId: 'conn_2', endpoint }] }),
    });
    const posts = capturePosts();
    const { handler } = await loadSocket();

    const result = await handler(chatEvent({ broadcastId: 'bc_1', text: '  hello   everyone  ' }));

    expect(result.statusCode).toBe(200);
    const saved = dynamo.of('PutCommand')[0];
    expect(saved.TableName).toBe('streamx-chat');
    expect(saved.Item).toMatchObject({ broadcastId: 'bc_1', userId: 'user_1', userName: 'Sam', isHost: false, text: 'hello everyone' });
    expect((saved.Item as { expiresAt: number }).expiresAt).toBeGreaterThan(Date.now() / 1000 + 6 * 24 * 3600);
    const delivered = posts().filter((post) => post.frame.type === 'CHAT_MESSAGE');
    expect(delivered.map((post) => post.to).sort()).toEqual(['conn_1', 'conn_2']);
    expect(delivered[0].frame.payload).toMatchObject({ userName: 'Sam', text: 'hello everyone' });
    expect(delivered[0].frame.payload).not.toHaveProperty('userId');
  });

  it('refuses signed-out viewers', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { ...viewer, userId: undefined, anonymous: true } }) });
    const posts = capturePosts();
    const { handler } = await loadSocket();

    const result = await handler(chatEvent({ broadcastId: 'bc_1', text: 'hi' }));

    expect(result.statusCode).toBe(403);
    expect(dynamo.of('PutCommand')).toHaveLength(0);
    expect(posts()[0].frame).toEqual({ type: 'CHAT_ERROR', payload: { message: 'Sign in to chat.' } });
  });

  it('refuses empty and over-long messages', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: viewer }) });
    capturePosts();
    const { handler } = await loadSocket();

    expect((await handler(chatEvent({ broadcastId: 'bc_1', text: '   ' }))).statusCode).toBe(400);
    expect((await handler(chatEvent({ broadcastId: 'bc_1', text: 'x'.repeat(301) }))).statusCode).toBe(400);
    expect((await handler(chatEvent({ broadcastId: 'bc_1', text: 42 }))).statusCode).toBe(400);
    expect(dynamo.of('PutCommand')).toHaveLength(0);
  });

  it('refuses messages for a different broadcast than the connection joined', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: viewer }) });
    capturePosts();
    const { handler } = await loadSocket();

    expect((await handler(chatEvent({ broadcastId: 'bc_other', text: 'hi' }))).statusCode).toBe(400);
    expect(dynamo.of('PutCommand')).toHaveLength(0);
  });

  it('rate-limits a connection that sends faster than once a second', async () => {
    const dynamo = mockDynamo({
      GetCommand: () => ({ Item: viewer }),
      UpdateCommand: () => { throw awsError('ConditionalCheckFailedException'); },
    });
    const posts = capturePosts();
    const { handler } = await loadSocket();

    const result = await handler(chatEvent({ broadcastId: 'bc_1', text: 'spam' }));

    expect(result.statusCode).toBe(429);
    expect(dynamo.of('UpdateCommand')[0].ConditionExpression).toContain('lastChatAt < :cutoff');
    expect(dynamo.of('PutCommand')).toHaveLength(0);
    expect(posts()[0].frame.type).toBe('CHAT_ERROR');
  });

  it('labels the host as host', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { ...viewer, isHost: true, displayName: 'Host' } }), QueryCommand: () => ({ Items: [] }) });
    capturePosts();
    const { handler } = await loadSocket();

    await handler(chatEvent({ broadcastId: 'bc_1', text: 'welcome' }));

    expect(dynamo.of('PutCommand')[0].Item).toMatchObject({ isHost: true, userName: 'Host' });
  });

  it('marks the broadcaster as host when they connect', async () => {
    const { CognitoJwtVerifier } = await import('aws-jwt-verify');
    vi.spyOn(CognitoJwtVerifier.prototype, 'verify').mockResolvedValue({ sub: 'host_1' } as never);
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { broadcastId: 'bc_1', hostId: 'host_1' } }) });
    const { handler } = await loadSocket();

    await handler({ requestContext: { connectionId: 'conn_1', routeKey: '$connect', domainName: 'ws.example', stage: 'prod' }, queryStringParameters: { broadcastId: 'bc_1' }, headers: { 'Sec-WebSocket-Protocol': 'streamx.v1, auth.host.jwt.token' } });

    expect(dynamo.of('PutCommand')[0].Item).toMatchObject({ userId: 'host_1', isHost: true, displayName: 'Viewer' });
  });
});

describe('chat history and moderation (HTTP API)', () => {
  const broadcast = { broadcastId: 'bc_1', hostId: 'host_1', title: 'Show', status: 'LIVE', createdAt: '2026-12-01T00:00:00.000Z' };
  const newestFirst = [
    { broadcastId: 'bc_1', messageId: '2026-12-01T00:00:02.000Z#b', userId: 'user_2', userName: 'Lee', isHost: false, text: 'second', sentAt: '2026-12-01T00:00:02.000Z', expiresAt: 1 },
    { broadcastId: 'bc_1', messageId: '2026-12-01T00:00:01.000Z#a', userId: 'user_1', userName: 'Sam', isHost: false, text: 'first', sentAt: '2026-12-01T00:00:01.000Z', expiresAt: 1 },
  ];

  it('returns recent messages to anyone, oldest first, without account IDs', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: broadcast }), QueryCommand: () => ({ Items: newestFirst }) });
    const handler = await loadApi();

    const result = await handler(httpEvent('GET', '/broadcasts/bc_1/chat', { pathParameters: { broadcastId: 'bc_1' } }));

    expect(result.statusCode).toBe(200);
    const body = parse(result) as Array<Record<string, unknown>>;
    expect(body.map((message) => message.text)).toEqual(['first', 'second']);
    for (const message of body) { expect(message).not.toHaveProperty('userId'); expect(message).not.toHaveProperty('expiresAt'); }
    expect(dynamo.of('QueryCommand')[0]).toMatchObject({ TableName: 'streamx-chat', ScanIndexForward: false, Limit: 50 });
  });

  it('returns 404 for the chat of a broadcast that does not exist', async () => {
    mockDynamo({ GetCommand: () => ({}) });
    const handler = await loadApi();

    const result = await handler(httpEvent('GET', '/broadcasts/missing/chat', { pathParameters: { broadcastId: 'missing' } }));

    expect(result.statusCode).toBe(404);
  });

  it('lets the host remove a message and tells viewers', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: broadcast }), QueryCommand: () => ({ Items: [] }) });
    const handler = await loadApi();

    const result = await handler(httpEvent('POST', '/broadcasts/bc_1/chat/delete', { body: { messageId: newestFirst[0].messageId }, user: { sub: 'host_1' }, pathParameters: { broadcastId: 'bc_1' } }));

    expect(result.statusCode).toBe(200);
    expect(dynamo.of('DeleteCommand')[0]).toMatchObject({ TableName: 'streamx-chat', Key: { broadcastId: 'bc_1', messageId: newestFirst[0].messageId } });
  });

  it('lets an admin remove a message', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: broadcast }), QueryCommand: () => ({ Items: [] }) });
    const handler = await loadApi();

    const result = await handler(httpEvent('POST', '/broadcasts/bc_1/chat/delete', { body: { messageId: 'm' }, user: { sub: 'admin_1', 'cognito:groups': '[admins]' }, pathParameters: { broadcastId: 'bc_1' } }));

    expect(result.statusCode).toBe(200);
    expect(dynamo.of('DeleteCommand')).toHaveLength(1);
  });

  it('does not let other viewers remove messages', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: broadcast }) });
    const handler = await loadApi();

    const result = await handler(httpEvent('POST', '/broadcasts/bc_1/chat/delete', { body: { messageId: 'm' }, user: { sub: 'user_1' }, pathParameters: { broadcastId: 'bc_1' } }));

    expect(result.statusCode).toBe(403);
    expect(dynamo.of('DeleteCommand')).toHaveLength(0);
  });

  it('requires a message ID', async () => {
    mockDynamo({ GetCommand: () => ({ Item: broadcast }) });
    const handler = await loadApi();

    const result = await handler(httpEvent('POST', '/broadcasts/bc_1/chat/delete', { body: {}, user: { sub: 'host_1' }, pathParameters: { broadcastId: 'bc_1' } }));

    expect(result.statusCode).toBe(400);
  });
});
