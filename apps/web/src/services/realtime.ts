import type { WebSocketMessage } from '@streamx/shared';
import { freshAccessToken } from './authTokens';

type MessageListener = (msg: WebSocketMessage) => void;
type ConnectionListener = (open: boolean) => void;

/** API Gateway closes WebSockets after 10 idle minutes; a ping every 5 keeps them open. */
export const KEEPALIVE_MS = 5 * 60_000;

/**
 * Dual-mode Realtime Client:
 * - In production/WS mode, connects to API Gateway WebSocket with exponential backoff reconnect.
 *   Signed-in users send their access token as a subprotocol; signed-out viewers connect
 *   without one and only receive updates.
 * - In local development mode, also bridges via BroadcastChannel so multiple browser tabs
 *   (Broadcaster Studio + Viewer Studio) sync polls, votes, and captions instantaneously.
 */
export class RealtimeClient {
  private ws: WebSocket | null = null;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<MessageListener>();
  private connectionListeners = new Set<ConnectionListener>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private broadcastId: string;
  private wsUrl?: string;
  private token?: string | null;
  private closedByUser = false;

  constructor(broadcastId: string, wsUrl?: string, token?: string | null) {
    this.broadcastId = broadcastId;
    this.wsUrl = wsUrl;
    this.token = token;
  }

  public connect(): void {
    this.closedByUser = false;
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(`streamx-room-${this.broadcastId}`);
      this.channel.onmessage = (event) => {
        if (event.data) {
          this.emit(event.data as WebSocketMessage);
        }
      };
    }

    if (this.wsUrl && this.wsUrl.startsWith('ws')) {
      void this.connectWebSocket(this.wsUrl);
    }
  }

  /** True while the server WebSocket is open (always false in local mock mode). */
  public isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Called with true when the socket opens (including after a reconnect) and false when it drops. */
  public onConnectionChange(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    return () => { this.connectionListeners.delete(listener); };
  }

  private async connectWebSocket(url: string): Promise<void> {
    try {
      // No session (or one that can no longer refresh) means a receive-only anonymous connection.
      const currentToken = await freshAccessToken().catch(() => null);
      if (this.closedByUser) return;
      const token = currentToken ?? this.token ?? null;
      const query = new URLSearchParams({ broadcastId: this.broadcastId });
      // The token travels as a subprotocol, never in the URL (see websocketHandler).
      const ws = new WebSocket(`${url}?${query.toString()}`, token ? ['streamx.v1', `auth.${token}`] : undefined);
      this.ws = ws;
      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.startKeepalive();
        this.connectionListeners.forEach((fn) => fn(true));
      };
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WebSocketMessage;
          if (parsed.type !== 'PONG') this.emit(parsed);
        } catch {
          // Ignore malformed frames
        }
      };
      ws.onclose = () => {
        this.stopKeepalive();
        if (this.ws === ws) this.ws = null;
        this.connectionListeners.forEach((fn) => fn(false));
        if (!this.closedByUser) {
          this.scheduleReconnect(url);
        }
      };
      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.scheduleReconnect(url);
    }
  }

  private startKeepalive(): void {
    this.stopKeepalive();
    this.keepaliveTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'PING', payload: { timestamp: Date.now() } }));
      }
    }, KEEPALIVE_MS);
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
  }

  private scheduleReconnect(url: string): void {
    if (this.reconnectTimer) return;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 15000);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) {
        void this.connectWebSocket(url);
      }
    }, delay);
  }

  public send(message: WebSocketMessage): void {
    this.emit(message);
    if (this.channel) {
      this.channel.postMessage(message);
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  public subscribe(listener: MessageListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(message: WebSocketMessage): void {
    this.listeners.forEach((fn) => fn(message));
  }

  public disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopKeepalive();
    this.ws?.close();
    this.ws = null;
    this.channel?.close();
    this.channel = null;
  }
}
