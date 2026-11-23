// narrator.ts: one-line-at-a-time spoken narration; a new line cancels the one still playing.
// Speaking is injected so tests and the real speechSynthesis path share the same logic.
import type { Lang } from '../ai/types.js';
import type { SpeakOptions } from './speech.js';

export interface Narrator {
  /** Resolves when the line ends, is cut by a newer line or cancel(), or is skipped because narration is muted. */
  say(text: string, lang: Lang, opts?: SpeakOptions): Promise<void>;
  cancel(): void;
}

interface NarratorDeps {
  speak(text: string, lang: Lang, signal: AbortSignal, opts?: SpeakOptions): Promise<void>;
  isMuted(): boolean;
}

export function createNarrator({ speak, isMuted }: NarratorDeps): Narrator {
  let current: AbortController | null = null;
  const cancel = () => {
    current?.abort();
    current = null;
  };
  return {
    cancel,
    say(text, lang, opts) {
      if (isMuted()) return Promise.resolve();
      cancel();
      const own = new AbortController();
      current = own;
      return speak(text, lang, own.signal, opts).catch(() => undefined).finally(() => {
        if (current === own) current = null;
      });
    },
  };
}
