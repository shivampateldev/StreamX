import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Send, Trash2 } from 'lucide-react';
import { CHAT_MAX_LENGTH, type ChatMessage } from '@streamx/shared';
import type { RealtimeClient } from '@/services/realtime';
import { deleteChatData, isAwsMode, listChatData } from '@/services/productData';
import { addChat } from '@/services/chatStore';

/** Messages kept on screen; older ones scroll away. */
const VISIBLE_MESSAGES = 100;
/** Matches the server's one-message-per-second limit, so the UI never trips it. */
const SEND_INTERVAL_MS = 1000;

interface ChatPanelProps {
  broadcastId: string;
  client: RealtimeClient | null;
  token?: string | null;
  /** The signed-in user's display name; undefined when signed out. */
  userName?: string;
  /** Marks this user's messages as the host's (local mode; the server decides in AWS mode). */
  isHost?: boolean;
  /** Host or admin: may remove messages. */
  canModerate?: boolean;
  onSignIn?: () => void;
  className?: string;
}

function mergeMessage(list: ChatMessage[], message: ChatMessage): ChatMessage[] {
  if (list.some((item) => item.messageId === message.messageId)) return list;
  return [...list, message].sort((a, b) => a.messageId.localeCompare(b.messageId)).slice(-VISIBLE_MESSAGES);
}

export function ChatPanel({ broadcastId, client, token, userName, isHost = false, canModerate = false, onSignIn, className = '' }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const lastSentRef = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const load = () => listChatData(broadcastId, token)
      // History replaces what is shown, keeping only live messages newer than the snapshot.
      .then((history) => {
        if (!active) return;
        const newest = history.at(-1)?.messageId ?? '';
        setMessages((current) => [...history, ...current.filter((item) => item.messageId > newest)].slice(-VISIBLE_MESSAGES));
      })
      .catch(() => { if (active) setError('Chat history could not be loaded.'); });
    setMessages([]);
    load();
    if (!client) return () => { active = false; };
    const offConnection = client.onConnectionChange((open) => { if (open) load(); });
    const unsubscribe = client.subscribe((msg) => {
      if (msg.type === 'CHAT_MESSAGE' && msg.payload.broadcastId === broadcastId) setMessages((current) => mergeMessage(current, msg.payload));
      else if (msg.type === 'CHAT_DELETED' && msg.payload.broadcastId === broadcastId) setMessages((current) => current.filter((item) => item.messageId !== msg.payload.messageId));
      else if (msg.type === 'CHAT_ERROR') setError(msg.payload.message);
    });
    return () => { active = false; offConnection(); unsubscribe(); };
  }, [broadcastId, client, token]);

  // Follow new messages unless the reader has scrolled up to read older ones.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 120) list.scrollTop = list.scrollHeight;
  }, [messages]);

  const send = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.replace(/\s+/g, ' ').trim();
    if (!text || !userName) return;
    if (text.length > CHAT_MAX_LENGTH) { setError(`Messages must be 1 to ${CHAT_MAX_LENGTH} characters.`); return; }
    if (Date.now() - lastSentRef.current < SEND_INTERVAL_MS) { setError('You are sending messages too quickly.'); return; }
    if (isAwsMode) {
      if (!client?.isOpen()) { setError('Chat is reconnecting. Try again in a moment.'); return; }
      client.send({ type: 'CHAT_SEND', payload: { broadcastId, text } });
    } else {
      try {
        const message = addChat({ broadcastId, userName, isHost, text });
        if (client) client.send({ type: 'CHAT_MESSAGE', payload: message });
        else setMessages((current) => mergeMessage(current, message));
      } catch (failure) { setError(failure instanceof Error ? failure.message : 'Message could not be sent.'); return; }
    }
    lastSentRef.current = Date.now();
    setDraft('');
    setError(null);
  };

  const remove = async (messageId: string) => {
    try {
      await deleteChatData(broadcastId, messageId, token);
      setMessages((current) => current.filter((item) => item.messageId !== messageId));
      if (!isAwsMode) client?.send({ type: 'CHAT_DELETED', payload: { broadcastId, messageId } });
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Message could not be removed.'); }
  };

  return (
    <section className={`rounded-xl border border-slate-800 bg-[#0e131d] p-4 flex flex-col ${className}`} aria-label="Live chat">
      <h2 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
        <MessageSquare className="h-4 w-4 text-blue-400" />
        Live Chat
      </h2>
      <div ref={listRef} className="flex-1 min-h-40 max-h-80 overflow-y-auto space-y-2 pr-1" role="log" aria-live="polite">
        {messages.length === 0 ? (
          <p className="text-center py-8 text-xs text-slate-500">No messages yet. Say hello!</p>
        ) : messages.map((message) => (
          <div key={message.messageId} className="group flex items-start gap-2 text-xs">
            <div className="min-w-0 flex-1">
              <span className={`font-semibold ${message.isHost ? 'text-rose-400' : 'text-blue-300'}`}>{message.userName}</span>
              {message.isHost && <span className="ml-1 rounded bg-rose-600/20 px-1 text-[10px] text-rose-300">HOST</span>}
              <span className="ml-1.5 text-slate-200 break-words">{message.text}</span>
            </div>
            {canModerate && (
              <button onClick={() => void remove(message.messageId)} className="shrink-0 p-0.5 text-slate-500 hover:text-rose-400" aria-label={`Remove message from ${message.userName}`} title="Remove message">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
      {error && <p className="mt-2 text-[11px] text-amber-400" role="alert">{error}</p>}
      {userName ? (
        <form onSubmit={send} className="mt-3 flex gap-2">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={CHAT_MAX_LENGTH}
            placeholder="Send a message…"
            aria-label="Chat message"
            className="flex-1 rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
          />
          <button type="submit" disabled={!draft.trim()} className="rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-3 py-2 text-white" aria-label="Send message">
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      ) : (
        <button onClick={onSignIn} className="mt-3 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800">
          Sign in to chat
        </button>
      )}
    </section>
  );
}
