// index.ts: public entry of the AI module. selectExtractor() returns the Firebase extractor, or the
// rule-based fake only in dev builds with ?ai=fake; production builds cannot activate the fake.

import { createFakeExtractor } from './fake.js';
import { createPhraseExtractor } from './firebase.js';
import type { PhraseExtractor } from './types.js';

export type * from './types.js';
export { createPhraseExtractor };

export function selectExtractor(): PhraseExtractor {
  if (import.meta.env.DEV && new URLSearchParams(globalThis.location?.search ?? '').get('ai') === 'fake') {
    return createFakeExtractor();
  }
  return createPhraseExtractor();
}
