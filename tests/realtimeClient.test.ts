import { afterEach, describe, expect, it, vi } from 'vitest';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  constructor(public url: string, public protocols?: string[]) { FakeWebSocket.instances.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; this.onclose?.(); }
  open() { this.readyState = FakeWebSocket.OPEN; this.onopen?.(); }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
  FakeWebSocket.instances = [];
});

async function loadClient(signedIn: boolean) {
  const session = memoryStorage();
  if (signedIn) {
    session.setItem('streamx_cognito_access', 'header.payload.signature');
    session.setItem('streamx_cognito_expires', String(Date.now() + 3600_000));
  }
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('window', {
    location: { origin: 'https://app.example.test' },
    dispatchEvent: vi.fn(),
    __STREAMX_CONFIG__: { cognitoClientId: 'client', cognitoDomain: 'https://auth.example.test', awsRegion: 'ap-southeast-2', userPoolId: 'ap-southeast-2_pool', appMode: 'production' },
  });
  return import('../apps/web/src/services/realtime');
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('RealtimeClient', () => {
  it('sends the token as a subprotocol and keeps it out of the URL', async () => {
    const { RealtimeClient } = await loadClient(true);
    new RealtimeClient('bc_1', 'wss://ws.example/prod').connect();
    await flush();

    const socket = FakeWebSocket.instances[0];
    expect(socket.url).toBe('wss://ws.example/prod?broadcastId=bc_1');
    expect(socket.protocols).toEqual(['streamx.v1', 'auth.header.payload.signature']);
  });

  it('connects signed-out viewers anonymously', async () => {
    const { RealtimeClient } = await loadClient(false);
    new RealtimeClient('bc_1', 'wss://ws.example/prod').connect();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0].protocols).toBeUndefined();
  });

  it('pings every five minutes while open and reports connection changes', async () => {
    const { RealtimeClient, KEEPALIVE_MS } = await loadClient(false);
    const client = new RealtimeClient('bc_1', 'wss://ws.example/prod');
    const changes: boolean[] = [];
    client.onConnectionChange((open) => changes.push(open));
    client.connect();
    await flush();
    vi.useFakeTimers();
    const socket = FakeWebSocket.instances[0];
    socket.open();

    vi.advanceTimersByTime(KEEPALIVE_MS);
    expect(JSON.parse(socket.sent[0])).toMatchObject({ type: 'PING' });
    expect(client.isOpen()).toBe(true);

    client.disconnect();
    expect(changes).toEqual([true, false]);
    vi.advanceTimersByTime(KEEPALIVE_MS * 2);
    expect(socket.sent).toHaveLength(1);
  });

  it('does not pass PONG frames to listeners', async () => {
    const { RealtimeClient } = await loadClient(false);
    const client = new RealtimeClient('bc_1', 'wss://ws.example/prod');
    const received: string[] = [];
    client.subscribe((message) => received.push(message.type));
    client.connect();
    await flush();
    const socket = FakeWebSocket.instances[0];
    socket.open();
    socket.onmessage?.({ data: JSON.stringify({ type: 'PONG', payload: { timestamp: 1 } }) });
    socket.onmessage?.({ data: JSON.stringify({ type: 'BROADCAST_STATUS', payload: { broadcastId: 'bc_1', status: 'LIVE' } }) });

    expect(received).toEqual(['BROADCAST_STATUS']);
  });
});
