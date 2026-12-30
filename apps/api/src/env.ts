export interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<{ text?: string }>;
}

export interface Env {
  DB: D1Database;
  AI?: WorkersAiBinding;
  JWT_SECRET: string;
  INVITE_CODE?: string;
  ALLOW_REGISTRATION?: string;
  JWT_TTL_SECONDS?: string;
  REFRESH_TTL_SECONDS?: string;
  CORS_ORIGIN?: string;
  DEFAULT_TIMEZONE_OFFSET_MINUTES?: string;
  /** 可选服务端语音中转配置（如硅基流动/自建 Whisper） */
  VOICE_API_URL?: string;
  VOICE_API_KEY?: string;
  VOICE_MODEL?: string;
  /** 可选自定义 fetch，便于测试环境拦截 */
  __fetch?: typeof fetch;
}

export interface AppVariables {
  userId: string;
  userEmail: string;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };

function parseIntEnv(raw: string | undefined, fallback: number, min?: number): number {
  const n = Number.parseInt(raw ?? String(fallback), 10);
  return Number.isFinite(n) && (min === undefined || n >= min) ? n : fallback;
}

export function getJwtSecret(env: Env): string {
  if (!env.JWT_SECRET || env.JWT_SECRET.trim().length < 16) {
    throw new Error('JWT_SECRET must be configured with at least 16 characters');
  }
  return env.JWT_SECRET;
}

export const getJwtTtlSeconds = (env: Env): number => parseIntEnv(env.JWT_TTL_SECONDS, 3600, 60);
export const getRefreshTtlSeconds = (env: Env): number => parseIntEnv(env.REFRESH_TTL_SECONDS, 2592000, 300);
export const isRegistrationAllowed = (env: Env): boolean => (env.ALLOW_REGISTRATION ?? 'true').toLowerCase() !== 'false';
export const getTimezoneOffsetMinutes = (env: Env): number => parseIntEnv(env.DEFAULT_TIMEZONE_OFFSET_MINUTES, -480);
