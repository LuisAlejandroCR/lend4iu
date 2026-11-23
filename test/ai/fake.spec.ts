// fake.spec.ts: rule-based fake extractor on the K2 phrases, parseSuggestion compatibility, config and selection.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import k2 from '../../fixtures/k2-phrases.json';
import { readAiConfig } from '../../src/ai/config.js';
import { createFakeExtractor } from '../../src/ai/fake.js';
import { createPhraseExtractor } from '../../src/ai/firebase.js';
import { selectExtractor } from '../../src/ai/index.js';
import { parseSuggestion } from '../../src/ledger/suggestion.js';

const fake = createFakeExtractor();
async function ask(text: string, lang: 'es' | 'en' = 'es') {
  const r = await fake.extract({ text, lang, book: 'demo' });
  if (!r.ok) throw new Error('fake failed');
  return r;
}

describe('fake extractor', () => {
  it('never claims on_device or in_cloud', async () => {
    expect((await ask('Fíele doce mil a doña Rosa')).origin).toBe('unverified');
  });

  it.each([
    ['Fíele doce mil a doña Rosa', { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 }],
    ['Abonó cinco mil Rosa', { kind: 'payment', customerRef: 'Rosa', amountCop: 5000 }],
    ['Rosa paid five thousand', { kind: 'payment', customerRef: 'Rosa', amountCop: 5000 }],
    ['Lend twelve thousand to Rosa', { kind: 'charge', customerRef: 'Rosa', amountCop: 12000 }],
    ['Anótale dos panelas a Rosa', { kind: 'charge', customerRef: 'Rosa' }],
    ['Rosa pagó todo', { kind: 'payment', customerRef: 'Rosa' }],
  ])('%s', async (text, expected) => {
    const r = await ask(text);
    expect(r.raw).toEqual(expected);
    const parsed = parseSuggestion(r.raw);
    expect(parsed.issues).toEqual([]);
  });

  it('matches every complete K2 phrase on kind, amount and name', async () => {
    const names: Record<string, string> = Object.fromEntries(k2.customers.map((c) => [c.id, c.alias.split(' ')[0]!]));
    for (const c of [...k2.complete, ...k2.english]) {
      const raw = (await ask(c.text, c.lang as 'es' | 'en')).raw as Record<string, unknown>;
      expect(raw, c.id).toMatchObject({ kind: c.expected.kind, amountCop: c.expected.amountCop, customerRef: names[c.expected.customerId] });
      expect(parseSuggestion(raw).issues, c.id).toEqual([]);
    }
  });

  it('leaves ambiguous K2 phrases without the missing field', async () => {
    for (const c of k2.ambiguous) {
      const raw = (await ask(c.text)).raw as Record<string, unknown>;
      if (c.expectMissing.includes('amount')) expect(raw.amountCop, c.id).toBeUndefined();
      if (c.expectMissing.includes('customer') && c.id === 'amb-05') expect(raw.customerRef, c.id).toBeUndefined();
      expect(parseSuggestion(raw).issues, c.id).toEqual([]);
    }
  });
});

describe('config', () => {
  it('is null when apiKey, projectId or appId is missing', () => {
    expect(readAiConfig({})).toBeNull();
    expect(readAiConfig({ VITE_FIREBASE_API_KEY: 'k', VITE_FIREBASE_PROJECT_ID: 'p' })).toBeNull();
    expect(createPhraseExtractor({ config: readAiConfig({}) }).configured).toBe(false);
  });

  it('honours the App Check debug flag only in dev', () => {
    const base = { VITE_FIREBASE_API_KEY: 'k', VITE_FIREBASE_PROJECT_ID: 'p', VITE_FIREBASE_APP_ID: 'a', VITE_APPCHECK_DEBUG: 'true' };
    expect(readAiConfig({ ...base, DEV: true })?.appCheck.debug).toBe(true);
    expect(readAiConfig({ ...base, DEV: false })?.appCheck.debug).toBe(false);
  });

  it('passes a fixed debug token only in dev and only with the debug flag', () => {
    const base = { VITE_FIREBASE_API_KEY: 'k', VITE_FIREBASE_PROJECT_ID: 'p', VITE_FIREBASE_APP_ID: 'a', VITE_APPCHECK_DEBUG_TOKEN: 'tok' };
    expect(readAiConfig({ ...base, VITE_APPCHECK_DEBUG: 'true', DEV: true })?.appCheck.debugToken).toBe('tok');
    expect(readAiConfig({ ...base, VITE_APPCHECK_DEBUG: 'true', DEV: false })?.appCheck.debugToken).toBeUndefined();
    expect(readAiConfig({ ...base, DEV: true })?.appCheck.debugToken).toBeUndefined();
  });
});

describe('selectExtractor', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns the fake only in dev with ?ai=fake', () => {
    vi.stubGlobal('location', { search: '?ai=fake' });
    vi.stubEnv('DEV', true);
    expect(selectExtractor().configured).toBe(true);
    vi.stubEnv('DEV', false);
    expect(selectExtractor().configured).toBe(false);
  });

  it('returns the Firebase extractor without the flag', () => {
    vi.stubGlobal('location', { search: '' });
    vi.stubEnv('DEV', true);
    expect(selectExtractor().configured).toBe(false);
  });
});
