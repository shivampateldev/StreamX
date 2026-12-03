import type {
  BroadcastStatus,
  StreamHealth,
  StreamMetric,
  TranscriptSegment,
} from '@streamx/shared';

export interface IVSChannelInfo {
  channelArn: string;
  playbackUrl: string;
  ingestEndpoint: string;
  latencyMode: 'LOW' | 'NORMAL';
  isMock: boolean;
}

export interface IVSProvider {
  readonly providerName: 'mock' | 'aws';
  createChannel(name: string): Promise<IVSChannelInfo>;
  getChannel(channelArn: string): Promise<IVSChannelInfo | null>;
  getStreamKey(channelArn: string, authToken: string): Promise<string>;
  startBroadcast(broadcastId: string, authToken?: string): Promise<{ status: BroadcastStatus }>;
  stopBroadcast(broadcastId: string, authToken?: string): Promise<{ status: BroadcastStatus }>;
  getPlaybackUrl(channelArn: string): Promise<string>;
  getStreamHealth(broadcastId: string): Promise<StreamHealth>;
}

/**
 * Local development mock provider.
 * Explicitly reports provider: 'mock' and never claims to be connected to Amazon IVS.
 */
export class MockIVSProvider implements IVSProvider {
  public readonly providerName = 'mock' as const;
  private channels = new Map<string, IVSChannelInfo>();
  private broadcastStates = new Map<string, BroadcastStatus>();

  async createChannel(name: string): Promise<IVSChannelInfo> {
    const id = Math.random().toString(36).slice(2, 10);
    const info: IVSChannelInfo = {
      channelArn: `arn:aws:ivs:us-east-1:000000000000:channel/mock-${id}`,
      playbackUrl: `mock://localhost/ivs/${name}-${id}/master.m3u8`,
      ingestEndpoint: `mock-ingest.streamx.local`,
      latencyMode: 'LOW',
      isMock: true,
    };
    this.channels.set(info.channelArn, info);
    return info;
  }

  async getChannel(channelArn: string): Promise<IVSChannelInfo | null> {
    return this.channels.get(channelArn) ?? null;
  }

  async getStreamKey(channelArn: string, authToken: string): Promise<string> {
    if (!authToken) {
      throw new Error('Unauthorized: auth token required to retrieve stream key');
    }
    if (!channelArn) {
      throw new Error('channelArn is required');
    }
    return `sk_mock_${btoa(channelArn).slice(0, 16)}`;
  }

  async startBroadcast(broadcastId: string, _authToken?: string): Promise<{ status: BroadcastStatus }> {
    this.broadcastStates.set(broadcastId, 'LIVE');
    return { status: 'LIVE' };
  }

  async stopBroadcast(broadcastId: string, _authToken?: string): Promise<{ status: BroadcastStatus }> {
    this.broadcastStates.set(broadcastId, 'ENDED');
    return { status: 'ENDED' };
  }

  async getPlaybackUrl(channelArn: string): Promise<string> {
    return (
      this.channels.get(channelArn)?.playbackUrl ??
      'mock://localhost/ivs/default/master.m3u8'
    );
  }

  async getStreamHealth(broadcastId: string): Promise<StreamHealth> {
    const state = this.broadcastStates.get(broadcastId) ?? 'READY';
    return {
      connectionState: state === 'LIVE' ? 'CONNECTED' : 'DISCONNECTED',
      viewerCount: null,
      broadcastState: state,
      resolution: state === 'LIVE' ? '1280x720' : null,
      frameRate: state === 'LIVE' ? 30 : null,
      audioAvailable: state === 'LIVE',
      playbackErrors: 0,
      reconnectionEvents: 0,
      interruptions: 0,
      lastUpdated: new Date().toISOString(),
      provider: 'mock',
    };
  }
}

/**
 * Production AWS IVS Provider.
 * Communicates with the authorized StreamX backend API; never holds AWS credentials in the browser.
 */
export class AWSIVSProvider implements IVSProvider {
  public readonly providerName = 'aws' as const;
  private apiBaseUrl: string;

  constructor(apiBaseUrl: string) {
    this.apiBaseUrl = apiBaseUrl.replace(/\/$/, '');
  }

  async createChannel(name: string): Promise<IVSChannelInfo> {
    const res = await fetch(`${this.apiBaseUrl}/ivs/channels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new Error(`Failed to create IVS channel: ${res.status}`);
    return res.json();
  }

  async getChannel(channelArn: string): Promise<IVSChannelInfo | null> {
    const res = await fetch(
      `${this.apiBaseUrl}/ivs/channels?arn=${encodeURIComponent(channelArn)}`
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Failed to get IVS channel: ${res.status}`);
    return res.json();
  }

  async getStreamKey(broadcastId: string, authToken: string): Promise<string> {
    const res = await fetch(`${this.apiBaseUrl}/ivs/stream-key`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ broadcastId }),
    });
    if (!res.ok) throw new Error(`Failed to retrieve stream key: ${res.status}`);
    const data = (await res.json()) as { streamKey: string };
    return data.streamKey;
  }

  async startBroadcast(broadcastId: string, authToken?: string): Promise<{ status: BroadcastStatus }> {
    const res = await fetch(
      `${this.apiBaseUrl}/broadcasts/${encodeURIComponent(broadcastId)}/start`,
      { method: 'POST', headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined }
    );
    if (!res.ok) throw new Error(`Failed to start broadcast: ${res.status}`);
    return res.json();
  }

  async stopBroadcast(broadcastId: string, authToken?: string): Promise<{ status: BroadcastStatus }> {
    const res = await fetch(
      `${this.apiBaseUrl}/broadcasts/${encodeURIComponent(broadcastId)}/stop`,
      { method: 'POST', headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined }
    );
    if (!res.ok) throw new Error(`Failed to stop broadcast: ${res.status}`);
    return res.json();
  }

  async getPlaybackUrl(channelArn: string): Promise<string> {
    const ch = await this.getChannel(channelArn);
    if (!ch) throw new Error('IVS channel not found');
    return ch.playbackUrl;
  }

  async getStreamHealth(broadcastId: string): Promise<StreamHealth> {
    const res = await fetch(
      `${this.apiBaseUrl}/broadcasts/${encodeURIComponent(broadcastId)}/health`
    );
    if (!res.ok) throw new Error(`Failed to fetch stream health: ${res.status}`);
    return res.json();
  }
}

export interface TranscribeProvider {
  readonly providerName: 'mock' | 'aws';
  readonly isEnabled: boolean;
  startTranscription(
    broadcastId: string,
    language: string,
    onSegment: (segment: TranscriptSegment) => void,
    audioStream?: MediaStream,
    onError?: (message: string) => void
  ): Promise<void>;
  stopTranscription(): Promise<void>;
}

export class MockTranscribeProvider implements TranscribeProvider {
  public readonly providerName = 'mock' as const;
  public readonly isEnabled = true;
  private timer: ReturnType<typeof setInterval> | null = null;

  async startTranscription(
    broadcastId: string,
    language: string,
    onSegment: (segment: TranscriptSegment) => void,
    _audioStream?: MediaStream,
    _onError?: (message: string) => void
  ): Promise<void> {
    this.stopTranscription();
    const samplePhrases = [
      'Welcome everyone to the StreamX live broadcast.',
      'We are demonstrating multi-source scene switching in real time.',
      'Feel free to participate in the live poll on your screen.',
      'Notice how captions update with partial and final segments.',
    ];
    let idx = 0;
    this.timer = setInterval(() => {
      const text = samplePhrases[idx % samplePhrases.length];
      idx++;
      onSegment({
        id: `mock-tr-${Date.now()}`,
        broadcastId,
        timestamp: new Date().toISOString(),
        text,
        isFinal: true,
        language,
        isMock: true,
      });
    }, 5000);
  }

  async stopTranscription(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export class AWSTranscribeProvider implements TranscribeProvider {
  public readonly providerName = 'aws' as const;
  public readonly isEnabled = false;

  async startTranscription(): Promise<void> {
    throw new Error(
      'Amazon Transcribe is not configured for this deployment. Enable it during CDK synthesis and provide the authenticated Cognito identity-pool configuration.'
    );
  }

  async stopTranscription(): Promise<void> {
    return;
  }
}

export interface AnalyticsProvider {
  readonly providerName: 'mock' | 'aws';
  getMetrics(broadcastId: string): Promise<StreamMetric[]>;
}

export class MockAnalyticsProvider implements AnalyticsProvider {
  public readonly providerName = 'mock' as const;

  async getMetrics(broadcastId: string): Promise<StreamMetric[]> {
    const now = Date.now();
    return Array.from({ length: 8 }, (_, i) => ({
      broadcastId,
      timestamp: new Date(now - (7 - i) * 60_000).toISOString(),
      concurrentViewers: 12 + i * 4 + (i % 2 === 0 ? 3 : -1),
      peakViewers: 42,
      playbackErrors: i === 5 ? 1 : 0,
      origin: 'mock',
    }));
  }
}

export class AWSAnalyticsProvider implements AnalyticsProvider {
  public readonly providerName = 'aws' as const;
  private apiBaseUrl: string;

  constructor(apiBaseUrl: string) {
    this.apiBaseUrl = apiBaseUrl.replace(/\/$/, '');
  }

  async getMetrics(broadcastId: string): Promise<StreamMetric[]> {
    const res = await fetch(
      `${this.apiBaseUrl}/broadcasts/${encodeURIComponent(broadcastId)}/metrics`
    );
    if (!res.ok) throw new Error(`Failed to fetch metrics: ${res.status}`);
    return res.json();
  }
}
