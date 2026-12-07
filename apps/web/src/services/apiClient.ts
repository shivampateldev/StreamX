import type { Broadcast, BroadcastStatus, ChatMessage, Poll, StreamHealth, StreamMetric, TranscriptLine } from '@streamx/shared';
import { freshAccessToken } from './authTokens';
import { cognitoEnabled, invalidateCognitoSession } from './authTokens';
import { API_BASE_URL } from './providers';

const apiBase = API_BASE_URL.replace(/\/$/, '');

/**
 * `required`: the route needs a signed-in user; a missing session ends the sign-in.
 * `optional`: a public route; the token is attached when one exists, and signed-out
 * viewers still get a response.
 */
export type ApiAuth = 'required' | 'optional';

async function accessTokenFor(auth: ApiAuth, token?: string | null): Promise<string | null> {
  if (auth === 'optional') {
    const current = await freshAccessToken().catch(() => null);
    return current ?? (cognitoEnabled ? null : token ?? null);
  }
  const accessToken = cognitoEnabled ? await freshAccessToken() : (token ?? await freshAccessToken());
  if (cognitoEnabled && !accessToken) {
    invalidateCognitoSession();
    throw new Error('Your sign-in expired. Please sign in again.');
  }
  return accessToken;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}, token?: string | null, auth: ApiAuth = 'required'): Promise<T> {
  const accessToken = await accessTokenFor(auth, token);
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({})) as { message?: string };
  if (response.status === 401 && cognitoEnabled && auth === 'required') invalidateCognitoSession();
  if (!response.ok) throw new Error(data.message ?? `Request failed (${response.status}).`);
  return data as T;
}

export const listBroadcastsRemote = (token?: string | null) => apiRequest<Broadcast[]>('/broadcasts', {}, token);
export const getBroadcastRemote = (broadcastId: string, token?: string | null) => apiRequest<Broadcast>(`/broadcasts/${encodeURIComponent(broadcastId)}`, {}, token, 'optional');
export const createBroadcastRemote = (input: { title: string; description: string; thumbnailUrl?: string }, token?: string | null) => apiRequest<Broadcast>('/broadcasts', { method: 'POST', body: JSON.stringify(input) }, token);
export async function uploadMediaRemote(file: File, token?: string | null): Promise<string> {
  const signed = await apiRequest<{ uploadUrl: string; mediaUrl: string }>('/media/upload-url', { method: 'POST', body: JSON.stringify({ contentType: file.type, size: file.size }) }, token);
  const uploaded = await fetch(signed.uploadUrl, { method: 'PUT', headers: { 'content-type': file.type }, body: file });
  if (!uploaded.ok) throw new Error(`Media upload failed (${uploaded.status}).`);
  return signed.mediaUrl;
}
export const deleteBroadcastRemote = (broadcastId: string, token?: string | null) => apiRequest<{ broadcastId: string; deleted: boolean }>(`/broadcasts/${encodeURIComponent(broadcastId)}`, { method: 'DELETE' }, token);
export const adminListBroadcastsRemote = (token?: string | null) => apiRequest<Broadcast[]>('/admin/broadcasts', {}, token);
export const adminEndBroadcastRemote = (broadcastId: string, token?: string | null) => apiRequest<{ broadcastId: string; status: BroadcastStatus }>(`/admin/broadcasts/${encodeURIComponent(broadcastId)}/end`, { method: 'POST' }, token);
export const setBroadcastStatusRemote = (broadcastId: string, status: BroadcastStatus, token?: string | null) => apiRequest<{ broadcastId: string; status: BroadcastStatus }>(`/broadcasts/${encodeURIComponent(broadcastId)}/${status === 'LIVE' ? 'start' : 'stop'}`, { method: 'POST' }, token);
export const getStreamKeyRemote = (broadcastId: string, token?: string | null) => apiRequest<{ streamKey: string; ingestEndpoint: string }>('/ivs/stream-key', { method: 'POST', body: JSON.stringify({ broadcastId }) }, token);
export const listPollsRemote = (broadcastId: string) => apiRequest<Poll[]>(`/broadcasts/${encodeURIComponent(broadcastId)}/polls`, {}, null, 'optional');
export const createPollRemote = (input: { broadcastId: string; question: string; options: string[] }, token?: string | null) => apiRequest<Poll>('/polls', { method: 'POST', body: JSON.stringify(input) }, token);
export const closePollRemote = (pollId: string, token?: string | null) => apiRequest<Poll>(`/polls/${encodeURIComponent(pollId)}/close`, { method: 'POST' }, token);
export const voteRemote = (pollId: string, optionId: string, token?: string | null) => apiRequest<Poll>(`/polls/${encodeURIComponent(pollId)}/vote`, { method: 'POST', body: JSON.stringify({ optionId }) }, token);
export const metricsRemote = (broadcastId: string, token?: string | null) => apiRequest<StreamMetric[]>(`/broadcasts/${encodeURIComponent(broadcastId)}/metrics`, {}, token);
export const healthRemote = (broadcastId: string) => apiRequest<StreamHealth>(`/broadcasts/${encodeURIComponent(broadcastId)}/health`, {}, null, 'optional');
export const listChatRemote = (broadcastId: string, token?: string | null) => apiRequest<ChatMessage[]>(`/broadcasts/${encodeURIComponent(broadcastId)}/chat`, {}, token, 'optional');
export const deleteChatRemote = (broadcastId: string, messageId: string, token?: string | null) => apiRequest<{ deleted: boolean }>(`/broadcasts/${encodeURIComponent(broadcastId)}/chat/delete`, { method: 'POST', body: JSON.stringify({ messageId }) }, token);
export const transcriptRemote = (broadcastId: string, token?: string | null) => apiRequest<TranscriptLine[]>(`/broadcasts/${encodeURIComponent(broadcastId)}/transcript`, {}, token);
