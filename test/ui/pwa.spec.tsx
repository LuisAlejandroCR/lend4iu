// @vitest-environment jsdom
// pwa.spec.tsx: offline indicator follows online/offline events; service worker registration is prod-only.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import { registerServiceWorker } from '../../src/ui/pwa.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const extractor = {
  configured: false,
  deviceStatus: async () => 'unknown' as const,
  prepareDevice: async () => 'unknown' as const,
  extract: async () => ({ ok: false as const, error: 'not_configured' as const }),
};

describe('offline indicator', () => {
  it('shows only while offline', async () => {
    render(<App store={createMemoryStore()} extractor={extractor} lang="es" />);
    const notice = screen.getByTestId('offline-notice');
    expect(notice.hidden).toBe(true);
    const onLine = vi.spyOn(navigator, 'onLine', 'get');
    onLine.mockReturnValue(false);
    await act(async () => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByTestId('offline-notice').hidden).toBe(false);
    expect(screen.getByTestId('offline-notice').textContent).toBe('Sin conexión: puedes anotar a mano');
    onLine.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByTestId('offline-notice').hidden).toBe(true);
  });
});

describe('registerServiceWorker', () => {
  const win = () => ({ addEventListener: vi.fn() });

  it('is skipped when not a production build', () => {
    const register = vi.fn(async () => undefined);
    expect(registerServiceWorker({ prod: false, nav: { serviceWorker: { register } }, win: win(), loaded: true })).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it('is skipped without service worker support', () => {
    expect(registerServiceWorker({ prod: true, nav: {}, win: win(), loaded: true })).toBe(false);
  });

  it('registers /sw.js after load in production, and swallows failures', async () => {
    const register = vi.fn(async () => {
      throw new Error('nope');
    });
    const w = win();
    expect(registerServiceWorker({ prod: true, nav: { serviceWorker: { register } }, win: w, loaded: false })).toBe(true);
    expect(register).not.toHaveBeenCalled();
    w.addEventListener.mock.calls[0]?.[1]();
    expect(register).toHaveBeenCalledWith('/sw.js');
    await Promise.resolve();
  });
});
