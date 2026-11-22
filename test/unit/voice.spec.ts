import { describe, expect, it, vi } from 'vitest';
import { pcmToWav } from '../../src/voice/browser.js';
import { ConfirmationGate, CONFIRMATION_TTL_MS, voiceCommand } from '../../src/voice/session.js';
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
