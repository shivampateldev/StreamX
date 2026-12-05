import { afterEach, describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('poll vote API', () => {
  it('sends DynamoDB a condition with the real option index, not a literal placeholder', async () => {
    const poll = {
      pollId: 'poll_1', broadcastId: 'bc_1', question: 'Q?', status: 'ACTIVE', totalVotes: 0, createdAt: '2026-01-01T00:00:00.000Z',
      options: [{ id: 'opt_a', text: 'A', votes: 0 }, { id: 'opt_b', text: 'B', votes: 0 }],
    };
    let transaction: TransactWriteCommand | undefined;
    vi.spyOn(DynamoDBDocumentClient.prototype, 'send').mockImplementation((async (command: unknown) => {
      if (command instanceof GetCommand) return { Item: poll };
      if (command instanceof TransactWriteCommand) { transaction = command; return {}; }
      throw new Error('Unexpected DynamoDB command');
    }) as never);

    const { handler } = await import('../backend/src/functions/apiHandler');
    const event = {
      rawPath: '/polls/poll_1/vote',
      pathParameters: { pollId: 'poll_1' },
      body: JSON.stringify({ optionId: 'opt_b' }),
      isBase64Encoded: false,
      requestContext: { http: { method: 'POST' }, authorizer: { jwt: { claims: { sub: 'user_1' } } } },
    } as unknown as APIGatewayProxyEventV2;

    const result = await handler(event);
    expect(result.statusCode).toBe(200);
    const update = transaction?.input.TransactItems?.[1]?.Update;
    expect(update?.ConditionExpression).toBe('#status = :active AND options[1].id = :optionId');
    expect(update?.ConditionExpression).not.toContain('$');
  });
});

describe('public API requests', () => {
  async function loadClient() {
    vi.stubGlobal('sessionStorage', memoryStorage());
    vi.stubGlobal('window', {
      location: { origin: 'https://app.example.test' },
      dispatchEvent: vi.fn(),
      __STREAMX_CONFIG__: {
        apiBaseUrl: 'https://api.example.test',
        cognitoClientId: 'client',
        cognitoDomain: 'https://auth.example.test',
        awsRegion: 'us-east-1',
        userPoolId: 'us-east-1_pool',
        videoProvider: 'aws',
        appMode: 'production',
      },
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ broadcastId: 'bc_1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    return { client: await import('../apps/web/src/services/apiClient'), fetchMock };
  }

  it('lets a signed-out viewer load a broadcast, its polls and its health without a token', async () => {
    const { client, fetchMock } = await loadClient();
    await expect(client.getBroadcastRemote('bc_1')).resolves.toEqual({ broadcastId: 'bc_1' });
    await client.listPollsRemote('bc_1');
    await client.healthRemote('bc_1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls as unknown as Array<[string, RequestInit]>) {
      expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    }
  });

  it('still blocks protected requests for a signed-out user', async () => {
    const { client, fetchMock } = await loadClient();
    await expect(client.listBroadcastsRemote()).rejects.toThrow('Your sign-in expired');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
