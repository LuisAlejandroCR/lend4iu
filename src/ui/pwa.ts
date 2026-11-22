// pwa.ts: registers the offline backup service worker, only in production builds and only after page load.
// Never runs in dev or tests, and failures are swallowed so the main flow is unaffected.

export interface PwaEnv {
  readonly prod: boolean;
  readonly nav: { readonly serviceWorker?: { register(url: string): Promise<unknown> } };
  readonly win: { addEventListener(type: 'load', listener: () => void): void };
  readonly loaded: boolean;
}

/** Returns true when a registration was scheduled. */
export function registerServiceWorker(env: PwaEnv): boolean {
  if (!env.prod || !env.nav.serviceWorker) return false;
  const register = () => {
    env.nav.serviceWorker?.register('/sw.js').catch(() => undefined);
  };
  if (env.loaded) register();
  else env.win.addEventListener('load', register);
  return true;
}
