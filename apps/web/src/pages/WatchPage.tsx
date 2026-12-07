import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Users,
  Maximize2,
  Subtitles,
  Radio,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type { Broadcast, Poll, TranscriptSegment } from '@streamx/shared';
import { AppLayout } from '@/layouts/AppLayout';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { WS_URL } from '@/services/providers';
import { RealtimeClient } from '@/services/realtime';
import { getBroadcastData, getHealthData, isAwsMode, listPollsData, savePollData, voteData } from '@/services/productData';
import { rememberReturnPath } from '@/services/authTokens';
import { ChatPanel } from '@/features/chat/ChatPanel';

/** How often a viewer whose realtime connection is down re-checks status and polls. */
const FALLBACK_REFRESH_MS = 30_000;
/** Delay before the player tries again after a playback error while the broadcast is live. */
const PLAYER_RETRY_MS = 5_000;
import type { MediaPlayer } from 'amazon-ivs-player';

function anonymousViewerId() {
  const key = 'streamx_anonymous_viewer';
  let value = localStorage.getItem(key);
  if (!value) { value = `guest_${crypto.randomUUID()}`; localStorage.setItem(key, value); }
  return value;
}

export function WatchPage() {
  const { broadcastId = 'demo-live-01' } = useParams();
  const { user, token } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [broadcast, setBroadcast] = useState<Broadcast | undefined>();
  const [viewerCount, setViewerCount] = useState<number | null>(null);
  const [polls, setPolls] = useState<Poll[]>([]);
  const [votedPolls, setVotedPolls] = useState<Record<string, string>>({});
  const [showCaptions, setShowCaptions] = useState(true);
  const [captions, setCaptions] = useState<TranscriptSegment[]>([]);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playerRetry, setPlayerRetry] = useState(0);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<MediaPlayer | null>(null);
  const rtRef = useRef<RealtimeClient | null>(null);
  const [realtime, setRealtime] = useState<RealtimeClient | null>(null);


  useEffect(() => {
    let active = true;
    // Loads the broadcast and its polls. Only the first load reports errors, so the
    // background refreshes below never flood the viewer with toasts.
    const load = (reportErrors: boolean) => {
      getBroadcastData(broadcastId, token).then((item) => { if (active) setBroadcast(item); }).catch((error: unknown) => { if (active && reportErrors) pushToast(error instanceof Error ? error.message : 'Broadcast details could not be loaded.', 'error'); });
      listPollsData(broadcastId).then((items) => { if (active) setPolls(items); }).catch(() => {});
    };
    load(true);
    const rt = new RealtimeClient(broadcastId, WS_URL, token);
    rt.connect();
    // Catch up on anything missed while disconnected, and poll only while the socket is down.
    const offConnection = rt.onConnectionChange((open) => { if (open) load(false); });
    const fallback = isAwsMode ? window.setInterval(() => { if (!rt.isOpen()) load(false); }, FALLBACK_REFRESH_MS) : undefined;
    const unsub = rt.subscribe((msg) => {
      if (msg.type === 'POLL_CREATED' || msg.type === 'POLL_UPDATED' || msg.type === 'POLL_CLOSED') {
        savePollData(msg.payload);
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
    setRealtime(rt);
    return () => {
      setRealtime(null);
      unsub();
      offConnection();
      window.clearInterval(fallback);
      rt.disconnect();
      active = false;
    };
  }, [broadcastId, token, pushToast]);

  const isLive = broadcast?.status === 'LIVE';

  useEffect(() => {
    if (!isAwsMode || broadcast?.status !== 'LIVE') return;
    let active = true;
    const refresh = () => getHealthData(broadcastId).then((health) => { if (active) setViewerCount(health.viewerCount); }).catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [broadcastId, broadcast?.status]);

  // The player starts only while the broadcast is live, so it begins by itself when the
  // host goes live and stops cleanly when the broadcast ends or is interrupted.
  useEffect(() => {
    const url = broadcast?.playbackUrl;
    const video = videoRef.current;
    if (!url || url.startsWith('mock:') || !video || !isLive) return;
    let active = true;
    let retryTimer: number | undefined;
    import('amazon-ivs-player').then((sdk) => {
      if (!active) return;
      if (!sdk.isPlayerSupported) { setPlaybackError('This browser does not support the Amazon IVS player.'); return; }
      const player = sdk.create({
        wasmWorker: 'https://player.live-video.net/1.58.0/amazon-ivs-wasmworker.min.js',
        wasmBinary: 'https://player.live-video.net/1.58.0/amazon-ivs-wasmworker.min.wasm',
      });
      playerRef.current = player;
      player.attachHTMLVideoElement(video);
      player.setAutoplay(true);
      player.addEventListener(sdk.PlayerEventType.ERROR, () => {
        if (!active) return;
        setPlaybackError('Playback was interrupted. Reconnecting…');
        window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => { if (active) { setPlaybackError(null); setPlayerRetry((attempt) => attempt + 1); } }, PLAYER_RETRY_MS);
      });
      player.load(url);
    }).catch(() => setPlaybackError('The Amazon IVS player could not be loaded.'));
    return () => { active = false; window.clearTimeout(retryTimer); playerRef.current?.delete(); playerRef.current = null; };
  }, [broadcast?.playbackUrl, isLive, playerRetry]);

  const goToSignIn = () => { rememberReturnPath(window.location.pathname); navigate('/login'); };

  const handleVote = async (pollId: string, optionId: string) => {
    if (isAwsMode && !token) { goToSignIn(); return; }
    try {
    const { poll, duplicate } = await voteData(pollId, user?.userId ?? anonymousViewerId(), optionId, token);
    if (duplicate) {
      pushToast('You have already voted in this poll', 'error');
      return;
    }
    setVotedPolls((prev) => ({ ...prev, [pollId]: optionId }));
    setPolls((prev) => prev.map((p) => (p.pollId === pollId ? poll : p)));
    if (!isAwsMode) rtRef.current?.send({ type: 'POLL_UPDATED', payload: poll });
    pushToast('Vote recorded', 'success');
    } catch (error) { pushToast(error instanceof Error ? error.message : 'Your vote could not be recorded.', 'error'); }
  };

  const toggleFullscreen = () => {
    if (!playerContainerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      playerContainerRef.current.requestFullscreen().catch(() => {});
    }
  };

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
                  onClick={() => { setPlaybackError(null); setPlayerRetry((attempt) => attempt + 1); }}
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
                    ? (broadcast?.playbackUrl?.startsWith('mock:') ? 'Playback is not connected in this local preview' : 'Waiting for playback')
                    : broadcast?.status === 'INTERRUPTED'
                      ? 'The broadcast was interrupted. Waiting for the host to reconnect…'
                      : broadcast?.status === 'ENDED' ? 'This broadcast has ended' : 'Broadcast is currently offline'}
                </p>
                <p className="text-xs text-slate-500 mt-1 font-mono">
                  {broadcast?.playbackUrl ?? 'No playback URL'}
                </p>
              </div>
            )}

            {isLive && broadcast?.playbackUrl && !broadcast.playbackUrl.startsWith('mock:') && !playbackError && <video ref={videoRef} controls playsInline className="absolute inset-0 w-full h-full object-contain bg-black" aria-label={`${broadcast.title} live video`} />}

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
                {viewerCount ?? '—'}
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
                aria-label="Toggle live captions"
              >
                <Subtitles className="h-4 w-4" />
              </button>
              <button
                onClick={toggleFullscreen}
                className="p-2 rounded-lg bg-black/60 backdrop-blur text-slate-200 hover:bg-black/80"
                title="Fullscreen"
                aria-label="Enter fullscreen"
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
        <div className="lg:col-span-4 flex flex-col gap-6">
          <ChatPanel broadcastId={broadcastId} client={realtime} token={token} userName={user ? user.name : undefined} isHost={Boolean(user && broadcast?.hostId === user.userId)} canModerate={Boolean(user && (user.role === 'admin' || broadcast?.hostId === user.userId))} onSignIn={goToSignIn} />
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
                          {poll.totalVotes} {poll.totalVotes === 1 ? 'vote' : 'votes'}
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
