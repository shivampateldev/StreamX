import { CHAT_MAX_LENGTH, type ChatMessage } from '@streamx/shared';

/** Local-mode chat history (browser storage), mirroring the 50-message history the API returns. */
const CHAT_KEY = 'streamx_chat';
export const LOCAL_CHAT_LIMIT = 50;

function readAll(): Record<string, ChatMessage[]> {
  try { return JSON.parse(localStorage.getItem(CHAT_KEY) ?? '{}') as Record<string, ChatMessage[]>; }
  catch { return {}; }
}

function writeAll(value: Record<string, ChatMessage[]>) {
  localStorage.setItem(CHAT_KEY, JSON.stringify(value));
}

export function listChat(broadcastId: string): ChatMessage[] {
  return readAll()[broadcastId] ?? [];
}

export function addChat(params: { broadcastId: string; userName: string; isHost: boolean; text: string }): ChatMessage {
  const text = params.text.replace(/\s+/g, ' ').trim();
  if (!text || text.length > CHAT_MAX_LENGTH) throw new Error(`Messages must be 1 to ${CHAT_MAX_LENGTH} characters.`);
  const sentAt = new Date().toISOString();
  const message: ChatMessage = { messageId: `${sentAt}#${crypto.randomUUID().slice(0, 8)}`, broadcastId: params.broadcastId, userName: params.userName, isHost: params.isHost, text, sentAt };
  const all = readAll();
  all[params.broadcastId] = [...(all[params.broadcastId] ?? []), message].slice(-LOCAL_CHAT_LIMIT);
  writeAll(all);
  return message;
}

export function removeChat(broadcastId: string, messageId: string) {
  const all = readAll();
  all[broadcastId] = (all[broadcastId] ?? []).filter((message) => message.messageId !== messageId);
  writeAll(all);
}

export function clearChat(broadcastId: string) {
  const all = readAll();
  delete all[broadcastId];
  writeAll(all);
}
