// @vitest-environment jsdom
// extract.spec.tsx: translated extract errors, busy state with 5 s hint, and manual click aborting the extract.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import type { ExtractErrorCode, ExtractResult, PhraseExtractor } from '../../src/ai/types.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const rosa = { id: 'rosa', alias: 'Rosa' };

function extractorWith(extract: PhraseExtractor['extract']): PhraseExtractor {
  return { configured: true, deviceStatus: async () => 'available', prepareDevice: async () => 'available', extract };
}

const CODES: ExtractErrorCode[] = [
  'not_configured',
  'offline',
  'device_model_unavailable',
  'quota_or_permission',
  'timeout',
  'bad_output',
  'unknown',
];

describe('extract errors', () => {
  it.each(CODES)('%s shows translated text, never the raw code, and opens manual entry', async (code) => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={extractorWith(async () => ({ ok: false, error: code }))} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'hola' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await screen.findByTestId('draft-amount');
    const text = screen.getByTestId('save-status').textContent ?? '';
    expect(text).toMatch(/mano/);
    expect(text).not.toContain(code);
    expect(text).not.toContain('_');
  });

  it('shows English text in English', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={extractorWith(async () => ({ ok: false, error: 'timeout' }))} lang="en" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'hi' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await waitFor(() => expect(screen.getByTestId('save-status').textContent).toBe('AI took too long. Enter it by hand or try again.'));
  });
});

describe('busy state', () => {
  it('disables Proponer, sets aria-busy and shows the hint after 5 s', async () => {
    vi.useFakeTimers();
    const store = createMemoryStore({ customers: [rosa] });
    const extractor = extractorWith(() => new Promise<ExtractResult>(() => {}));
    render(<App store={store} extractor={extractor} lang="es" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'hola' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const button = screen.getByTestId('propose-btn') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toBe('Leyendo…');
    expect(screen.queryByTestId('slow-hint')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.getByTestId('slow-hint').textContent).toBe('La primera vez puede tardar unos segundos');
    expect((screen.getByTestId('manual-btn') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('manual click during extraction', () => {
  it('aborts the extract, opens manual entry and ignores the late result', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    let signal: AbortSignal | undefined;
    let resolve: (r: ExtractResult) => void = () => {};
    const extractor = extractorWith((req) => {
      signal = req.signal;
      return new Promise<ExtractResult>((r) => {
        resolve = r;
      });
    });
    render(<App store={store} extractor={extractor} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.input(screen.getByTestId('capture-input'), { target: { value: 'hola' } });
    fireEvent.click(screen.getByTestId('propose-btn'));
    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(screen.getByTestId('manual-btn'));
    await screen.findByTestId('draft-amount');
    expect(signal?.aborted).toBe(true);
    resolve({ ok: false, error: 'timeout' });
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.getByTestId('save-status').textContent).toBe('');
    expect(screen.getByTestId('origin-badge').textContent).toBe('Manual');
    expect((screen.getByTestId('propose-btn') as HTMLButtonElement).getAttribute('aria-busy')).toBe('false');
  });
});
