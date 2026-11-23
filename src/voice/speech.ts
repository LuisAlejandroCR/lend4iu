// speech.ts: browser speechSynthesis wrapper (speakText) and the integer formatter used in spoken sentences.
// Shared by the voice session and the box narrator; no audio capture here.
import type { Lang } from '../ai/types.js';

export const SPEECH_TIMEOUT_MS = 30_000;

export interface SpeakOptions {
  /** Speak only with an on-device voice; resolve silently when none exists for the language. */
  readonly localOnly?: boolean;
}

export function spokenNumber(lang: Lang, value: number): string {
  return new Intl.NumberFormat(lang === 'es' ? 'es-CO' : 'en-US', { maximumFractionDigits: 0 }).format(value);
}

export function speakText(text: string, lang: Lang, signal: AbortSignal, opts: SpeakOptions = {}): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return Promise.resolve();
  const synth = window.speechSynthesis;
  const localVoice = synth.getVoices().find((voice) => voice.localService && voice.lang.startsWith(lang));
  if (opts.localOnly && !localVoice) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang === 'es' ? 'es-CO' : 'en-US';
    if (localVoice) utterance.voice = localVoice;
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      error ? reject(error) : resolve();
    };
    const abort = () => { synth.cancel(); finish(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { synth.cancel(); finish(new Error('speech_timeout')); }, SPEECH_TIMEOUT_MS);
    utterance.onend = () => finish();
    utterance.onerror = () => finish(new Error('speech_failed'));
    signal.addEventListener('abort', abort, { once: true });
    synth.speak(utterance);
  });
}
