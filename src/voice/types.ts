import type { AudioClip, Lang } from '../ai/types.js';
import type { MovementKind } from '../ledger/ledger.js';

export interface VoiceReview {
  readonly fingerprint: string;
  readonly customer: string;
  readonly kind: MovementKind;
  readonly amountCop: number;
  readonly balanceCop: number;
  /** Returns the persisted balance, or null when saving failed. */
  confirm(): Promise<number | null>;
}

export interface VoiceSession {
  /**
   * Records one utterance. Resolves null when no speech was heard. Without `release` the recording ends on
   * trailing silence; with `release` (push-to-talk) it ends when that promise resolves and never on silence.
   * Either way a hard cap applies. Aborting `signal` rejects with an AbortError.
   */
  listen(signal: AbortSignal, release?: Promise<void>): Promise<AudioClip | null>;
  speak(text: string, lang: Lang, signal: AbortSignal): Promise<void>;
  close(): void;
}

export interface VoicePlatform {
  supported(): boolean;
  open(signal: AbortSignal): Promise<VoiceSession>;
}
