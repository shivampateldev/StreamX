import type { Broadcast, BroadcastStatus, Poll } from '@streamx/shared';
import { ivsProvider } from './providers';
import { clearChat } from './chatStore';

const BROADCASTS_KEY = 'streamx_broadcasts';
const POLLS_KEY = 'streamx_polls';
const VOTES_KEY = 'streamx_votes';

const SEED_BROADCASTS: Broadcast[] = [
  {
    broadcastId: 'demo-live-01',
    hostId: 'usr_ZGVtb0Bz',
    hostName: 'Alex Rivera',
    title: 'StreamX Keynote: Low-Latency Cloud Broadcasting',
    description:
      'Live walkthrough of multi-source browser composition, Amazon IVS low-latency distribution, and real-time audience polling.',
    status: 'READY',
    channelArn: 'arn:aws:ivs:us-east-1:000000000000:channel/mock-demo01',
    playbackUrl: 'mock://localhost/ivs/demo-live-01/master.m3u8',
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
  },
];

export function listBroadcasts(): Broadcast[] {
  try {
    const raw = localStorage.getItem(BROADCASTS_KEY);
    if (!raw) {
      localStorage.setItem(BROADCASTS_KEY, JSON.stringify(SEED_BROADCASTS));
      return SEED_BROADCASTS;
    }
    return JSON.parse(raw) as Broadcast[];
  } catch {
    return SEED_BROADCASTS;
  }
}

export function getBroadcast(broadcastId: string): Broadcast | undefined {
  return listBroadcasts().find((b) => b.broadcastId === broadcastId);
}

export async function createBroadcast(params: {
  hostId: string;
  hostName: string;
  title: string;
  description: string;
  thumbnailUrl?: string;
}): Promise<Broadcast> {
  const channel = await ivsProvider.createChannel(
    params.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)
  );
  const broadcast: Broadcast = {
    broadcastId: `bc_${Date.now().toString(36)}`,
    hostId: params.hostId,
    hostName: params.hostName,
    title: params.title,
    description: params.description,
    thumbnailUrl: params.thumbnailUrl,
    status: 'READY',
    channelArn: channel.channelArn,
    playbackUrl: channel.playbackUrl,
    ingestEndpoint: channel.ingestEndpoint,
    createdAt: new Date().toISOString(),
  };
  const all = listBroadcasts();
  localStorage.setItem(BROADCASTS_KEY, JSON.stringify([broadcast, ...all]));
  return broadcast;
}

export function deleteBroadcast(broadcastId: string): void {
  localStorage.setItem(BROADCASTS_KEY, JSON.stringify(listBroadcasts().filter((b) => b.broadcastId !== broadcastId)));
  try {
    const polls = JSON.parse(localStorage.getItem(POLLS_KEY) ?? '[]') as Poll[];
    localStorage.setItem(POLLS_KEY, JSON.stringify(polls.filter((p) => p.broadcastId !== broadcastId)));
  } catch { /* leave unreadable poll data alone */ }
  clearChat(broadcastId);
}

export function updateBroadcastStatus(
  broadcastId: string,
  status: BroadcastStatus,
  actorUserId?: string
): Broadcast {
  const all = listBroadcasts();
  const idx = all.findIndex((b) => b.broadcastId === broadcastId);
  if (idx === -1) throw new Error('Broadcast not found');
  const existing = all[idx];
  if (actorUserId && existing.hostId !== actorUserId && existing.broadcastId !== 'demo-live-01') {
    throw new Error('Forbidden: only the broadcast owner can control this stream');
  }
  const updated: Broadcast = {
    ...existing,
    status,
    startedAt: status === 'LIVE' && !existing.startedAt ? new Date().toISOString() : existing.startedAt,
    endedAt: status === 'ENDED' ? new Date().toISOString() : existing.endedAt,
  };
  all[idx] = updated;
  localStorage.setItem(BROADCASTS_KEY, JSON.stringify(all));
  return updated;
}

export function listPolls(broadcastId: string): Poll[] {
  try {
    const raw = localStorage.getItem(POLLS_KEY);
    const all = raw ? (JSON.parse(raw) as Poll[]) : [];
    return all.filter((p) => p.broadcastId === broadcastId);
  } catch {
    return [];
  }
}

export function savePoll(poll: Poll): void {
  const raw = localStorage.getItem(POLLS_KEY);
  const all = raw ? (JSON.parse(raw) as Poll[]) : [];
  const idx = all.findIndex((p) => p.pollId === poll.pollId);
  if (idx >= 0) all[idx] = poll;
  else all.unshift(poll);
  localStorage.setItem(POLLS_KEY, JSON.stringify(all));
}

export function submitVoteLocal(
  pollId: string,
  userId: string,
  optionId: string
): { poll: Poll; duplicate: boolean } {
  const votesRaw = localStorage.getItem(VOTES_KEY);
  const votes: Record<string, string> = votesRaw ? JSON.parse(votesRaw) : {};
  const voteKey = `${pollId}#${userId}`;

  const pollsRaw = localStorage.getItem(POLLS_KEY);
  const allPolls: Poll[] = pollsRaw ? JSON.parse(pollsRaw) : [];
  const idx = allPolls.findIndex((p) => p.pollId === pollId);
  if (idx === -1) throw new Error('Poll not found');

  if (votes[voteKey]) {
    return { poll: allPolls[idx], duplicate: true };
  }

  votes[voteKey] = optionId;
  localStorage.setItem(VOTES_KEY, JSON.stringify(votes));

  const target = allPolls[idx];
  const updated: Poll = {
    ...target,
    totalVotes: target.totalVotes + 1,
    options: target.options.map((o) =>
      o.id === optionId ? { ...o, votes: o.votes + 1 } : o
    ),
  };
  allPolls[idx] = updated;
  localStorage.setItem(POLLS_KEY, JSON.stringify(allPolls));
  return { poll: updated, duplicate: false };
}
