import { describe, expect, it, vi } from 'vitest';
import { pcmToWav } from '../../src/voice/browser.js';
import { ConfirmationGate, CONFIRMATION_TTL_MS, createVoiceConversation, voiceCommand } from '../../src/voice/session.js';
import { makeT } from '../../src/i18n/index.js';
import type { PhraseExtractor } from '../../src/ai/types.js';
import type { VoiceReview } from '../../src/voice/types.js';

const review = (fingerprint = 'draft-1'): VoiceReview => ({ fingerprint, customer: 'Rosa', kind: 'payment', amountCop: 5000, balanceCop: 7000, confirm: vi.fn(async () => 7000) });

describe('voice confirmation', () => {
  it('requires a readback and consumes each confirmation once', () => {
    const gate = new ConfirmationGate();
    expect(gate.take(review())).toBe(false);
    gate.arm(review());
    expect(gate.take(review())).toBe(true);
    expect(gate.take(review())).toBe(false);
  });
  it('rejects and consumes a confirmation for an edited or removed draft', () => {
    const gate = new ConfirmationGate();
    gate.arm(review());
    expect(gate.take(review('edited'))).toBe(false);
    expect(gate.take(review())).toBe(false);
    gate.arm(review());
    expect(gate.take(null)).toBe(false);
  });
  it('expires after thirty seconds', () => {
    let now = 0;
    const gate = new ConfirmationGate(() => now);
    gate.arm(review());
    now = CONFIRMATION_TTL_MS;
    expect(gate.take(review())).toBe(false);
  });
  it.each(['no confirmo', 'do not confirm', 'confirm later', 'sí', '', 'cancel the payment and confirm'])('does not authorize from %j', (text) => {
    expect(voiceCommand(text)).not.toBe('confirm');
  });
  it.each(['Confirmo.', '¡Sí, confirmo!', 'YES CONFIRM!'])('accepts an explicit command: %s', (text) => {
    expect(voiceCommand(text)).toBe('confirm');
  });
});

it('encodes bounded mono PCM as a real WAV file', () => {
  const clip = pcmToWav(new Float32Array([-2, 0, .5, 2]), 16000);
  const bytes = Uint8Array.from(atob(clip.data), (c) => c.charCodeAt(0));
  const data = new DataView(bytes.buffer);
  expect(clip.mimeType).toBe('audio/wav');
  expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
  expect(data.getUint32(24, true)).toBe(16000);
  expect(data.getUint32(40, true)).toBe(8);
  expect(data.getInt16(44, true)).toBe(-32768);
  expect(data.getInt16(50, true)).toBe(32767);
});

describe('voice conversation turns', () => {
  const audio = { mimeType: 'audio/wav' as const, data: 'UklGRg==' };
  function setup() {
    const spoken: string[] = [];
    const heard: string[] = [];
    let current: VoiceReview | null = null;
    const confirm = vi.fn(async () => 7000);
    const transcribe = vi.fn<NonNullable<PhraseExtractor['transcribe']>>(async () => ({ ok: true, text: heard.shift() ?? '' }));
    const extractor = { configured: true, transcribe } as unknown as PhraseExtractor;
    const propose = vi.fn(async (_text: string, amountOnly: boolean, _signal: AbortSignal) => {
      current = { ...review(amountOnly ? 'fp-corrected' : 'fp-1'), amountCop: amountOnly ? 6000 : 12000, kind: 'charge', confirm };
    });
    const cancel = vi.fn(() => { current = null; });
    const stop = vi.fn();
    const conversation = createVoiceConversation({
      session: { speak: async (text) => { spoken.push(text); } },
      extractor, lang: 'es', t: makeT('es'), getReview: () => current, propose, cancel, stop,
      phase: () => undefined, transcript: () => undefined,
    });
    const say = async (text: string) => { heard.push(text); await conversation.turn(audio, new AbortController().signal); };
    return { conversation, say, spoken, confirm, transcribe, propose, cancel, stop };
  }

  it('reads the entry back first and saves once only after readback and confirmo', async () => {
    const h = setup();
    await h.say('fíele doce mil a Rosa');
    expect(h.spoken.at(-1)).toContain('Fiado de 12.000 pesos para Rosa');
    await h.say('confirmo');
    expect(h.confirm).toHaveBeenCalledTimes(1);
    expect(h.spoken.at(-1)).toBe('Movimiento guardado. Rosa queda debiendo 7.000 pesos.');
    await h.say('confirmo');
    expect(h.confirm).toHaveBeenCalledTimes(1);
  });

  it('confirmo without a readback only reads back', async () => {
    const h = setup();
    await h.propose('x', false, new AbortController().signal);
    await h.say('confirmo');
    expect(h.confirm).not.toHaveBeenCalled();
    expect(h.spoken.at(-1)).toContain('Para guardar, di confirmo');
  });

  it('a correction needs a new readback before it can be confirmed', async () => {
    const h = setup();
    await h.say('fíele doce mil a Rosa');
    await h.say('corrige el monto');
    await h.say('confirmo');
    expect(h.confirm).not.toHaveBeenCalled();
    await h.say('seis mil');
    expect(h.propose).toHaveBeenLastCalledWith('seis mil', true, expect.anything());
    expect(h.spoken.at(-1)).toContain('6.000 pesos');
    await h.say('confirmo');
    expect(h.confirm).toHaveBeenCalledTimes(1);
  });

  it('cancel never saves and a later confirmo has nothing to save', async () => {
    const h = setup();
    await h.say('fíele doce mil a Rosa');
    await h.say('cancela');
    expect(h.cancel).toHaveBeenCalled();
    await h.say('confirmo');
    expect(h.confirm).not.toHaveBeenCalled();
  });

  it('null audio speaks the hold hint and transcribes nothing', async () => {
    const h = setup();
    await h.conversation.turn(null, new AbortController().signal);
    expect(h.spoken).toEqual(['Mantén apretado el botón mientras hablas.']);
    expect(h.transcribe).not.toHaveBeenCalled();
  });

  it('stop asks the owner to end the session', async () => {
    const h = setup();
    await h.say('para');
    expect(h.stop).toHaveBeenCalledTimes(1);
  });

  it('ignores a transcript that arrives after the turn was aborted', async () => {
    const h = setup();
    const abort = new AbortController();
    h.transcribe.mockImplementationOnce(async () => { abort.abort(); return { ok: true, text: 'fíele doce mil a Rosa' }; });
    await expect(h.conversation.turn(audio, abort.signal)).rejects.toBeTruthy();
    expect(h.propose).not.toHaveBeenCalled();
  });
});
