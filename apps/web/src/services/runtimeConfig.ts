export interface StreamXRuntimeConfig {
  apiBaseUrl?: string;
  wsUrl?: string;
  cognitoClientId?: string;
  userPoolId?: string;
  cognitoDomain?: string;
  identityPoolId?: string;
  awsRegion?: string;
  videoProvider?: 'mock' | 'aws';
  appMode?: 'development' | 'production';
  transcribeEnabled?: boolean;
}

declare global { interface Window { __STREAMX_CONFIG__?: StreamXRuntimeConfig } }

export const runtimeConfig = typeof window === 'undefined' ? {} : (window.__STREAMX_CONFIG__ ?? {});
