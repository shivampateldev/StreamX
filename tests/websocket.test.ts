import { afterEach, describe, expect, it, vi } from 'vitest';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { mockDynamo } from './helpers/aws';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

// The handler builds its token verifier at load time, as in Lambda.
const load = () => {
  vi.stubEnv('COGNITO_USER_POOL_ID', 'ap-southeast-2_TestPool1');
  vi.stubEnv('COGNITO_CLIENT_ID', 'test-client');
  return import('../backend/src/functions/websocketHandler');
};

function connectEvent(headers: Record<string, string> = {}, query: Record<string, string> = { broadcastId: 'bc_1' }) {
  return { requestContext: { connectionId: 'conn_1', routeKey: '$connect', domainName: 'ws.example', stage: 'prod' }, queryStringParameters: query, headers };
}

function acceptToken(sub = 'user_1') {
  return vi.spyOn(CognitoJwtVerifier.prototype, 'verify').mockImplementation((async (token: string) => {
    if (token !== 'good.jwt.token') throw new Error('invalid token');
    return { sub };
  }) as never);
}

describe('WebSocket subprotocol auth', () => {
  it('reads the token from the subprotocol header, case-insensitively', async () => {
    const { readSubprotocols } = await load();
    expect(readSubprotocols({ 'sec-websocket-protocol': 'streamx.v1, auth.a.b.c' })).toEqual({ offered: true, token: 'a.b.c' });
    expect(readSubprotocols({ 'Sec-WebSocket-Protocol': 'streamx.v1' })).toEqual({ offered: true, token: undefined });
    expect(readSubprotocols({})).toEqual({ offered: false, token: undefined });
  });

  it('accepts a signed-in viewer and echoes the StreamX subprotocol', async () => {
    acceptToken();
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { broadcastId: 'bc_1' } }) });
    const { handler } = await load();

    const result = await handler(connectEvent({ 'Sec-WebSocket-Protocol': 'streamx.v1, auth.good.jwt.token' }));

    expect(result).toMatchObject({ statusCode: 200, headers: { 'Sec-WebSocket-Protocol': 'streamx.v1' } });
    expect(dynamo.of('PutCommand')[0].Item).toMatchObject({ connectionId: 'conn_1', broadcastId: 'bc_1', userId: 'user_1' });
  });

  it('rejects an invalid token', async () => {
    acceptToken();
    mockDynamo();
    const { handler } = await load();

    const result = await handler(connectEvent({ 'Sec-WebSocket-Protocol': 'streamx.v1, auth.forged' }));

    expect(result.statusCode).toBe(401);
  });

  it('ignores a token passed in the URL (the viewer joins anonymously)', async () => {
    const verify = acceptToken();
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { broadcastId: 'bc_1' } }) });
    const { handler } = await load();

    const result = await handler(connectEvent({}, { broadcastId: 'bc_1', token: 'good.jwt.token' }));

    expect(result.statusCode).toBe(200);
    expect(verify).not.toHaveBeenCalled();
    expect(dynamo.of('PutCommand')[0].Item).toMatchObject({ anonymous: true });
    expect((dynamo.of('PutCommand')[0].Item as Record<string, unknown>).userId).toBeUndefined();
  });
});

function messageEvent(body: unknown) {
  return { requestContext: { connectionId: 'conn_1', routeKey: '$default', domainName: 'ws.example', stage: 'prod' }, body: JSON.stringify(body) };
}

describe('signed-out viewers', () => {
  it('can connect without a token and receive updates', async () => {
    const verify = acceptToken();
    const dynamo = mockDynamo({ GetCommand: () => ({ Item: { broadcastId: 'bc_1' } }) });
    const { handler } = await load();

    const result = await handler(connectEvent());

    expect(result).toEqual({ statusCode: 200, body: 'Connected.' });
    expect(verify).not.toHaveBeenCalled();
    expect(dynamo.of('PutCommand')[0].Item).toMatchObject({ connectionId: 'conn_1', broadcastId: 'bc_1', anonymous: true });
  });

  it('cannot connect to a broadcast that does not exist', async () => {
    const dynamo = mockDynamo({ GetCommand: () => ({}) });
    const { handler } = await load();

    expect((await handler(connectEvent())).statusCode).toBe(404);
    expect(dynamo.of('PutCommand')).toHaveLength(0);
  });

  it('get a PONG back for their keep-alive PING', async () => {
    mockDynamo({ GetCommand: () => ({ Item: { connectionId: 'conn_1', broadcastId: 'bc_1', anonymous: true, endpoint: 'https://ws.example/prod' } }) });
    const { ApiGatewayManagementApiClient } = await import('@aws-sdk/client-apigatewaymanagementapi');
    const post = vi.spyOn(ApiGatewayManagementApiClient.prototype, 'send').mockResolvedValue({} as never);
    const { handler } = await load();

    const result = await handler(messageEvent({ type: 'PING', payload: { timestamp: 1 } }));

    expect(result.statusCode).toBe(200);
    const sent = (post.mock.calls[0][0] as { input: { ConnectionId: string; Data: Uint8Array } }).input;
    expect(sent.ConnectionId).toBe('conn_1');
    expect(JSON.parse(Buffer.from(sent.Data).toString()).type).toBe('PONG');
  });

  it('cannot publish captions', async () => {
    mockDynamo({ GetCommand: (command) => command.input.TableName === 'streamx-connections'
      ? { Item: { connectionId: 'conn_1', broadcastId: 'bc_1', anonymous: true, endpoint: 'https://ws.example/prod' } }
      : { Item: { broadcastId: 'bc_1', hostId: 'host_1' } } });
    const { handler } = await load();

    const result = await handler(messageEvent({ type: 'TRANSCRIPT', payload: { broadcastId: 'bc_1', text: 'spoofed caption' } }));

    expect(result.statusCode).toBe(403);
  });
});
