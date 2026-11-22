// Turn-taking, explicit confirmation and persistence are separate from transcription.
import type { PhraseExtractor, Lang } from '../ai/types.js';
import type { T } from '../i18n/index.js';
import type { VoiceReview, VoiceSession } from './types.js';

export type VoicePhase = 'starting' | 'listening' | 'thinking' | 'speaking' | 'confirming' | 'saving';
export const CONFIRMATION_TTL_MS = 30_000;

export class ConfirmationGate {
  private pending: { fingerprint: string; expires: number } | null = null;
  constructor(private readonly now: () => number = Date.now) {}
  arm(review: VoiceReview) { this.pending = { fingerprint: review.fingerprint, expires: this.now() + CONFIRMATION_TTL_MS }; }
  clear() { this.pending = null; }
  take(review: VoiceReview | null): boolean {
    const pending = this.pending;
    this.clear();
    return !!pending && !!review && pending.fingerprint === review.fingerprint && this.now() < pending.expires;
  }
}

export function voiceCommand(text: string): 'confirm' | 'cancel' | 'repeat' | 'correct' | 'stop' | 'entry' {
  const command = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[.,!?¿¡“”"']/g, '').trim().replace(/\s+/g, ' ');
  if (['confirmo', 'si confirmo', 'confirm', 'yes confirm'].includes(command)) return 'confirm';
  if (['cancela', 'cancelar', 'cancel'].includes(command)) return 'cancel';
  if (['repite', 'repetir', 'repeat'].includes(command)) return 'repeat';
  if (['corrige el monto', 'cambia el monto', 'change the amount', 'correct the amount'].includes(command)) return 'correct';
  if (['para', 'detener', 'terminar', 'stop', 'stop listening'].includes(command)) return 'stop';
  return 'entry';
}

interface SessionOptions {
  session: VoiceSession;
  extractor: PhraseExtractor;
  lang: Lang;
  t: T;
  signal: AbortSignal;
  getReview(): VoiceReview | null;
  propose(text: string, amountOnly: boolean, signal: AbortSignal): Promise<void>;
  cancel(): void;
  phase(phase: VoicePhase): void;
  transcript(text: string): void;
}

export async function runVoiceSession(options: SessionOptions): Promise<void> {
  const { session, extractor, lang, t, signal } = options;
  const gate = new ConfirmationGate();
  const number = (value: number) => new Intl.NumberFormat(lang === 'es' ? 'es-CO' : 'en-US', { maximumFractionDigits: 0 }).format(value);
  const speak = async (text: string) => {
    options.phase('speaking');
    await session.speak(text, lang, signal);
    // Stop speech before reopening input; never capture the app's own readback as a command.
    await new Promise((resolve) => setTimeout(resolve, 250));
    signal.throwIfAborted();
  };
  async function readback() {
    gate.clear();
    const review = options.getReview();
    if (!review) { await speak(t('voiceNeedsDetails')); return; }
    await speak(t('voiceReadback', {
      kind: t(review.kind === 'charge' ? 'kindCharge' : 'kindPayment'),
      name: review.customer, amount: number(review.amountCop), balance: number(review.balanceCop),
    }));
    // Edits during readback invalidate it; the amount heard must match the amount saved.
    if (options.getReview()?.fingerprint === review.fingerprint) gate.arm(review);
  }

  if (!extractor.transcribe) throw new Error('voice_not_configured');
  let correcting = false;
  if (options.getReview()) await readback();
  else await speak(t('voiceWelcome'));

  while (!signal.aborted) {
    options.phase(options.getReview() && !correcting ? 'confirming' : 'listening');
    const audio = await session.listen(signal);
    signal.throwIfAborted();
    if (!audio) { gate.clear(); await speak(t('voiceQuiet')); return; }
    options.phase('thinking');
    const result = await extractor.transcribe({ audio, lang, book: 'demo', signal });
    signal.throwIfAborted();
    if (!result.ok) { gate.clear(); throw new Error('transcription_failed'); }
    options.transcript(result.text);
    const command = voiceCommand(result.text);
    if (command === 'stop') { gate.clear(); return; }
    if (command === 'cancel') {
      gate.clear(); correcting = false; options.cancel(); await speak(t('voiceCancelled')); continue;
    }
    if (command === 'repeat') { await readback(); continue; }
    if (command === 'correct') {
      gate.clear();
      if (!options.getReview()) { await speak(t('voiceNeedsDetails')); continue; }
      correcting = true; await speak(t('voiceAmountPrompt')); continue;
    }
    if (command === 'confirm') {
      const review = options.getReview();
      if (!gate.take(review) || !review || correcting) { await readback(); continue; }
      signal.throwIfAborted();
      options.phase('saving');
      const saved = await review.confirm();
      signal.throwIfAborted();
      if (saved === null) { await speak(t('voiceSaveFailed')); continue; }
      await speak(t('voiceSaved', { name: review.customer, balance: number(saved) }));
      continue;
    }
    gate.clear();
    await options.propose(result.text, correcting, signal);
    signal.throwIfAborted();
    correcting = false;
    await readback();
  }
}
