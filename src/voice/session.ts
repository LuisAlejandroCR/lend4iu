// session.ts: confirmation gate, spoken commands and the per-utterance conversation logic (one turn per press).
// Turn-taking, explicit confirmation and persistence are separate from transcription.
import type { AudioClip, PhraseExtractor, Lang } from '../ai/types.js';
import type { T } from '../i18n/index.js';
import { spokenNumber } from './speech.js';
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

interface ConversationOptions {
  session: Pick<VoiceSession, 'speak'>;
  extractor: PhraseExtractor;
  lang: Lang;
  t: T;
  getReview(): VoiceReview | null;
  propose(text: string, amountOnly: boolean, signal: AbortSignal): Promise<void>;
  cancel(): void;
  phase(phase: VoicePhase | null): void;
  transcript(text: string): void;
  /** The user asked to stop talking to the app (command "stop"). */
  stop(): void;
  /** Notebook customer names, sent as spelling hints with the audio. */
  customers?(): readonly string[];
}

export interface VoiceConversation {
  /** Handles one utterance. A null clip means nothing usable was recorded: nothing is transcribed or saved. */
  turn(audio: AudioClip | null, signal: AbortSignal): Promise<void>;
}

export function createVoiceConversation(options: ConversationOptions): VoiceConversation {
  const { session, extractor, lang, t } = options;
  const gate = new ConfirmationGate();
  let correcting = false;
  const number = (value: number) => spokenNumber(lang, value);

  async function say(text: string, signal: AbortSignal) {
    options.phase('speaking');
    await session.speak(text, lang, signal);
    signal.throwIfAborted();
  }

  async function readback(signal: AbortSignal) {
    const speak = (text: string) => say(text, signal);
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

  async function handle(audio: AudioClip | null, signal: AbortSignal) {
    const speak = (text: string) => say(text, signal);
    if (!audio) { await speak(t('voiceHoldHint')); return; }
    if (!extractor.transcribe) throw new Error('voice_not_configured');
    options.phase('thinking');
    const result = await extractor.transcribe({ audio, lang, book: 'demo', signal, customers: options.customers?.() ?? [] });
    signal.throwIfAborted();
    if (!result.ok) { gate.clear(); throw new Error('transcription_failed'); }
    options.transcript(result.text);
    const command = voiceCommand(result.text);
    if (command === 'stop') { gate.clear(); correcting = false; options.stop(); return; }
    if (command === 'cancel') { gate.clear(); correcting = false; options.cancel(); await speak(t('voiceCancelled')); return; }
    if (command === 'repeat') { await readback(signal); return; }
    if (command === 'correct') {
      gate.clear();
      if (!options.getReview()) { await speak(t('voiceNeedsDetails')); return; }
      correcting = true; await speak(t('voiceAmountPrompt')); return;
    }
    if (command === 'confirm') {
      const review = options.getReview();
      if (!gate.take(review) || !review || correcting) { await readback(signal); return; }
      signal.throwIfAborted();
      options.phase('saving');
      const saved = await review.confirm();
      signal.throwIfAborted();
      if (saved === null) { await speak(t('voiceSaveFailed')); return; }
      await speak(t('voiceSaved', { name: review.customer, balance: number(saved) }));
      return;
    }
    gate.clear();
    await options.propose(result.text, correcting, signal);
    signal.throwIfAborted();
    correcting = false;
    await readback(signal);
  }

  return {
    async turn(audio, signal) {
      await handle(audio, signal);
      signal.throwIfAborted();
      options.phase(options.getReview() && !correcting ? 'confirming' : null);
    },
  };
}
