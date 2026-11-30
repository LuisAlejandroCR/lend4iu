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
  /** Resolves null after silence. No audio is submitted in that case. */
  listen(signal: AbortSignal): Promise<AudioClip | null>;
  /** Ends the turn being recorded right now and submits it; no-op when not recording. */
  endTurn?(): void;
  speak(text: string, lang: Lang, signal: AbortSignal): Promise<void>;
  close(): void;
}

export interface VoicePlatform {
  supported(): boolean;
  open(signal: AbortSignal): Promise<VoiceSession>;
}
