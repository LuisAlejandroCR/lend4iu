// index.ts: tiny t() helper over the typed es/en dictionaries, plus saved-language persistence.
// Not a framework: just key lookup and {placeholder} substitution.

import { es, type MessageKey } from './es.js';
import { en } from './en.js';

export type Lang = 'es' | 'en';
export type { MessageKey };
export type Params = Readonly<Record<string, string | number>>;
export type T = (key: MessageKey, params?: Params) => string;

const dictionaries: Record<Lang, Record<MessageKey, string>> = { es, en };

export function makeT(lang: Lang): T {
  return (key, params) =>
    dictionaries[lang][key].replace(/\{(\w+)\}/g, (whole, name: string) =>
      params && name in params ? String(params[name]) : whole,
    );
}

const STORAGE_KEY = 'lend4iu.lang';

export function loadLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'en' || saved === 'es' ? saved : 'es';
  } catch {
    return 'es';
  }
}

export function saveLang(lang: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // storage blocked: the choice just does not persist
  }
}
