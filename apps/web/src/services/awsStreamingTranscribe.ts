import { StartStreamTranscriptionCommand, TranscribeStreamingClient } from '@aws-sdk/client-transcribe-streaming';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import type { TranscriptSegment } from '@streamx/shared';
import type { TranscribeProvider } from '@streamx/aws-clients';
import { cognitoConfig } from './authTokens';
import { runtimeConfig } from './runtimeConfig';

type AudioFrame = { AudioEvent: { AudioChunk: Uint8Array } };

class AudioFrameQueue implements AsyncIterable<AudioFrame> {
  private chunks: AudioFrame[] = [];
  private waiter: ((result: IteratorResult<AudioFrame>) => void) | null = null;
  private closed = false;

  push(chunk: Uint8Array) {
    if (this.closed) return;
    const frame = { AudioEvent: { AudioChunk: chunk } };
    if (this.waiter) { const resolve = this.waiter; this.waiter = null; resolve({ value: frame, done: false }); return; }
    if (this.chunks.length >= 40) this.chunks.shift();
    this.chunks.push(frame);
  }

  close() {
    this.closed = true;
    this.waiter?.({ value: undefined, done: true });
    this.waiter = null;
  }

  [Symbol.asyncIterator](): AsyncIterator<AudioFrame> {
    return {
      next: () => {
        const chunk = this.chunks.shift();
        if (chunk) return Promise.resolve({ value: chunk, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => { this.waiter = resolve; });
      },
    };
  }
}

/** Streams the broadcaster's processed microphone audio directly to Transcribe using temporary Cognito credentials. */
export class AWSStreamingTranscribeProvider implements TranscribeProvider {
  readonly providerName = 'aws' as const;
  readonly isEnabled = Boolean(runtimeConfig.transcribeEnabled && runtimeConfig.identityPoolId && cognitoConfig.clientId && cognitoConfig.domain && runtimeConfig.awsRegion);
  private audioContext: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private queue: AudioFrameQueue | null = null;
  private streamTask: Promise<void> | null = null;

  async startTranscription(broadcastId: string, language: string, onSegment: (segment: TranscriptSegment) => void, audioStream?: MediaStream, onError?: (message: string) => void) {
    if (!this.isEnabled) throw new Error('Live Amazon Transcribe is disabled for this deployment.');
    if (!audioStream?.getAudioTracks().some((track) => track.readyState === 'live')) throw new Error('Connect a live microphone before enabling captions.');
    if (language !== 'en-US') throw new Error('This StreamX release currently supports English (US) live captions.');
    await this.stopTranscription();

    const idToken = sessionStorage.getItem('streamx_cognito_id');
    if (!idToken || !cognitoConfig.region || !runtimeConfig.identityPoolId || !runtimeConfig.awsRegion) throw new Error('Sign in again to enable live captions.');
    if (!runtimeConfig.userPoolId) throw new Error('The Cognito user pool is not configured for live captions.');
    const identityProvider = `cognito-idp.${cognitoConfig.region}.amazonaws.com/${runtimeConfig.userPoolId}`;
    const credentials = fromCognitoIdentityPool({
      identityPoolId: runtimeConfig.identityPoolId,
      clientConfig: { region: runtimeConfig.awsRegion },
      logins: { [identityProvider]: idToken },
    });
    const client = new TranscribeStreamingClient({ region: runtimeConfig.awsRegion, credentials });
    const queue = new AudioFrameQueue();
    this.queue = queue;
    const context = new AudioContext({ sampleRate: 16_000 });
    this.audioContext = context;
    const source = context.createMediaStreamSource(audioStream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const silence = context.createGain();
    silence.gain.value = 0;
    source.connect(processor);
    processor.connect(silence);
    silence.connect(context.destination);
    this.processor = processor;
    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      const step = context.sampleRate / 16_000;
      const output = new Uint8Array(Math.floor(input.length / step) * 2);
      const view = new DataView(output.buffer);
      for (let i = 0; i < output.length / 2; i++) {
        const sample = Math.max(-1, Math.min(1, input[Math.floor(i * step)] ?? 0));
        view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      }
      queue.push(output);
    };

    const command = new StartStreamTranscriptionCommand({
      LanguageCode: 'en-US',
      MediaEncoding: 'pcm',
      MediaSampleRateHertz: 16_000,
      AudioStream: queue,
    });
    this.streamTask = client.send(command).then(async (response) => {
      for await (const event of response.TranscriptResultStream ?? []) {
        const results = event.TranscriptEvent?.Transcript?.Results ?? [];
        for (const result of results) {
          const text = result.Alternatives?.[0]?.Transcript?.trim();
          if (!text) continue;
          onSegment({ id: result.ResultId ?? `${Date.now()}`, broadcastId, timestamp: new Date().toISOString(), text, isFinal: !result.IsPartial, language, isMock: false });
        }
      }
    }).catch((error: unknown) => {
      console.warn('Amazon Transcribe streaming stopped', error);
      if (this.queue) onError?.(error instanceof Error ? error.message : 'Amazon Transcribe streaming stopped.');
    }).finally(() => { client.destroy(); });
  }

  async stopTranscription() {
    this.queue?.close();
    this.queue = null;
    if (this.processor) { this.processor.onaudioprocess = null; this.processor.disconnect(); this.processor = null; }
    if (this.audioContext) { await this.audioContext.close().catch(() => {}); this.audioContext = null; }
    await this.streamTask?.catch(() => {});
    this.streamTask = null;
  }
}
