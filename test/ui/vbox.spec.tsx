// @vitest-environment jsdom
// vbox.spec.tsx: the on-screen virtual box inside App — same useBox flow as the hardware, labelled as a simulation,
// one save per confirm, removable, and the private book never records or sends audio.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { App } from '../../src/ui/App.js';
import { createMemoryStore } from '../../src/ui/testing/memoryStore.js';
import { VirtualBox, type AudioContextLike } from '../../src/device/virtualBox.js';
import type { PhraseExtractor, TranscribeRequest } from '../../src/ai/types.js';

afterEach(() => cleanup());

const rosa = { id: 'rosa', alias: 'Rosa' };
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');

type Process = (e: { inputBuffer: { getChannelData(c: number): Float32Array } }) => void;

function fakeMic() {
  let process: Process | null = null;
  const ctx: AudioContextLike = {
    sampleRate: 16000,
    destination: {},
    createMediaStreamSource: () => ({ connect: () => undefined, disconnect: () => undefined }),
    createScriptProcessor: () => ({
      connect: () => undefined,
      disconnect: () => undefined,
      set onaudioprocess(fn: Process | null) {
        process = fn;
      },
      get onaudioprocess() {
        return process;
      },
    }),
    close: async () => undefined,
  };
  const getUserMedia = vi.fn(async (_c: { audio: object }) => ({ getTracks: () => [{ stop: () => undefined }] }));
  return {
    getUserMedia,
    createAudioContext: () => ctx,
    speak: () => {
      const data = new Float32Array(16000).fill(0.2);
      process?.({ inputBuffer: { getChannelData: () => data } });
    },
  };
}

function extractor(transcribe = vi.fn(async (_r: TranscribeRequest) => ({ ok: true as const, text: 'fíele doce mil a Rosa' }))): PhraseExtractor {
  return {
    configured: true,
    deviceStatus: async () => 'available',
    prepareDevice: async () => 'available',
    extract: async () => ({ ok: true, raw: { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 }, origin: 'in_cloud', latencyMs: 1 }),
    transcribe,
  };
}

const screenText = () => screen.getByTestId('box-screen').getAttribute('aria-label') ?? '';

describe('virtual box in the app', () => {
  it('activate shows the labelled screen and button; short presses talk, stop and confirm exactly once', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const mic = fakeMic();
    const transcribe = vi.fn(async (_r: TranscribeRequest) => ({ ok: true as const, text: 'fíele doce mil a Rosa' }));
    render(<App store={store} extractor={extractor(transcribe)} makeVirtualBox={() => new VirtualBox(mic)} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    expect(screen.queryByTestId('box-screen')).toBeNull();
    fireEvent.click(screen.getByTestId('vbox-toggle'));
    await screen.findByTestId('box-screen');
    expect(screen.getByTestId('vbox-caption').textContent).toBe('Cajita virtual · simulación');
    await waitFor(() => expect(screenText()).toContain('Lista'));

    fireEvent.click(screen.getByTestId('vbox-button'));
    await waitFor(() => expect(screenText()).toContain('Escuchando'));
    await waitFor(() => expect(mic.getUserMedia).toHaveBeenCalledTimes(1));
    await act(async () => {
      mic.speak();
    });
    fireEvent.click(screen.getByTestId('vbox-button'));
    await screen.findByTestId('save-btn');
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe.mock.calls[0]?.[0].audio.mimeType).toBe('audio/wav');
    await waitFor(() => expect(screenText()).toContain('¿Lo anoto?'));

    fireEvent.click(screen.getByTestId('vbox-button'));
    fireEvent.click(screen.getByTestId('vbox-button'));
    await waitFor(() => expect(norm(screen.getByTestId('balance-rosa').textContent)).toBe('$ 12.000'));
    expect(store.confirmCalls).toHaveLength(1);
  });

  it('a denied microphone shows the not-understood card', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    const mic = fakeMic();
    mic.getUserMedia.mockRejectedValueOnce(new Error('NotAllowedError'));
    render(<App store={store} extractor={extractor()} makeVirtualBox={() => new VirtualBox(mic)} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('vbox-toggle'));
    await screen.findByTestId('vbox-button');
    fireEvent.click(screen.getByTestId('vbox-button'));
    await waitFor(() => expect(screenText()).toContain('No te entendí'));
  });

  it('Apagar removes the virtual box and restores the activate option', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={extractor()} makeVirtualBox={() => new VirtualBox(fakeMic())} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('vbox-toggle'));
    await screen.findByTestId('vbox');
    expect(screen.getByTestId('vbox-toggle').textContent).toBe('Apagar cajita virtual');
    fireEvent.click(screen.getByTestId('vbox-toggle'));
    await waitFor(() => expect(screen.queryByTestId('vbox')).toBeNull());
    expect(screen.queryByTestId('box-screen')).toBeNull();
    expect(screen.getByTestId('vbox-toggle').textContent).toBe('Activar cajita virtual');
  });

  it('English labels', async () => {
    const store = createMemoryStore({ customers: [rosa] });
    render(<App store={store} extractor={extractor()} makeVirtualBox={() => new VirtualBox(fakeMic())} lang="en" />);
    await screen.findByTestId('customer-row-rosa');
    expect(screen.getByTestId('vbox-toggle').textContent).toBe('Try the virtual box');
    fireEvent.click(screen.getByTestId('vbox-toggle'));
    expect((await screen.findByTestId('vbox-caption')).textContent).toBe('Virtual box · simulation');
  });

  it('private book: the button never records and shows the cloud refusal', async () => {
    const store = createMemoryStore({ book: 'private', customers: [rosa] });
    const mic = fakeMic();
    const transcribe = vi.fn(async (_r: TranscribeRequest) => ({ ok: true as const, text: 'x' }));
    render(<App store={store} extractor={extractor(transcribe)} makeVirtualBox={() => new VirtualBox(mic)} lang="es" />);
    await screen.findByTestId('customer-row-rosa');
    fireEvent.click(screen.getByTestId('vbox-toggle'));
    await screen.findByTestId('vbox-button');
    fireEvent.click(screen.getByTestId('vbox-button'));
    await waitFor(() => expect(screenText()).toContain('Libreta privada'));
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });
});
