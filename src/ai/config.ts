// config.ts: reads the public Firebase web config and App Check settings from Vite env vars.
// Returns null when apiKey, projectId or appId is missing so the app runs manual-only.

export interface FirebaseWebConfig {
  readonly apiKey: string;
  readonly projectId: string;
  readonly appId: string;
  readonly authDomain?: string;
}

export interface AppCheckSettings {
  readonly siteKey?: string;
  /** Debug provider: honoured only in dev builds. */
  readonly debug: boolean;
  /** Fixed debug token registered in the console; read from .env.development.local, dev only. */
  readonly debugToken?: string;
}

export interface AiConfig {
  readonly firebase: FirebaseWebConfig;
  readonly appCheck: AppCheckSettings;
}

type Env = Readonly<Record<string, unknown>>;

function str(env: Env, key: string): string | undefined {
  const value = env[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export function readAiConfig(env: Env = import.meta.env as unknown as Env): AiConfig | null {
  const apiKey = str(env, 'VITE_FIREBASE_API_KEY');
  const projectId = str(env, 'VITE_FIREBASE_PROJECT_ID');
  const appId = str(env, 'VITE_FIREBASE_APP_ID');
  if (!apiKey || !projectId || !appId) return null;
  const authDomain = str(env, 'VITE_FIREBASE_AUTH_DOMAIN');
  const siteKey = str(env, 'VITE_RECAPTCHA_ENTERPRISE_SITE_KEY');
  const debug = env.VITE_APPCHECK_DEBUG === 'true' && env.DEV === true;
  const debugToken = debug ? str(env, 'VITE_APPCHECK_DEBUG_TOKEN') : undefined;
  return {
    firebase: { apiKey, projectId, appId, ...(authDomain ? { authDomain } : {}) },
    appCheck: {
      ...(siteKey ? { siteKey } : {}),
      debug,
      ...(debugToken ? { debugToken } : {}),
    },
  };
}
