export type UserRole = 'broadcaster' | 'viewer' | 'admin';

export interface User {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export type BroadcastStatus =
  | 'DRAFT'
  | 'READY'
  | 'LIVE'
  | 'ENDED'
  | 'FAILED'
  | 'INTERRUPTED';

export interface Broadcast {
  broadcastId: string;
  hostId: string;
  hostName?: string;
  title: string;
  description: string;
  thumbnailUrl?: string;
  status: BroadcastStatus;
  provider?: 'webrtc-p2p' | 'livekit' | 'mock';
  providerRoomName?: string;
  ownerId?: string;
  channelArn?: string;
  playbackUrl?: string;
  ingestEndpoint?: string;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
}

export type PollStatus = 'DRAFT' | 'ACTIVE' | 'CLOSED';

export interface PollOption {
  id: string;
  text: string;
  votes: number;
}

export interface Poll {
  pollId: string;
  broadcastId: string;
  question: string;
  options: PollOption[];
  status: PollStatus;
  createdAt: string;
  closedAt?: string;
  totalVotes: number;
}

export interface Vote {
  pollId: string;
  userId: string;
  selectedOption: string;
  timestamp: string;
}

export interface ViewerSession {
  sessionId: string;
  broadcastId: string;
  viewerId: string;
  joinedAt: string;
  leftAt?: string;
  watchDuration: number; // seconds
}

export type MetricOrigin = 'live' | 'estimated' | 'historical' | 'mock';

export interface StreamMetric {
  broadcastId: string;
  timestamp: string;
  concurrentViewers: number;
  peakViewers: number;
  playbackErrors: number | null;
  origin: MetricOrigin;
}

export interface TranscriptSegment {
  id: string;
  broadcastId: string;
  timestamp: string;
  text: string;
  isFinal: boolean;
  language?: string;
  isMock?: boolean;
}

export type SceneType =
  | 'camera'
  | 'presentation'
  | 'pip'
  | 'media'
  | 'starting_soon';

export type MediaSourceKind = 'webcam' | 'screen' | 'video' | 'image';

export interface MediaSourceItem {
  id: string;
  kind: MediaSourceKind;
  label: string;
  active: boolean;
  deviceId?: string;
  url?: string;
}

export type ConnectionState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'ERROR';

export interface StreamHealth {
  connectionState: ConnectionState;
  viewerCount: number | null;
  broadcastState: BroadcastStatus;
  resolution: string | null; // e.g. "1280x720" or null if unavailable
  frameRate: number | null;
  audioAvailable: boolean | null;
  playbackErrors: number | null;
  reconnectionEvents: number | null;
  interruptions: number | null;
  lastUpdated: string;
  provider: 'webrtc-p2p' | 'mock' | 'livekit' | 'aws-ivs';
}

export type WebSocketMessage =
  | { type: 'POLL_CREATED'; payload: Poll }
  | { type: 'POLL_UPDATED'; payload: Poll }
  | { type: 'POLL_CLOSED'; payload: Poll }
  | { type: 'VIEWER_COUNT'; payload: { broadcastId: string; count: number; peak: number } }
  | { type: 'TRANSCRIPT'; payload: TranscriptSegment }
  | { type: 'BROADCAST_STATUS'; payload: { broadcastId: string; status: BroadcastStatus } }
  | { type: 'WEBRTC_JOIN'; payload: { broadcastId: string; viewerId: string } }
  | { type: 'WEBRTC_OFFER'; payload: { broadcastId: string; targetId: string; sdp: RTCSessionDescriptionInit } }
  | { type: 'WEBRTC_ANSWER'; payload: { broadcastId: string; fromId: string; sdp: RTCSessionDescriptionInit } }
  | { type: 'WEBRTC_ICE'; payload: { broadcastId: string; targetId?: string; fromId?: string; candidate: RTCIceCandidateInit } }
  | { type: 'WEBRTC_LEAVE'; payload: { broadcastId: string; viewerId: string } }
  | { type: 'PING'; payload: { timestamp: number } }
  | { type: 'PONG'; payload: { timestamp: number } };
