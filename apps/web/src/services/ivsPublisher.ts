import type { AmazonIVSBroadcastClient } from 'amazon-ivs-web-broadcast';
import type { AudioLevelAnalyzer } from '@streamx/video-engine';

/** Owns one browser publishing session and keeps the SDK lifecycle explicit. */
export class IVSPublisher {
  private client: AmazonIVSBroadcastClient;
  private active = false;

  private constructor(client: AmazonIVSBroadcastClient) {
    this.client = client;
  }

  static async create(
    ingestEndpoint: string,
    program: MediaStream,
    audio: AudioLevelAnalyzer | null,
    onConnection: (state: string) => void,
    onError: (message: string) => void,
  ) {
    const sdk = await import('amazon-ivs-web-broadcast');
    const client = sdk.default.create({
      streamConfig: sdk.default.BASIC_FULL_HD_LANDSCAPE,
      ingestEndpoint,
    });
    client.on(sdk.BroadcastClientEvents.CONNECTION_STATE_CHANGE, ((...args: unknown[]) => onConnection(String(args[0] ?? ''))) as () => unknown);
    client.on(sdk.BroadcastClientEvents.ERROR, ((...args: unknown[]) => onError(String((args[0] as { message?: string } | undefined)?.message ?? 'Amazon IVS broadcast error.'))) as () => unknown);
    const publisher = new IVSPublisher(client);
    await client.addVideoInputDevice(program, 'streamx-program', { index: 0 });
    if (audio?.getOutputStream().getAudioTracks().length) {
      await client.addAudioInputDevice(audio.getOutputStream(), 'streamx-microphone');
    }
    return publisher;
  }

  async setAudioStream(stream: MediaStream | null) {
    this.client.removeAudioInputDevice('streamx-microphone');
    if (stream?.getAudioTracks().length) {
      await this.client.addAudioInputDevice(stream, 'streamx-microphone');
    }
  }

  async start(streamKey: string) {
    const error = await this.client.startBroadcast(streamKey);
    if (error) throw new Error(error.message || 'Amazon IVS could not start the broadcast.');
    this.active = true;
  }

  stop() {
    if (this.active) this.client.stopBroadcast();
    this.active = false;
  }

  destroy() {
    this.stop();
    this.client.delete();
  }
}
