import type { WebSocketMessage } from '@streamx/shared';
import { cognitoEnabled, freshAccessToken } from './authTokens';

type MessageListener = (msg: WebSocketMessage) => void;

/**
 * Dual-mode Realtime Client:
 * - In production/WS mode, connects to API Gateway WebSocket with exponential backoff reconnect.
 * - In local development mode, also bridges via BroadcastChannel so multiple browser tabs
 *   (Broadcaster Studio + Viewer Studio) sync polls, votes, and captions instantaneously.
 */
export class RealtimeClient {
  private ws: WebSocket | null = null;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<MessageListener>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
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
      this.connectWebSocket(this.wsUrl);
    }
  }

  private async connectWebSocket(url: string): Promise<void> {
    try {
      const currentToken = await freshAccessToken().catch(() => null);
      if (this.closedByUser || (cognitoEnabled && !currentToken)) return;
      const token = currentToken ?? this.token;
      const query = new URLSearchParams({ broadcastId: this.broadcastId, ...(token ? { token } : {}) });
      this.ws = new WebSocket(`${url}?${query.toString()}`);
      this.ws.onopen = () => {
        this.reconnectAttempts = 0;
      };
      this.ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WebSocketMessage;
          this.emit(parsed);
        } catch {
          // Ignore malformed frames
        }
      };
      this.ws.onclose = () => {
        if (!this.closedByUser) {
          this.scheduleReconnect(url);
        }
      };
      this.ws.onerror = () => {
        this.ws?.close();
      };
    } catch {
      this.scheduleReconnect(url);
    }
  }

  private scheduleReconnect(url: string): void {
    if (this.reconnectTimer) return;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 15000);
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) {
        this.connectWebSocket(url);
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
    this.ws?.close();
    this.ws = null;
    this.channel?.close();
    this.channel = null;
  }
}
