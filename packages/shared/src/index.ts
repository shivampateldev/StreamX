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
  /** Omitted from the public (viewer) view of a broadcast. */
  hostId?: string;
  hostName?: string;
  title: string;
  description: string;
  thumbnailUrl?: string;
  status: BroadcastStatus;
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
  /** Average ingest video bitrate (kbps) for the minute, from CloudWatch. */
  ingestBitrateKbps?: number | null;
  /** Average ingest frame rate for the minute, from CloudWatch. */
  ingestFramerate?: number | null;
}

/** A saved (final) caption line. */
export interface TranscriptLine {
  broadcastId: string;
  timestamp: string;
  text: string;
  language?: string;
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
  provider: 'mock' | 'aws-ivs';
  /** Encoder target bitrate (kbps) reported by Amazon IVS for the current session. */
  bitrateKbps?: number | null;
  /** Amazon IVS ingest health: STARVING means the encoder is not sending enough data. */
  ingestHealth?: 'HEALTHY' | 'STARVING' | 'UNKNOWN' | null;
}

/** A live chat message. `messageId` sorts by time (`<ISO time>#<random>`). */
export interface ChatMessage {
  messageId: string;
  broadcastId: string;
  userName: string;
  isHost: boolean;
  text: string;
  sentAt: string;
}

export const CHAT_MAX_LENGTH = 300;

export type WebSocketMessage =
  | { type: 'CHAT_SEND'; payload: { broadcastId: string; text: string } }
  | { type: 'CHAT_MESSAGE'; payload: ChatMessage }
  | { type: 'CHAT_DELETED'; payload: { broadcastId: string; messageId: string } }
  | { type: 'CHAT_ERROR'; payload: { message: string } }
  | { type: 'POLL_CREATED'; payload: Poll }
  | { type: 'POLL_UPDATED'; payload: Poll }
  | { type: 'POLL_CLOSED'; payload: Poll }
  | { type: 'VIEWER_COUNT'; payload: { broadcastId: string; count: number; peak: number } }
  | { type: 'TRANSCRIPT'; payload: TranscriptSegment }
  | { type: 'BROADCAST_STATUS'; payload: { broadcastId: string; status: BroadcastStatus } }
  | { type: 'PING'; payload: { timestamp: number } }
  | { type: 'PONG'; payload: { timestamp: number } };
