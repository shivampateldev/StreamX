import { describe, it, expect } from 'vitest';
import {
  validateCreateBroadcast,
  validateCreatePoll,
  validateEnvConfig,
  isAllowedThumbnail,
} from './packages/validation/src/index';
import {
  MockIVSProvider,
  AWSTranscribeProvider,
} from './packages/aws-clients/src/index';

describe('StreamX Validation', () => {
  it('validates broadcast creation payload', () => {
    const ok = validateCreateBroadcast({
      title: 'Live Keynote',
      description: 'Testing StreamX',
    });
    expect(ok.valid).toBe(true);

    const bad = validateCreateBroadcast({ title: 'Hi', description: '' });
    expect(bad.valid).toBe(false);
  });

  it('validates poll creation with 2-6 unique options', () => {
    const ok = validateCreatePoll({
      broadcastId: 'bc_1',
      question: 'Favorite feature?',
      options: ['Polls', 'Scenes'],
    });
    expect(ok.valid).toBe(true);

    const dup = validateCreatePoll({
      broadcastId: 'bc_1',
      question: 'Favorite feature?',
      options: ['Polls', 'polls'],
    });
    expect(dup.valid).toBe(false);
  });

  it('rejects invalid environment configuration', () => {
    const res = validateEnvConfig({
      APP_MODE: 'invalid',
      VIDEO_PROVIDER: 'mock',
    });
    expect(res.valid).toBe(false);
  });
});

describe('MockIVSProvider', () => {
  it('creates channel, enforces auth on stream key, and tracks lifecycle', async () => {
    const ivs = new MockIVSProvider();
    const ch = await ivs.createChannel('test-channel');
    expect(ch.isMock).toBe(true);
    expect(ch.latencyMode).toBe('LOW');

    await expect(ivs.getStreamKey(ch.channelArn, '')).rejects.toThrow('Unauthorized');
    const key = await ivs.getStreamKey(ch.channelArn, 'valid-token');
    expect(key).toContain('sk_mock_');

    const started = await ivs.startBroadcast('bc_1');
    expect(started.status).toBe('LIVE');
    const health = await ivs.getStreamHealth('bc_1');
    expect(health.connectionState).toBe('CONNECTED');
  });
});

describe('AWSTranscribeProvider Budget Guardrail', () => {
  it('blocks activation when disabled by default', async () => {
    const transcribe = new AWSTranscribeProvider();
    expect(transcribe.isEnabled).toBe(false);
    await expect(transcribe.startTranscription()).rejects.toThrow('not configured for this deployment');
  });
});

describe('thumbnail validation', () => {
  it('allows HTTPS URLs and local image data, and nothing else', () => {
    expect(isAllowedThumbnail('https://cdn.example/media/u/a.png')).toBe(true);
    expect(isAllowedThumbnail('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isAllowedThumbnail('http://cdn.example/a.png')).toBe(false);
    expect(isAllowedThumbnail('javascript:alert(1)')).toBe(false);
    expect(isAllowedThumbnail('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isAllowedThumbnail('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(validateCreateBroadcast({ title: 'Show', description: '', thumbnailUrl: '' }).data?.thumbnailUrl).toBeUndefined();
  });
});
