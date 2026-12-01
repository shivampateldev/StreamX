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

const env = import.meta.env;

export const APP_MODE = (env.VITE_APP_MODE ?? 'development') as
  | 'development'
  | 'production';

export const VIDEO_PROVIDER_MODE = (env.VITE_VIDEO_PROVIDER ?? 'mock') as
  | 'mock'
  | 'aws';

export const TRANSCRIBE_ENABLED = env.VITE_ENABLE_TRANSCRIBE === 'true';

const API_BASE_URL = env.VITE_API_BASE_URL ?? 'http://localhost:3001';

export const ivsProvider: IVSProvider =
  VIDEO_PROVIDER_MODE === 'aws'
    ? new AWSIVSProvider(API_BASE_URL)
    : new MockIVSProvider();

export const transcribeProvider: TranscribeProvider =
  TRANSCRIBE_ENABLED && env.VITE_TRANSCRIBE_PROVIDER === 'aws'
    ? new AWSTranscribeProvider()
    : new MockTranscribeProvider();

export const analyticsProvider: AnalyticsProvider =
  env.VITE_ANALYTICS_PROVIDER === 'aws'
    ? new AWSAnalyticsProvider(API_BASE_URL)
    : new MockAnalyticsProvider();
