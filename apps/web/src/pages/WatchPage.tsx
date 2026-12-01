import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Users,
  Maximize2,
  Subtitles,
  Radio,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type { Poll, TranscriptSegment } from '@streamx/shared';
import { AppLayout } from '@/layouts/AppLayout';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import {
  getBroadcast,
  listPolls,
  savePoll,
  submitVoteLocal,
} from '@/services/broadcastStore';
import { RealtimeClient } from '@/services/realtime';

export function WatchPage() {
  const { broadcastId = 'demo-live-01' } = useParams();
  const { user } = useAuth();
  const { pushToast } = useToast();

  const [broadcast, setBroadcast] = useState(() => getBroadcast(broadcastId));
  const [viewerCount, setViewerCount] = useState(24);
  const [polls, setPolls] = useState<Poll[]>(() => listPolls(broadcastId));
  const [votedPolls, setVotedPolls] = useState<Record<string, string>>({});
  const [showCaptions, setShowCaptions] = useState(true);
  const [captions, setCaptions] = useState<TranscriptSegment[]>([]);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const rtRef = useRef<RealtimeClient | null>(null);

  const viewerId = user?.userId ?? 'anon_viewer_local';

  useEffect(() => {
    const rt = new RealtimeClient(broadcastId, import.meta.env.VITE_WS_URL);
    rt.connect();
    const unsub = rt.subscribe((msg) => {
      if (msg.type === 'POLL_CREATED' || msg.type === 'POLL_UPDATED' || msg.type === 'POLL_CLOSED') {
        savePoll(msg.payload);
        setPolls((prev) => {
          const idx = prev.findIndex((p) => p.pollId === msg.payload.pollId);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = msg.payload;
            return copy;
          }
          return [msg.payload, ...prev];
        });
      } else if (msg.type === 'TRANSCRIPT') {
        setCaptions((prev) => [...prev.slice(-3), msg.payload]);
      } else if (msg.type === 'BROADCAST_STATUS') {
        setBroadcast((b) => (b ? { ...b, status: msg.payload.status } : b));
      } else if (msg.type === 'VIEWER_COUNT') {
        setViewerCount(msg.payload.count);
      }
    });
    rtRef.current = rt;
    return () => {
      unsub();
      rt.disconnect();
    };
  }, [broadcastId]);

  const handleVote = (pollId: string, optionId: string) => {
    const { poll, duplicate } = submitVoteLocal(pollId, viewerId, optionId);
    if (duplicate) {
      pushToast('You have already voted in this poll', 'error');
      return;
    }
    setVotedPolls((prev) => ({ ...prev, [pollId]: optionId }));
    setPolls((prev) => prev.map((p) => (p.pollId === pollId ? poll : p)));
    rtRef.current?.send({ type: 'POLL_UPDATED', payload: poll });
    pushToast('Vote recorded', 'success');
  };

  const toggleFullscreen = () => {
    if (!playerContainerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      playerContainerRef.current.requestFullscreen().catch(() => {});
    }
  };

  const isLive = broadcast?.status === 'LIVE';

  return (
    <AppLayout>
      <div className="max-w-7xl mx-auto px-4 lg:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Video Player Area */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          <div
            ref={playerContainerRef}
            className="relative aspect-video rounded-xl border border-slate-800 bg-[#05070b] overflow-hidden flex items-center justify-center"
          >
            {playbackError ? (
              <div className="text-center p-6">
                <AlertTriangle className="h-8 w-8 text-amber-400 mx-auto mb-2" />
                <p className="text-sm text-slate-300">{playbackError}</p>
                <button
                  onClick={() => setPlaybackError(null)}
                  className="mt-3 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white"
                >
                  Reconnect Player
                </button>
              </div>
            ) : (
              <div className="text-center p-6">
                <Radio
                  className={`h-12 w-12 mx-auto mb-3 ${
                    isLive ? 'text-rose-500 animate-pulse' : 'text-slate-600'
                  }`}
                />
                <p className="text-sm font-medium text-slate-200">
                  {isLive
                    ? 'Connected to StreamX Playback (Local Mock IVS Player)'
                    : 'Broadcast is currently offline'}
                </p>
                <p className="text-xs text-slate-500 mt-1 font-mono">
                  {broadcast?.playbackUrl ?? 'No playback URL'}
                </p>
              </div>
            )}

            {/* Top-left LIVE badge */}
            <div className="absolute top-3 left-3 flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  isLive
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-800/90 text-slate-300'
                }`}
              >
                {isLive ? 'LIVE' : broadcast?.status ?? 'OFFLINE'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-black/60 backdrop-blur px-2.5 py-0.5 text-xs text-slate-200">
                <Users className="h-3 w-3 text-blue-400" />
                {viewerCount}
              </span>
            </div>

            {/* Bottom-right player controls */}
            <div className="absolute bottom-3 right-3 flex items-center gap-2">
              <button
                onClick={() => setShowCaptions((v) => !v)}
                className={`p-2 rounded-lg backdrop-blur ${
                  showCaptions ? 'bg-blue-600/80 text-white' : 'bg-black/60 text-slate-300'
                }`}
                title="Toggle Captions"
              >
                <Subtitles className="h-4 w-4" />
              </button>
              <button
                onClick={toggleFullscreen}
                className="p-2 rounded-lg bg-black/60 backdrop-blur text-slate-200 hover:bg-black/80"
                title="Fullscreen"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            </div>

            {/* Live Captions Overlay */}
            {showCaptions && captions.length > 0 && (
              <div className="absolute bottom-14 left-1/2 -translate-x-1/2 bg-black/80 backdrop-blur px-4 py-2 rounded-lg text-sm text-white max-w-xl text-center">
                {captions[captions.length - 1].text}
              </div>
            )}
          </div>

          {/* Broadcast Info */}
          <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-5">
            <h1 className="text-xl font-bold text-white">
              {broadcast?.title ?? 'StreamX Live Broadcast'}
            </h1>
            <p className="text-xs text-blue-400 mt-1">
              Hosted by {broadcast?.hostName ?? 'StreamX Broadcaster'}
            </p>
            <p className="text-sm text-slate-400 mt-3">
              {broadcast?.description ?? 'Interactive live broadcast.'}
            </p>
          </div>
        </div>

        {/* Interactive Polls Sidebar */}
        <div className="lg:col-span-4">
          <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-5">
            <h2 className="text-sm font-semibold text-white mb-4">Live Audience Polls</h2>

            {polls.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-500">
                No active polls yet. Polls launched by the broadcaster will appear here in real time.
              </div>
            ) : (
              <div className="space-y-4">
                {polls.map((poll) => {
                  const hasVoted = Boolean(votedPolls[poll.pollId]);
                  const isClosed = poll.status === 'CLOSED';
                  return (
                    <div
                      key={poll.pollId}
                      className="rounded-lg border border-slate-800 bg-[#07090e] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-medium text-white">{poll.question}</h3>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {poll.totalVotes} votes
                        </span>
                      </div>

                      <div className="space-y-2">
                        {poll.options.map((opt) => {
                          const pct =
                            poll.totalVotes > 0
                              ? Math.round((opt.votes / poll.totalVotes) * 100)
                              : 0;
                          const selected = votedPolls[poll.pollId] === opt.id;
                          return (
                            <button
                              key={opt.id}
                              disabled={hasVoted || isClosed}
                              onClick={() => handleVote(poll.pollId, opt.id)}
                              className={`w-full text-left rounded-lg border p-2.5 text-xs transition-colors relative overflow-hidden ${
                                selected
                                  ? 'border-blue-500 bg-blue-500/10 text-white'
                                  : 'border-slate-800 bg-[#0b0f17] text-slate-200 hover:border-slate-700 disabled:hover:border-slate-800'
                              }`}
                            >
                              <div
                                className="absolute inset-y-0 left-0 bg-blue-500/15 transition-all"
                                style={{ width: hasVoted || isClosed ? `${pct}%` : '0%' }}
                              />
                              <div className="relative flex items-center justify-between">
                                <span className="flex items-center gap-1.5">
                                  {selected && <CheckCircle2 className="h-3.5 w-3.5 text-blue-400" />}
                                  {opt.text}
                                </span>
                                {(hasVoted || isClosed) && (
                                  <span className="font-semibold">{pct}%</span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
