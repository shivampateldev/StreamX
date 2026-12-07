import React, { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  Camera,
  Monitor,
  Mic,
  MicOff,
  Radio,
  Square,
  Copy,
  Layers,
  Upload,
  Subtitles,
  Activity,
  Plus,
  Trash2,
  BarChart3,
} from 'lucide-react';
import type {
  Broadcast,
  BroadcastStatus,
  Poll,
  SceneType,
  StreamHealth,
  TranscriptSegment,
} from '@streamx/shared';
import { CanvasCompositor, AudioLevelAnalyzer } from '@streamx/video-engine';
import { validateCreatePoll } from '@streamx/validation';
import { AppLayout } from '@/layouts/AppLayout';
import { useToast } from '@/components/ui/Toast';
import { useAuth } from '@/features/auth/AuthContext';
import { ivsProvider, transcribeProvider, TRANSCRIBE_READY, WS_URL } from '@/services/providers';
import { RealtimeClient } from '@/services/realtime';
import { ChatPanel } from '@/features/chat/ChatPanel';
import { isAwsMode, getBroadcastData, getHealthData, listPollsData, savePollData, updateBroadcastStatusData, createPollData, closePollData } from '@/services/productData';
import { getStreamKeyRemote } from '@/services/apiClient';
import { IVSPublisher } from '@/services/ivsPublisher';

const SCENES: { id: SceneType; label: string }[] = [
  { id: 'camera', label: 'Camera Scene' },
  { id: 'presentation', label: 'Presentation Scene' },
  { id: 'pip', label: 'Picture-in-Picture' },
  { id: 'media', label: 'Media Scene' },
  { id: 'starting_soon', label: 'Starting Soon' },
];

export function StudioPage() {
  const { broadcastId = 'demo-live-01' } = useParams();
  const { user, token } = useAuth();
  const { pushToast } = useToast();

  const [broadcast, setBroadcast] = useState<Broadcast | undefined>(undefined);
  const [status, setStatus] = useState<BroadcastStatus>('READY');
  const [activeScene, setActiveScene] = useState<SceneType>('starting_soon');
  const [durationSec, setDurationSec] = useState(0);

  // Media state
  const [camActive, setCamActive] = useState(false);
  const [screenActive, setScreenActive] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [volume, setVolume] = useState(1);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);

  // Polls & Captions
  const [polls, setPolls] = useState<Poll[]>([]);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const [captions, setCaptions] = useState<TranscriptSegment[]>([]);
  const [health, setHealth] = useState<StreamHealth>({
    connectionState: 'DISCONNECTED',
    viewerCount: null,
    broadcastState: status,
    resolution: null,
    frameRate: null,
    audioAvailable: false,
    playbackErrors: 0,
    reconnectionEvents: 0,
    interruptions: 0,
    lastUpdated: new Date().toISOString(),
    provider: isAwsMode ? 'aws-ivs' : 'mock',
  });

  // Refs for persistent compositor
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const compositorRef = useRef<CanvasCompositor | null>(null);
  const audioAnalyzerRef = useRef<AudioLevelAnalyzer | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const realtimeRef = useRef<RealtimeClient | null>(null);
  /** Object URL of the uploaded video, released when replaced or when the studio closes. */
  const mediaUrlRef = useRef<string | null>(null);
  const [realtime, setRealtime] = useState<RealtimeClient | null>(null);
  const publisherRef = useRef<IVSPublisher | null>(null);

  useEffect(() => {
    let active = true;
    getBroadcastData(broadcastId, token).then((item) => {
      if (active && item) { setBroadcast(item); setStatus(item.status); }
    }).catch((error: unknown) => { if (active) pushToast(error instanceof Error ? error.message : 'Unable to load this broadcast.', 'error'); });
    listPollsData(broadcastId).then((items) => { if (active) setPolls(items); }).catch(() => {});
    return () => { active = false; };
  }, [broadcastId, token, pushToast]);

  // Initialize CanvasCompositor & RealtimeClient
  useEffect(() => {
    const compositor = new CanvasCompositor({
      width: 1280,
      height: 720,
      fps: 30,
      brandTitle: broadcast?.title ?? 'StreamX Live Studio',
    });
    compositorRef.current = compositor;
    const canvas = compositor.getCanvas();
    canvas.className = 'w-full h-full object-contain rounded-lg bg-black';
    if (previewContainerRef.current) {
      previewContainerRef.current.innerHTML = '';
      previewContainerRef.current.appendChild(canvas);
    }
    compositor.start();

    const rt = new RealtimeClient(broadcastId, WS_URL, token);
    rt.connect();
    const unsub = rt.subscribe((msg) => {
      if (msg.type === 'POLL_UPDATED' || msg.type === 'POLL_CREATED' || msg.type === 'POLL_CLOSED') {
        setPolls((prev) => {
          const idx = prev.findIndex((p) => p.pollId === msg.payload.pollId);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = msg.payload;
            return copy;
          }
          return [msg.payload, ...prev];
        });
        savePollData(msg.payload);
      }
    });
    realtimeRef.current = rt;
    setRealtime(rt);

    return () => {
      setRealtime(null);
      unsub();
      rt.disconnect();
      publisherRef.current?.destroy();
      publisherRef.current = null;
      void transcribeProvider.stopTranscription();
      compositor.stop();
      if (mediaUrlRef.current) { URL.revokeObjectURL(mediaUrlRef.current); mediaUrlRef.current = null; }
      audioAnalyzerRef.current?.detach();
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [broadcastId, token]);

  // The compositor is created before the broadcast loads, so give it the real title once known.
  useEffect(() => {
    if (broadcast?.title) compositorRef.current?.setBrandTitle(broadcast.title);
  }, [broadcast?.title]);

  // Enumerate microphones
  useEffect(() => {
    if (navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          const mics = devices.filter((d) => d.kind === 'audioinput');
          setMicDevices(mics);
          if (mics[0] && !selectedMicId) setSelectedMicId(mics[0].deviceId);
        })
        .catch(() => {});
    }
  }, [selectedMicId]);

  // Closing or reloading the tab stops the stream, so ask before leaving while live.
  useEffect(() => {
    if (status !== 'LIVE') return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [status]);

  // Live duration timer
  useEffect(() => {
    if (status !== 'LIVE') return;
    const id = setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [status]);

  useEffect(() => {
    if (!isAwsMode || status !== 'LIVE') return;
    let active = true;
    const refresh = () => getHealthData(broadcastId).then((value) => { if (active) setHealth(value); }).catch(() => {});
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [broadcastId, status]);

  // Audio level polling
  useEffect(() => {
    const id = setInterval(() => {
      if (audioAnalyzerRef.current && !micMuted) {
        setAudioLevel(audioAnalyzerRef.current.getLevel());
      } else {
        setAudioLevel(0);
      }
    }, 100);
    return () => clearInterval(id);
  }, [micMuted]);

  const switchScene = (scene: SceneType) => {
    setActiveScene(scene);
    compositorRef.current?.setScene(scene);
  };

  const toggleCamera = async () => {
    if (camActive) {
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
      compositorRef.current?.updateSources({ cameraVideo: null });
      setCamActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720 },
      });
      camStreamRef.current = stream;
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      compositorRef.current?.updateSources({ cameraVideo: video });
      setCamActive(true);
      if (activeScene === 'starting_soon') switchScene('camera');
      pushToast('Webcam connected', 'success');
    } catch {
      pushToast('Camera permission denied or device unavailable', 'error');
    }
  };

  const toggleScreenShare = async () => {
    if (screenActive) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      compositorRef.current?.updateSources({ screenVideo: null });
      setScreenActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenStreamRef.current = stream;
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      stream.getVideoTracks()[0].onended = () => {
        compositorRef.current?.updateSources({ screenVideo: null });
        setScreenActive(false);
      };
      compositorRef.current?.updateSources({ screenVideo: video });
      setScreenActive(true);
      switchScene(camActive ? 'pip' : 'presentation');
      pushToast('Screen sharing active', 'success');
    } catch {
      pushToast('Screen share cancelled or unavailable', 'error');
    }
  };

  const connectMic = async (deviceId?: string) => {
    try {
      if (captionsEnabled) { await transcribeProvider.stopTranscription(); setCaptionsEnabled(false); }
      audioAnalyzerRef.current?.detach();
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      });
      micStreamRef.current = stream;
      const analyzer = new AudioLevelAnalyzer();
      analyzer.attachStream(stream);
      analyzer.setVolume(volume);
      audioAnalyzerRef.current = analyzer;
      stream.getAudioTracks().forEach((track) => { track.enabled = !micMuted; });
      if (publisherRef.current) await publisherRef.current.setAudioStream(analyzer.getOutputStream());
      setHealth((h) => ({ ...h, audioAvailable: true }));
      pushToast('Microphone connected', 'success');
    } catch {
      setHealth((h) => ({ ...h, audioAvailable: false }));
      pushToast('Microphone permission denied', 'error');
    }
  };

  const handleMediaUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    if (mediaUrlRef.current) URL.revokeObjectURL(mediaUrlRef.current);
    mediaUrlRef.current = null;
    if (file.type.startsWith('video/')) {
      mediaUrlRef.current = url;
      const video = document.createElement('video');
      video.src = url;
      video.loop = true;
      video.muted = true;
      video.play().catch(() => {});
      compositorRef.current?.updateSources({ mediaVideo: video, mediaImage: null });
      switchScene('media');
      pushToast(`Loaded video: ${file.name}`, 'success');
    } else if (file.type.startsWith('image/')) {
      const img = new Image();
      img.src = url;
      img.onload = () => {
        // A decoded image keeps drawing without its URL.
        URL.revokeObjectURL(url);
        compositorRef.current?.updateSources({ mediaImage: img, mediaVideo: null });
        switchScene('media');
        pushToast(`Loaded image: ${file.name}`, 'success');
      };
    } else {
      URL.revokeObjectURL(url);
      pushToast('Choose a video or image file.', 'error');
    }
  };

  const handleStartBroadcast = async () => {
    try {
      if (isAwsMode) {
        // The ingest server is returned only to the owner, together with the stream key.
        const key = await getStreamKeyRemote(broadcastId, token);
        if (!key.ingestEndpoint) throw new Error('This broadcast has no Amazon IVS channel configured.');
        const program = compositorRef.current?.start();
        if (!program) throw new Error('The program preview is not ready.');
        publisherRef.current?.destroy();
        publisherRef.current = await IVSPublisher.create(key.ingestEndpoint, program, audioAnalyzerRef.current, (state) => {
          const mapped = state === 'connected' ? 'CONNECTED' : state === 'connecting' ? 'CONNECTING' : state === 'failed' ? 'ERROR' : state === 'disconnected' ? 'RECONNECTING' : 'DISCONNECTED';
          setHealth((previous) => ({ ...previous, connectionState: mapped, lastUpdated: new Date().toISOString() }));
        }, (message) => pushToast(message, 'error'));
        await publisherRef.current.start(key.streamKey);
        const saved = await updateBroadcastStatusData(broadcastId, 'LIVE', user?.userId, token);
        setBroadcast(saved);
        setStatus(saved.status);
        setHealth((h) => ({ ...h, broadcastState: saved.status, audioAvailable: Boolean(audioAnalyzerRef.current), lastUpdated: new Date().toISOString() }));
        pushToast('Broadcast is live on Amazon IVS.', 'success');
      } else {
        const res = await ivsProvider.startBroadcast(broadcastId);
        const saved = await updateBroadcastStatusData(broadcastId, res.status, user?.userId, token);
        if (saved) setBroadcast(saved);
        setStatus(res.status);
        setHealth((h) => ({ ...h, connectionState: 'DISCONNECTED', broadcastState: res.status, lastUpdated: new Date().toISOString() }));
        pushToast('Local preview state only; no video is being transmitted.', 'info');
      }
      if (!isAwsMode) realtimeRef.current?.send({ type: 'BROADCAST_STATUS', payload: { broadcastId, status: 'LIVE' } });
    } catch (err) {
      publisherRef.current?.destroy();
      publisherRef.current = null;
      pushToast(err instanceof Error ? err.message : 'Failed to start broadcast', 'error');
    }
  };

  const handleEndBroadcast = async () => {
    setConfirmEndOpen(false);
    try {
      await transcribeProvider.stopTranscription();
      setCaptionsEnabled(false);
      if (isAwsMode) publisherRef.current?.stop();
      const res = isAwsMode ? { status: 'ENDED' as const } : await ivsProvider.stopBroadcast(broadcastId);
      const saved = await updateBroadcastStatusData(broadcastId, res.status, user?.userId, token);
      if (saved) setBroadcast(saved);
      setStatus(res.status);
      setHealth((h) => ({
        ...h,
        connectionState: 'DISCONNECTED',
        broadcastState: res.status,
        lastUpdated: new Date().toISOString(),
      }));
      if (!isAwsMode) realtimeRef.current?.send({
        type: 'BROADCAST_STATUS',
        payload: { broadcastId, status: res.status },
      });
      pushToast('Broadcast ended', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to end broadcast', 'error');
    }
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateCreatePoll({
      broadcastId,
      question: pollQuestion,
      options: pollOptions,
    });
    if (!validation.valid || !validation.data) {
      pushToast(validation.errors[0], 'error');
      return;
    }
    const poll: Poll = {
      pollId: `poll_${Date.now().toString(36)}`,
      broadcastId,
      question: validation.data.question,
      options: validation.data.options.map((text, idx) => ({
        id: `opt_${idx + 1}`,
        text,
        votes: 0,
      })),
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      totalVotes: 0,
    };
    try {
      const saved = await createPollData(poll, token);
      savePollData(saved);
      setPolls((prev) => [saved, ...prev]);
      if (!isAwsMode) realtimeRef.current?.send({ type: 'POLL_CREATED', payload: saved });
      setPollQuestion('');
      setPollOptions(['', '']);
      pushToast('Poll published to viewers', 'success');
    } catch (error) { pushToast(error instanceof Error ? error.message : 'Could not publish the poll.', 'error'); }
  };

  const handleClosePoll = async (poll: Poll) => {
    try {
      const closed = await closePollData(poll, token);
      savePollData(closed);
      setPolls((prev) => prev.map((p) => (p.pollId === poll.pollId ? closed : p)));
      if (!isAwsMode) realtimeRef.current?.send({ type: 'POLL_CLOSED', payload: closed });
      pushToast('Poll closed', 'info');
    } catch (error) { pushToast(error instanceof Error ? error.message : 'Could not close the poll.', 'error'); }
  };

  const toggleCaptions = async () => {
    if (captionsEnabled) {
      await transcribeProvider.stopTranscription();
      setCaptionsEnabled(false);
      return;
    }
    try {
      if (isAwsMode && micMuted) throw new Error('Unmute the microphone before enabling live captions.');
      if (isAwsMode && !audioAnalyzerRef.current?.getOutputStream().getAudioTracks().length) throw new Error('Connect a microphone before enabling live captions.');
      await transcribeProvider.startTranscription(broadcastId, 'en-US', (seg) => {
        setCaptions((prev) => [...prev.slice(-4), seg]);
        realtimeRef.current?.send({ type: 'TRANSCRIPT', payload: seg });
      }, audioAnalyzerRef.current?.getOutputStream(), (message) => pushToast(message, 'error'));
      setCaptionsEnabled(true);
      pushToast(transcribeProvider.providerName === 'mock' ? 'Demo captions started locally.' : 'Amazon Transcribe captions started.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Transcribe unavailable', 'error');
    }
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <AppLayout>
      <div className="studio-workspace max-w-[1600px] mx-auto px-4 py-5 grid grid-cols-1 xl:grid-cols-12 gap-4 lg:gap-5">
        {/* Left/Center: Program Monitor + Scenes + Sources */}
        <div className="xl:col-span-8 flex flex-col gap-4">
          {/* Top Studio Bar */}
          <div className="rounded-xl border border-slate-800 bg-[#0e131d] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  status === 'LIVE'
                    ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${status === 'LIVE' ? 'bg-rose-500 animate-pulse' : 'bg-slate-500'}`} />
                {status}
              </span>
              <span className="text-sm font-semibold text-white">
                {broadcast?.title ?? 'StreamX Studio'}
              </span>
              <span className="text-xs font-mono text-slate-400">
                {formatDuration(durationSec)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(`${window.location.origin}/watch/${broadcastId}`);
                    pushToast('Viewer link copied', 'success');
                  } catch {
                    pushToast('Could not copy the link. Copy it from the address bar instead.', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Viewer Link
              </button>
              <Link
                to={`/analytics/${broadcastId}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Analytics
              </Link>
              {status !== 'LIVE' && (
                <button
                  onClick={handleStartBroadcast}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white"
                >
                  <Radio className="h-3.5 w-3.5" />
                  {status === 'INTERRUPTED' ? 'Resume' : 'Go Live'}
                </button>
              )}
              {(status === 'LIVE' || status === 'INTERRUPTED') && (
                <button
                  onClick={() => setConfirmEndOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 border border-rose-500/50 hover:bg-rose-950/50 px-4 py-1.5 text-xs font-semibold text-rose-300"
                >
                  <Square className="h-3.5 w-3.5" />
                  End Broadcast
                </button>
              )}
            </div>
          </div>

          {/* Main Program Canvas Preview */}
          <div className="rounded-xl border border-slate-800 bg-[#05070b] aspect-video relative overflow-hidden">
            <div ref={previewContainerRef} className="w-full h-full" />
            {captionsEnabled && captions.length > 0 && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-black/80 backdrop-blur px-4 py-2 rounded-lg text-sm text-white max-w-xl text-center">
                {captions[captions.length - 1].text}
              </div>
            )}
          </div>

          {/* Controls: Scenes, Sources, Audio */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Scenes */}
            <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
                <Layers className="h-3.5 w-3.5 text-blue-400" />
                Scenes
              </div>
              <div className="space-y-1.5">
                {SCENES.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => switchScene(s.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                      activeScene === s.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-[#07090e] text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Media Sources */}
            <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
                <Camera className="h-3.5 w-3.5 text-blue-400" />
                Media Sources
              </div>
              <div className="space-y-2">
                <button
                  onClick={toggleCamera}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium border ${
                    camActive
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-slate-700 bg-[#07090e] text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Camera className="h-3.5 w-3.5" />
                    Webcam
                  </span>
                  <span>{camActive ? 'Active' : 'Off'}</span>
                </button>

                <button
                  onClick={toggleScreenShare}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium border ${
                    screenActive
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-slate-700 bg-[#07090e] text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Monitor className="h-3.5 w-3.5" />
                    Screen Share
                  </span>
                  <span>{screenActive ? 'Active' : 'Off'}</span>
                </button>

                <label className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium border border-slate-700 bg-[#07090e] text-slate-300 hover:bg-slate-800 cursor-pointer">
                  <span className="flex items-center gap-2">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Video / Image
                  </span>
                  <input
                    type="file"
                    accept="video/*,image/*"
                    onChange={handleMediaUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {/* Audio Mixer */}
            <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="flex items-center gap-2 text-xs font-semibold text-slate-300 uppercase tracking-wider">
                    <Mic className="h-3.5 w-3.5 text-blue-400" />
                    Audio Mixer
                  </span>
                  <button
                  onClick={() => {
                    const next = !micMuted;
                    micStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
                    setMicMuted(next);
                  }}
                    className={`p-1.5 rounded-md ${
                      micMuted ? 'bg-rose-500/20 text-rose-400' : 'bg-slate-800 text-slate-200'
                    }`}
                    title={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                    aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                  >
                    {micMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  </button>
                </div>

                <select
                  value={selectedMicId}
                  onChange={(e) => {
                    setSelectedMicId(e.target.value);
                    connectMic(e.target.value);
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-2.5 py-1.5 text-xs text-slate-200 mb-3"
                >
                  {micDevices.length === 0 && <option value="">Default Microphone</option>}
                  {micDevices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
                </select>

                <button
                  onClick={() => connectMic(selectedMicId)}
                  className="w-full rounded-lg border border-slate-700 bg-[#07090e] hover:bg-slate-800 py-1.5 text-xs text-slate-300 mb-3"
                >
                  Connect Microphone
                </button>
              </div>

              <div>
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden mb-2">
                  <div
                    className="h-full bg-[#879778] transition-all duration-75"
                    style={{ width: `${audioLevel}%` }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={volume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setVolume(v);
                    audioAnalyzerRef.current?.setVolume(v);
                  }}
                  className="w-full accent-blue-500"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Health, Captions, Live Polls */}
        <div className="xl:col-span-4 flex flex-col gap-4">
          {/* Stream Health */}
          <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-300 uppercase tracking-wider">
                <Activity className="h-3.5 w-3.5 text-blue-400" />
                Stream Health
              </span>
              <span className="text-[11px] text-slate-400">{health.provider}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-[#07090e] p-2.5 border border-slate-800/80">
                <div className="text-slate-400">Connection</div>
                <div className="font-semibold text-white mt-0.5">{health.connectionState}</div>
              </div>
              <div className="rounded-lg bg-[#07090e] p-2.5 border border-slate-800/80">
                <div className="text-slate-400">Resolution</div>
                <div className="font-semibold text-white mt-0.5">
                  {health.resolution ?? 'Unavailable'} {health.frameRate ? `@ ${health.frameRate}fps` : ''}
                </div>
              </div>
              <div className="rounded-lg bg-[#07090e] p-2.5 border border-slate-800/80">
                <div className="text-slate-400">Bitrate</div>
                <div className="font-semibold text-white mt-0.5">{health.bitrateKbps ? `${health.bitrateKbps} kbps` : 'Unavailable'}</div>
              </div>
              <div className="rounded-lg bg-[#07090e] p-2.5 border border-slate-800/80">
                <div className="text-slate-400">Viewers</div>
                <div className="font-semibold text-white mt-0.5">{health.viewerCount ?? '—'}</div>
              </div>
              <div className="rounded-lg bg-[#07090e] p-2.5 border border-slate-800/80">
                <div className="text-slate-400">Ingest</div>
                <div className={`font-semibold mt-0.5 ${health.ingestHealth === 'STARVING' ? 'text-amber-400' : 'text-white'}`}>{health.ingestHealth === 'STARVING' ? 'Weak signal' : health.ingestHealth === 'HEALTHY' ? 'Healthy' : 'Unknown'}</div>
              </div>
              <div className="rounded-lg bg-[#07090e] p-2.5 border border-slate-800/80">
                <div className="text-slate-400">Interruptions</div>
                <div className="font-semibold text-white mt-0.5">{health.interruptions ?? '—'}</div>
              </div>
            </div>
          </div>

          {/* Subtitles Control */}
          <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-4 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Subtitles className="h-4 w-4 text-blue-400" />
              <div>
                <div className="text-xs font-semibold text-white">Live Subtitles</div>
                <div className="text-[11px] text-slate-400">
                  {transcribeProvider.providerName === 'mock' ? 'Local demo captions' : TRANSCRIBE_READY ? 'Amazon Transcribe' : 'Unavailable in this deployment'}
                </div>
              </div>
            </div>
            <button
              onClick={toggleCaptions}
              disabled={transcribeProvider.providerName === 'aws' && !TRANSCRIBE_READY}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                captionsEnabled
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed'
              }`}
            >
              {captionsEnabled ? 'Disable' : 'Enable'}
            </button>
          </div>

          <ChatPanel broadcastId={broadcastId} client={realtime} token={token} userName={user?.name} isHost canModerate />

          {/* Live Polls */}
          <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-4 flex-1 flex flex-col">
            <h2 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-3">
              Audience Polls
            </h2>
            <form onSubmit={handleCreatePoll} className="space-y-2.5 mb-4">
              <input
                type="text"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Ask your audience a question..."
                className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
              />
              {pollOptions.map((opt, idx) => (
                <div key={idx} className="flex gap-1.5">
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const next = [...pollOptions];
                      next[idx] = e.target.value;
                      setPollOptions(next);
                    }}
                    placeholder={`Option ${idx + 1}`}
                    className="flex-1 rounded-lg border border-slate-700 bg-[#07090e] px-3 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                  />
                  {pollOptions.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions(pollOptions.filter((_, i) => i !== idx))}
                      className="p-1.5 text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
              <div className="flex items-center justify-between pt-1">
                {pollOptions.length < 6 ? (
                  <button
                    type="button"
                    onClick={() => setPollOptions([...pollOptions, ''])}
                    className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Option
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Publish Poll
                </button>
              </div>
            </form>

            <div className="space-y-3 overflow-y-auto max-h-72">
              {polls.map((poll) => (
                <div
                  key={poll.pollId}
                  className="rounded-lg border border-slate-800 bg-[#07090e] p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-medium text-white">{poll.question}</span>
                    {poll.status === 'ACTIVE' ? (
                      <button
                        onClick={() => handleClosePoll(poll)}
                        className="text-[11px] text-rose-400 hover:underline shrink-0"
                      >
                        Close
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">Closed</span>
                    )}
                  </div>
                  {poll.options.map((o) => {
                    const pct = poll.totalVotes > 0 ? Math.round((o.votes / poll.totalVotes) * 100) : 0;
                    return (
                      <div key={o.id} className="text-[11px]">
                        <div className="flex justify-between text-slate-300 mb-0.5">
                          <span>{o.text}</span>
                          <span>{o.votes} ({pct}%)</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div className="h-full bg-blue-500" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* End Broadcast Confirmation Modal */}
      {confirmEndOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-800 bg-[#0e131d] p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">End Live Broadcast?</h3>
            <p className="text-xs text-slate-400">
              This will stop the stream for all connected viewers and mark the broadcast as ENDED.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmEndOpen(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={handleEndBroadcast}
                className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white"
              >
                End Broadcast
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
