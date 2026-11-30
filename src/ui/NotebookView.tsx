// NotebookView.tsx: "the living notebook" — the shop's credit notebook in CSS 3D perspective, one page per customer.
// Saved lines are ink; an open draft is pencil and never moves the framed balance (balanceOf computes it).
// Visual convention only: handwriting, tilt and the hummingbird are style; amounts, order and reversals are data.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { balanceOf, lastReversibleMovement, type LedgerState, type Movement, type MovementKind } from '../ledger/ledger.js';
import type { T } from '../i18n/index.js';
import type { DraftOrigin } from './ReviewForm.js';
import { formatCop } from './format.js';

export interface NotebookDraft {
  readonly customerId: string;
  readonly kind: MovementKind | '';
  readonly amountCop: number | null;
  readonly origin: DraftOrigin;
}

interface Props {
  readonly ledger: LedgerState;
  readonly customerId: string | null;
  readonly draft: NotebookDraft | null;
  readonly t: T;
  readonly lang: string;
  /** Resets what counts as "saved in this session" when the book changes. */
  readonly book?: string;
  readonly onSelect: (id: string) => void;
  readonly onReverse: (target: Movement) => void;
  readonly onNew: () => void;
  /** Floating card over the right page (the review form while a draft is open). */
  readonly floating?: ComponentChildren;
  /** One input bar under the book: voice, typed phrase, manual entry. */
  readonly dock?: ComponentChildren;
  /** Small print under the dock: examples, AI status, privacy notice. */
  readonly dockNotes?: ComponentChildren;
  /** Shown next to the book (the connected USB box's screen). */
  readonly beside?: ComponentChildren;
}

/** Blurred shop photos in public/notebook; one per customer page, cross-faded. */
const PLATE_COUNT = 4;
/** Lines written on the page; the full history lives in the CSV export. */
export const PAGE_LINES = 5;

export type LineFilter = 'all' | 'charge' | 'payment' | 'reversal';
const FILTERS: readonly LineFilter[] = ['all', 'charge', 'payment', 'reversal'];
const FILTER_KEY = { all: 'filterAll', charge: 'filterCharge', payment: 'filterPayment', reversal: 'filterReversal' } as const;

const ORIGIN_KEY = {
  on_device: 'originOn_device',
  in_cloud: 'originIn_cloud',
  unverified: 'originUnverified',
  manual: 'originManual',
} as const;

export function Hummingbird({ class: cls }: { class: string }) {
  return (
    <svg class={cls} viewBox="0 0 64 40" aria-hidden="true" focusable="false">
      <path class="wing" d="M27 19c-3-7-1-13 6-17 0 5 1 9 3 13" />
      <path class="wing" d="M31 18c1-6 5-11 12-12-2 5-5 9-8 12" />
      <path d="M13 25c6-6 15-8 23-7 4 0 7 2 8 4" />
      <path d="M38 18c1-3 5-4 7-2 1 1 2 3 1 5" />
      <path d="M46 20l16-4" />
      <path d="M13 25c8 3 16 3 24-1" />
      <path d="M13 25 4 30M14 26l-7 7" />
      <circle cx="42" cy="18.6" r=".9" />
    </svg>
  );
}

export function NotebookView({ ledger, customerId, draft, t, lang, book, onSelect, onReverse, onNew, floating, dock, dockNotes, beside }: Props) {
  const [filter, setFilter] = useState<LineFilter>('all');
  const seen = useRef<Set<string> | null>(null);
  // Snapshot of the book as it was loaded: the first ledger that arrives after mount or after a book switch.
  const opened = useRef<{ book: string | undefined; before: LedgerState; ids: Set<string> | null }>({ book, before: ledger, ids: null });
  if (opened.current.book !== book) opened.current = { book, before: ledger, ids: null };
  if (opened.current.ids === null && ledger !== opened.current.before) opened.current.ids = new Set(ledger.movements.map((m) => m.id));
  const fresh = new Set<string>();
  if (seen.current) for (const m of ledger.movements) if (!seen.current.has(m.id)) fresh.add(m.id);
  useEffect(() => {
    seen.current = new Set(ledger.movements.map((m) => m.id));
  }, [ledger]);

  const dayFmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-CO' : 'es-CO', { day: 'numeric', month: 'short' });
  const day = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : dayFmt.format(d).replace(' de ', ' ').replace('.', '');
  };

  const customer = ledger.customers.find((c) => c.id === customerId) ?? ledger.customers[0];
  const own: readonly Movement[] = customer ? ledger.movements.filter((m) => m.customerId === customer.id) : [];
  const reversed = new Set(own.map((m) => m.reversesId).filter((id): id is string => id !== undefined));
  const pencil = draft && customer && draft.customerId === customer.id ? draft : null;
  const matches = (m: Movement) =>
    filter === 'all' ? true
      : filter === 'reversal' ? m.reversesId !== undefined || reversed.has(m.id)
      : m.reversesId === undefined && !reversed.has(m.id) && m.kind === filter;
  const filtered = own.filter(matches);
  const shown = filtered.slice(-PAGE_LINES);
  const earlier = filtered.length - shown.length;
  const lastInked = shown.length ? shown[shown.length - 1]!.id : null;
  const lastReversible = customer ? lastReversibleMovement(ledger, customer.id) : undefined;
  // Less to more: «Corregir último» appears only for something written in this session, when a slip is likely.
  const reversible = lastReversible && opened.current.ids && !opened.current.ids.has(lastReversible.id) ? lastReversible : undefined;
  const needsFilter = own.length > PAGE_LINES;

  const plate = Math.max(0, ledger.customers.findIndex((c) => c.id === customer?.id)) % PLATE_COUNT;
  const kindWord = (k: MovementKind | '') => (k === 'charge' ? t('kindCharge') : k === 'payment' ? t('kindPayment') : '¿?');

  return (
    <section class={beside ? 'notebook with-beside' : 'notebook'} data-testid="notebook" aria-labelledby="nb-title">
      <h2 id="nb-title" class="sr-only">{t('notebookTitle')}</h2>
      <div class="nb-plates" aria-hidden="true" data-plate={plate}>
        {Array.from({ length: PLATE_COUNT }, (_, i) => (
          <div key={i} class={i === plate ? 'nb-plate on' : 'nb-plate'} style={{ backgroundImage: `url(/notebook/plate-${i + 1}.webp)` }} />
        ))}
      </div>
      {!customer ? (
        <p key="empty" class="hint">{t('noCustomers')}</p>
      ) : (
        <div key="scene" class="nb-scene">
          {beside && <div class="nb-beside">{beside}</div>}
          <div class="nb-cover">
            <nav class="nb-tabs" aria-label={t('notebookPages')}>
              {ledger.customers.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  class="nb-tab"
                  data-testid={`customer-row-${c.id}`}
                  aria-current={c.id === customer.id ? 'page' : undefined}
                  onClick={() => onSelect(c.id)}
                >
                  <span>{c.alias}</span>
                  <small data-testid={`balance-${c.id}`}>{formatCop(balanceOf(ledger, c.id))}</small>
                </button>
              ))}
              <button type="button" class="nb-tab nb-new" data-testid="nb-new" onClick={onNew}>
                <span>{t('notebookNew')}</span>
              </button>
            </nav>
          <div class="nb-book">
            <div class="nb-page nb-left">
              <div class="nb-head">
                <p class="nb-name">{customer.alias}</p>
                {needsFilter && <label class="nb-filter">
                  <span>{t('filterLabel')}</span>
                  <select data-testid="nb-filter" value={filter} onChange={(e) => setFilter(e.currentTarget.value as LineFilter)}>
                    {FILTERS.map((f) => <option key={f} value={f}>{t(FILTER_KEY[f])}</option>)}
                  </select>
                </label>}
              </div>
              {earlier > 0 && <p class="nb-earlier" data-testid="nb-earlier">{t('notebookEarlier', { count: earlier })}</p>}
              <ol class="nb-lines history">
                {shown.map((m) => {
                  const isReversal = m.reversesId !== undefined;
                  const cls = [
                    'nb-line',
                    isReversal ? 'ink-reversal' : m.kind === 'charge' ? 'ink-charge' : 'ink-payment',
                    reversed.has(m.id) ? 'struck' : '',
                    fresh.has(m.id) ? 'inking' : '',
                  ].filter(Boolean).join(' ');
                  return (
                    <li key={m.id} class={cls} data-testid="history-item" data-id={m.id}>
                      {reversed.has(m.id) ? (
                        <s class="nb-text">{day(m.createdAt)} · {kindWord(m.kind)} · {formatCop(m.amountCop)}</s>
                      ) : (
                        <span class="nb-text">
                          {day(m.createdAt)} · {isReversal ? t('notebookReversal') : kindWord(m.kind)} · {formatCop(m.amountCop)}
                          {!isReversal && m.kind === 'payment' && <span class="nb-check" aria-hidden="true"> ✓</span>}
                        </span>
                      )}
                      {m.id === lastInked && !pencil && <Hummingbird class={fresh.has(m.id) ? 'nb-bird flying' : 'nb-bird'} />}
                    </li>
                  );
                })}
                {pencil && (
                  <li class="nb-line pencil" data-testid="nb-draft">
                    <span class="nb-stamp" data-testid="nb-stamp">{t(ORIGIN_KEY[pencil.origin])}</span>
                    <span class="nb-text">
                      {kindWord(pencil.kind)} · {pencil.amountCop === null ? t('notebookMissingAmount') : formatCop(pencil.amountCop)}
                      <span class="nb-q"> ?</span>
                    </span>
                    <Hummingbird class="nb-bird hover" />
                  </li>
                )}
              </ol>
            </div>
            <div class="nb-page nb-right">
              <p class="nb-balance" data-testid="nb-balance">
                <span>{t('notebookBalance')}</span>
                <strong data-testid={`detail-balance-${customer.id}`}>{formatCop(balanceOf(ledger, customer.id))}</strong>
              </p>
              <p class="nb-convention">{t('notebookConvention')}</p>
            </div>
          </div>
          </div>
        </div>
      )}
      {/* Keyed and in the same tree position with or without customers, so the form keeps its state when the first one is added. */}
      {floating && <div key="float" class={customer ? 'nb-float' : 'nb-float solo'}>{floating}</div>}
      <div key="toolbar" class="nb-toolbar">
        {customer && (
          <p class="nb-sheet-summary" aria-hidden="true">
            <strong>{customer.alias}</strong> · {t('notebookPending', { balance: formatCop(balanceOf(ledger, customer.id)) })}
          </p>
        )}
        <div class="nb-dock">
          {dock}
          {reversible && (
            <button type="button" class="nb-pill" data-testid="reverse-btn" onClick={() => onReverse(reversible)}>
              {t('reverseBtn')}
            </button>
          )}
        </div>
        {dockNotes && <div class="nb-notes">{dockNotes}</div>}
      </div>
    </section>
  );
}
