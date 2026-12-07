import type { BroadcastStatus, ChatMessage, Poll, StreamHealth, StreamMetric, TranscriptLine } from '@streamx/shared';
import { listChat as listLocalChat, removeChat as removeLocalChat } from './chatStore';
import { VIDEO_PROVIDER_MODE } from './providers';
import { deleteBroadcast as deleteLocalBroadcast, createBroadcast as createLocalBroadcast, getBroadcast as getLocalBroadcast, listBroadcasts as listLocalBroadcasts, listPolls as listLocalPolls, savePoll as saveLocalPoll, submitVoteLocal, updateBroadcastStatus as updateLocalStatus } from './broadcastStore';
import { closePollRemote, deleteBroadcastRemote, deleteChatRemote, listChatRemote, transcriptRemote, createBroadcastRemote, createPollRemote, getBroadcastRemote, healthRemote, listBroadcastsRemote, listPollsRemote, metricsRemote, setBroadcastStatusRemote, voteRemote } from './apiClient';
import { analyticsProvider as provider } from './providers';
import { ivsProvider } from './providers';

export const isAwsMode = VIDEO_PROVIDER_MODE === 'aws';

export const listBroadcastsData = (token?: string | null) => isAwsMode ? listBroadcastsRemote(token) : Promise.resolve(listLocalBroadcasts());
export const getBroadcastData = (broadcastId: string, token?: string | null) => isAwsMode ? getBroadcastRemote(broadcastId, token) : Promise.resolve(getLocalBroadcast(broadcastId));
export const createBroadcastData = (params: { hostId: string; hostName: string; title: string; description: string; thumbnailUrl?: string }, token?: string | null) => isAwsMode ? createBroadcastRemote(params, token) : createLocalBroadcast(params);
export const deleteBroadcastData = (broadcastId: string, token?: string | null): Promise<void> => isAwsMode ? deleteBroadcastRemote(broadcastId, token).then(() => undefined) : Promise.resolve(deleteLocalBroadcast(broadcastId));
export const updateBroadcastStatusData = (broadcastId: string, status: BroadcastStatus, userId?: string, token?: string | null) => isAwsMode ? setBroadcastStatusRemote(broadcastId, status, token).then(async () => getBroadcastRemote(broadcastId, token)) : Promise.resolve(updateLocalStatus(broadcastId, status, userId));
export const listPollsData = (broadcastId: string) => isAwsMode ? listPollsRemote(broadcastId) : Promise.resolve(listLocalPolls(broadcastId));
export const createPollData = (poll: Poll, token?: string | null) => isAwsMode ? createPollRemote({ broadcastId: poll.broadcastId, question: poll.question, options: poll.options.map((option) => option.text) }, token) : Promise.resolve(poll);
export const closePollData = (poll: Poll, token?: string | null) => isAwsMode ? closePollRemote(poll.pollId, token) : Promise.resolve({ ...poll, status: 'CLOSED' as const, closedAt: new Date().toISOString() });
export const voteData = (pollId: string, userId: string, optionId: string, token?: string | null) => isAwsMode ? voteRemote(pollId, optionId, token).then((poll) => ({ poll, duplicate: false })) : Promise.resolve(submitVoteLocal(pollId, userId, optionId));
export const savePollData = (poll: Poll) => { if (!isAwsMode) saveLocalPoll(poll); };
export const getMetricsData = (broadcastId: string, token?: string | null): Promise<StreamMetric[]> => isAwsMode ? metricsRemote(broadcastId, token) : provider.getMetrics(broadcastId);
export const getHealthData = (broadcastId: string): Promise<StreamHealth> => isAwsMode ? healthRemote(broadcastId) : ivsProvider.getStreamHealth(broadcastId);
export const listChatData = (broadcastId: string, token?: string | null): Promise<ChatMessage[]> => isAwsMode ? listChatRemote(broadcastId, token) : Promise.resolve(listLocalChat(broadcastId));
export const deleteChatData = (broadcastId: string, messageId: string, token?: string | null): Promise<void> => isAwsMode ? deleteChatRemote(broadcastId, messageId, token).then(() => undefined) : Promise.resolve(removeLocalChat(broadcastId, messageId));
/** Saved captions. Local mode keeps no transcript, so it is always empty there. */
export const getTranscriptData = (broadcastId: string, token?: string | null): Promise<TranscriptLine[]> => isAwsMode ? transcriptRemote(broadcastId, token) : Promise.resolve([]);
