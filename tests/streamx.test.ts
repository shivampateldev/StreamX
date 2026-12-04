import { describe, it, expect } from 'vitest';
import {
  validateCreateBroadcast,
  validateCreatePoll,
  validateEnvConfig,
} from './packages/validation/src/index';
import {
  MockIVSProvider,
  AWSTranscribeProvider,
} from './packages/aws-clients/src/index';
import { InMemoryPollRepository } from './backend/src/repositories/pollRepository';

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

describe('InMemoryPollRepository (Duplicate Vote Prevention & Closure)', () => {
  it('prevents duplicate voting and rejects votes after closure', () => {
    const repo = new InMemoryPollRepository();
    repo.createPoll({
      pollId: 'p1',
      broadcastId: 'bc_1',
      question: 'Ready?',
      options: [
        { id: 'o1', text: 'Yes', votes: 0 },
        { id: 'o2', text: 'No', votes: 0 },
      ],
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      totalVotes: 0,
    });

    const first = repo.castVote('p1', 'user_1', 'o1');
    expect(first.success).toBe(true);
    expect(first.duplicate).toBe(false);

    const invalid = repo.castVote('p1', 'user_invalid', 'unknown-option');
    expect(invalid.success).toBe(false);
    expect(invalid.duplicate).toBe(false);
    expect(repo.castVote('p1', 'user_invalid', 'o1').success).toBe(true);

    const second = repo.castVote('p1', 'user_1', 'o2');
    expect(second.success).toBe(false);
    expect(second.duplicate).toBe(true);

    repo.closePoll('p1');
    const afterClose = repo.castVote('p1', 'user_2', 'o1');
    expect(afterClose.success).toBe(false);
  });
});

describe('AWSTranscribeProvider Budget Guardrail', () => {
  it('blocks activation when disabled by default', async () => {
    const transcribe = new AWSTranscribeProvider();
    expect(transcribe.isEnabled).toBe(false);
    await expect(transcribe.startTranscription()).rejects.toThrow('not configured for this deployment');
  });
});

import { WebRtcRoomRegistry } from '../backend/src/services/webrtcSignaling';

describe('WebRtcRoomRegistry (P2P Signaling, Limits & Cleanup)', () => {
  it('enforces broadcaster ownership and viewer permissions', () => {
    const registry = new WebRtcRoomRegistry(4, 60_000);
    const denied = registry.joinRoom(
      'bc_1',
      { connectionId: 'c1', userId: 'intruder', role: 'broadcaster' },
      'host_1'
    );
    expect(denied.allowed).toBe(false);

    const host = registry.joinRoom(
      'bc_1',
      { connectionId: 'c1', userId: 'host_1', role: 'broadcaster' },
      'host_1'
    );
    expect(host.allowed).toBe(true);
  });

  it('enforces strict P2P participant limit and cleans up stale participants', () => {
    const registry = new WebRtcRoomRegistry(2, 1000);
    const now = 10_000;
    expect(
      registry.joinRoom('bc_1', { connectionId: 'c1', userId: 'host_1', role: 'broadcaster' }, 'host_1', now).allowed
    ).toBe(true);
    expect(
      registry.joinRoom('bc_1', { connectionId: 'c2', userId: 'v1', role: 'viewer' }, 'host_1', now).allowed
    ).toBe(true);

    const full = registry.joinRoom('bc_1', { connectionId: 'c3', userId: 'v2', role: 'viewer' }, 'host_1', now);
    expect(full.allowed).toBe(false);
    expect(full.reason).toContain('P2P room limit reached');

    // Advance past staleTimeoutMs (1000ms)
    const afterCleanup = registry.joinRoom(
      'bc_1',
      { connectionId: 'c3', userId: 'v2', role: 'viewer' },
      'host_1',
      now + 2000
    );
    expect(afterCleanup.allowed).toBe(true);
  });
});
