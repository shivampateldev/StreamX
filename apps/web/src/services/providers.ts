import {
  AWSAnalyticsProvider,
  AWSIVSProvider,
  AWSTranscribeProvider,
  MockAnalyticsProvider,
  MockIVSProvider,
  MockTranscribeProvider,
  type AnalyticsProvider,
  type IVSProvider,
  type TranscribeProvider,
} from '@streamx/aws-clients';
import { runtimeConfig } from './runtimeConfig';
import { AWSStreamingTranscribeProvider } from './awsStreamingTranscribe';

const env = import.meta.env;

export const APP_MODE = (env.VITE_APP_MODE ?? runtimeConfig.appMode ?? 'development') as
  | 'development'
  | 'production';

export const VIDEO_PROVIDER_MODE = (env.VITE_VIDEO_PROVIDER ?? runtimeConfig.videoProvider ?? 'mock') as
  | 'mock'
  | 'aws';

export const TRANSCRIBE_ENABLED = env.VITE_ENABLE_TRANSCRIBE === 'true' || runtimeConfig.transcribeEnabled === true;

export const API_BASE_URL = env.VITE_API_BASE_URL ?? runtimeConfig.apiBaseUrl ?? 'http://localhost:3001';
export const WS_URL = env.VITE_WS_URL ?? runtimeConfig.wsUrl;

export const ivsProvider: IVSProvider =
  VIDEO_PROVIDER_MODE === 'aws'
    ? new AWSIVSProvider(API_BASE_URL)
    : new MockIVSProvider();

export const transcribeProvider: TranscribeProvider = VIDEO_PROVIDER_MODE === 'aws'
  ? (TRANSCRIBE_ENABLED && runtimeConfig.identityPoolId ? new AWSStreamingTranscribeProvider() : new AWSTranscribeProvider())
  : new MockTranscribeProvider();
export const TRANSCRIBE_READY = transcribeProvider.providerName === 'aws' && transcribeProvider.isEnabled;

export const analyticsProvider: AnalyticsProvider =
    (env.VITE_ANALYTICS_PROVIDER ?? (VIDEO_PROVIDER_MODE === 'aws' ? 'aws' : 'mock')) === 'aws'
    ? new AWSAnalyticsProvider(API_BASE_URL)
    : new MockAnalyticsProvider();
