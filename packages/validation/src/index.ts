export interface ValidationResult<T> {
  valid: boolean;
  data?: T;
  errors: string[];
}

export interface CreateBroadcastInput {
  title: string;
  description: string;
  thumbnailUrl?: string;
}

/**
 * Thumbnails are HTTPS image URLs (uploads in AWS mode) or, in the local preview, image data
 * URLs. Anything else (javascript:, http:, other data types) is refused.
 */
export function isAllowedThumbnail(url: string): boolean {
  if (url.startsWith('data:image/')) return /^data:image\/(png|jpeg|webp|gif);base64,/.test(url);
  if (url.length > 2048) return false;
  try { return new URL(url).protocol === 'https:'; }
  catch { return false; }
}

export function validateCreateBroadcast(
  input: unknown
): ValidationResult<CreateBroadcastInput> {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['Invalid request body'] };
  }
  const obj = input as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  const description =
    typeof obj.description === 'string' ? obj.description.trim() : '';
  const thumbnailUrl =
    typeof obj.thumbnailUrl === 'string' && obj.thumbnailUrl.trim() ? obj.thumbnailUrl.trim() : undefined;

  if (title.length < 3 || title.length > 120) {
    errors.push('Title must be between 3 and 120 characters.');
  }
  if (description.length > 1000) {
    errors.push('Description must be 1000 characters or fewer.');
  }
  if (thumbnailUrl !== undefined && !isAllowedThumbnail(thumbnailUrl)) {
    errors.push('The thumbnail must be an uploaded image.');
  }

  return {
    valid: errors.length === 0,
    data: errors.length === 0 ? { title, description, thumbnailUrl } : undefined,
    errors,
  };
}

export interface CreatePollInput {
  broadcastId: string;
  question: string;
  options: string[];
}

export function validateCreatePoll(
  input: unknown
): ValidationResult<CreatePollInput> {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['Invalid poll payload'] };
  }
  const obj = input as Record<string, unknown>;
  const broadcastId =
    typeof obj.broadcastId === 'string' ? obj.broadcastId.trim() : '';
  const question =
    typeof obj.question === 'string' ? obj.question.trim() : '';
  const rawOptions = Array.isArray(obj.options) ? obj.options : [];
  const options = rawOptions
    .map((o) => (typeof o === 'string' ? o.trim() : ''))
    .filter((o) => o.length > 0);

  if (!broadcastId) {
    errors.push('broadcastId is required.');
  }
  if (question.length < 3 || question.length > 240) {
    errors.push('Question must be between 3 and 240 characters.');
  }
  if (options.length < 2 || options.length > 6) {
    errors.push('Polls must have between 2 and 6 non-empty options.');
  }
  const unique = new Set(options.map((o) => o.toLowerCase()));
  if (unique.size !== options.length) {
    errors.push('Poll options must be unique.');
  }

  return {
    valid: errors.length === 0,
    data:
      errors.length === 0 ? { broadcastId, question, options } : undefined,
    errors,
  };
}

export interface EnvConfig {
  APP_MODE: 'development' | 'production';
  VIDEO_PROVIDER: 'mock' | 'aws';
  TRANSCRIBE_PROVIDER: 'mock' | 'aws';
  ANALYTICS_PROVIDER: 'mock' | 'aws';
}

export function validateEnvConfig(
  env: Record<string, string | undefined>
): ValidationResult<EnvConfig> {
  const errors: string[] = [];
  const appMode = env.APP_MODE ?? 'development';
  const video = env.VIDEO_PROVIDER ?? 'mock';
  const transcribe = env.TRANSCRIBE_PROVIDER ?? 'mock';
  const analytics = env.ANALYTICS_PROVIDER ?? 'mock';

  if (appMode !== 'development' && appMode !== 'production') {
    errors.push(`Invalid APP_MODE: ${appMode}`);
  }
  if (video !== 'mock' && video !== 'aws') {
    errors.push(`Invalid VIDEO_PROVIDER: ${video}`);
  }
  if (transcribe !== 'mock' && transcribe !== 'aws') {
    errors.push(`Invalid TRANSCRIBE_PROVIDER: ${transcribe}`);
  }
  if (analytics !== 'mock' && analytics !== 'aws') {
    errors.push(`Invalid ANALYTICS_PROVIDER: ${analytics}`);
  }

  return {
    valid: errors.length === 0,
    data:
      errors.length === 0
        ? {
            APP_MODE: appMode as 'development' | 'production',
            VIDEO_PROVIDER: video as 'mock' | 'aws',
            TRANSCRIBE_PROVIDER: transcribe as 'mock' | 'aws',
            ANALYTICS_PROVIDER: analytics as 'mock' | 'aws',
          }
        : undefined,
    errors,
  };
}
