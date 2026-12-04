import type { Broadcast, BroadcastStatus, Poll, StreamHealth, StreamMetric } from '@streamx/shared';
import { freshAccessToken } from './authTokens';
import { cognitoEnabled, invalidateCognitoSession } from './authTokens';
import { API_BASE_URL } from './providers';

const apiBase = API_BASE_URL.replace(/\/$/, '');

export async function apiRequest<T>(path: string, options: RequestInit = {}, token?: string | null): Promise<T> {
  const accessToken = cognitoEnabled ? await freshAccessToken() : (token ?? await freshAccessToken());
  if (cognitoEnabled && !accessToken) {
    invalidateCognitoSession();
    throw new Error('Your sign-in expired. Please sign in again.');
  }
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...options.headers,
    },
  });
  const data = await response.json().catch(() => ({})) as { message?: string };
  if (response.status === 401 && cognitoEnabled) invalidateCognitoSession();
  if (!response.ok) throw new Error(data.message ?? `Request failed (${response.status}).`);
  return data as T;
}

export const listBroadcastsRemote = (token?: string | null) => apiRequest<Broadcast[]>('/broadcasts', {}, token);
export const getBroadcastRemote = (broadcastId: string, token?: string | null) => apiRequest<Broadcast>(`/broadcasts/${encodeURIComponent(broadcastId)}`, {}, token);
export const createBroadcastRemote = (input: { title: string; description: string; thumbnailUrl?: string }, token?: string | null) => apiRequest<Broadcast>('/broadcasts', { method: 'POST', body: JSON.stringify(input) }, token);
export async function uploadMediaRemote(file: File, token?: string | null): Promise<string> {
  const signed = await apiRequest<{ uploadUrl: string; mediaUrl: string }>('/media/upload-url', { method: 'POST', body: JSON.stringify({ contentType: file.type }) }, token);
  const uploaded = await fetch(signed.uploadUrl, { method: 'PUT', headers: { 'content-type': file.type }, body: file });
  if (!uploaded.ok) throw new Error(`Media upload failed (${uploaded.status}).`);
  return signed.mediaUrl;
}
export const setBroadcastStatusRemote = (broadcastId: string, status: BroadcastStatus, token?: string | null) => apiRequest<{ broadcastId: string; status: BroadcastStatus }>(`/broadcasts/${encodeURIComponent(broadcastId)}/${status === 'LIVE' ? 'start' : 'stop'}`, { method: 'POST' }, token);
export const getStreamKeyRemote = (broadcastId: string, token?: string | null) => apiRequest<{ streamKey: string }>('/ivs/stream-key', { method: 'POST', body: JSON.stringify({ broadcastId }) }, token);
export const listPollsRemote = (broadcastId: string) => apiRequest<Poll[]>(`/broadcasts/${encodeURIComponent(broadcastId)}/polls`);
export const createPollRemote = (input: { broadcastId: string; question: string; options: string[] }, token?: string | null) => apiRequest<Poll>('/polls', { method: 'POST', body: JSON.stringify(input) }, token);
export const closePollRemote = (pollId: string, token?: string | null) => apiRequest<Poll>(`/polls/${encodeURIComponent(pollId)}/close`, { method: 'POST' }, token);
export const voteRemote = (pollId: string, optionId: string, token?: string | null) => apiRequest<Poll>(`/polls/${encodeURIComponent(pollId)}/vote`, { method: 'POST', body: JSON.stringify({ optionId }) }, token);
export const metricsRemote = (broadcastId: string, token?: string | null) => apiRequest<StreamMetric[]>(`/broadcasts/${encodeURIComponent(broadcastId)}/metrics`, {}, token);
export const healthRemote = (broadcastId: string) => apiRequest<StreamHealth>(`/broadcasts/${encodeURIComponent(broadcastId)}/health`);
