// App.tsx: single-page shell — header, capture, review form, customers and detail, confirm dialogs.
// All dependencies (store, extractor, id source, store opener) are injected so tests and e2e can drive it.

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { balanceOf, emptyLedger, type LedgerState, type Movement } from '../ledger/ledger.js';
import { buildDraft, parseSuggestion } from '../ledger/suggestion.js';
import { repairSuggestion } from '../ledger/lexicon.js';
import type { BookId, LedgerStore } from '../storage/types.js';
import type { DeviceModelStatus, PhraseExtractor } from '../ai/types.js';
import { makeT, saveLang, type Lang, type MessageKey, type Params } from '../i18n/index.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { CustomerDetail, CustomerList } from './CustomerViews.js';
import { formatCop, randomId } from './format.js';
import { MAX_PHRASE_LENGTH } from '../ai/prompt.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { ReviewForm, type DraftInit, type StatusTone } from './ReviewForm.js';
import { VoiceControl } from './VoiceControl.js';
import { BoxPanel, type BoxLike } from './BoxPanel.js';
import type { DraftIssue } from '../device/controller.js';
import { useBox } from './useBox.js';
import { BoxConnection } from '../device/box.js';
import type { VoicePlatform, VoiceReview } from '../voice/types.js';
import { createNarrator, type Narrator } from '../voice/narrator.js';
import { speakText } from '../voice/speech.js';
import { loadNarration, saveNarration } from './narration.js';

export interface AppProps {
  readonly store: LedgerStore;
  readonly extractor: PhraseExtractor;
  readonly lang: Lang;
  /** Opens the other book when the user switches; without it the switch is disabled. */
  readonly openStore?: (book: BookId) => Promise<LedgerStore>;
  readonly newId?: () => string;
  readonly voicePlatform?: VoicePlatform;
  /** Optional USB box; defaults to a real Web Serial connection (unsupported outside desktop Chrome). */
  readonly box?: BoxLike;
  /** Spoken narration of the box flow; defaults to the browser speech synthesis. */
  readonly narrator?: Narrator;
}


type Proposal = { outcome: 'proposed' | 'unusable' | 'none'; issue: DraftIssue | null };
type Pending = { readonly type: 'reverse'; readonly target: Movement } | { readonly type: 'reset' } | null;

export function App({ store: initialStore, extractor, lang: initialLang, openStore, newId = randomId, voicePlatform, box: boxProp, narrator: narratorProp }: AppProps) {
  const [box] = useState<BoxLike>(() => boxProp ?? new BoxConnection());
  const [narration, setNarration] = useState(loadNarration);
  const narrationRef = useRef(narration);
  narrationRef.current = narration;
  const [narrator] = useState<Narrator>(() => narratorProp ?? createNarrator({ speak: speakText, isMuted: () => !narrationRef.current }));
  const [boxStatus, setBoxStatus] = useState<string>(box.status);
  const [reviewSig, setReviewSig] = useState<string | null>(null);
  const [store, setStore] = useState(initialStore);
  const [lang, setLang] = useState<Lang>(initialLang);
  const [ledger, setLedger] = useState<LedgerState>(emptyLedger);
  const [status, setStatus] = useState<{ key: MessageKey | null; params: Params; tone: StatusTone }>({ key: null, params: {}, tone: 'info' });
  const [voiceEpoch, setVoiceEpoch] = useState(0);
  const [draft, setDraft] = useState<DraftInit | null>(null);
  const [text, setText] = useState('');
  const [heard, setHeard] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const [slow, setSlow] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [device, setDevice] = useState<DeviceModelStatus | null>(null);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const extractAbort = useRef<AbortController | null>(null);
  const draftEnd = useRef<{ draftId: string; outcome: 'saved' | 'cancelled'; balanceCop?: number } | null>(null);
  const reversalIds = useRef(new Map<string, string>());
  const voiceReview = useRef<VoiceReview | null>(null);
  const receiveVoiceReview = useCallback((next: VoiceReview | null) => { voiceReview.current = next; queueMicrotask(() => setReviewSig(voiceReview.current?.fingerprint ?? null)); }, []);
  const t = makeT(lang);

  useEffect(() => box.on('status', setBoxStatus), [box]);

  useEffect(() => {
    setSlow(false);
    if (!proposing) return;
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, [proposing]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    let alive = true;
    store.load().then(
      (state) => alive && setLedger(state),
      () => alive && setStatus({ key: 'loadError', params: {}, tone: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [store]);

  useEffect(() => {
    let alive = true;
    if (!extractor.configured) return;
    extractor.deviceStatus(lang).then(
      (s) => alive && setDevice(s),
      () => alive && setDevice('unknown'),
    );
    return () => {
      alive = false;
    };
  }, [extractor, lang]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const say = (key: MessageKey, tone: StatusTone, params: Params = {}) => setStatus({ key, params, tone });

  function openManual() {
    setDraft({ draftId: newId(), kind: '', customerId: '', amountText: '', note: '', origin: 'manual' });
  }

  function manualClick() {
    extractAbort.current?.abort();
    extractAbort.current = null;
    setProposing(false);
    openManual();
  }

  async function propose(override?: string, signal?: AbortSignal, rejectEmpty = false): Promise<Proposal> {
    const phrase = (override ?? text).trim();
    const none: Proposal = { outcome: 'none', issue: null };
    if (signal?.aborted) return none;
    if (!phrase || proposing) return none;
    if (!extractor.configured) {
      say('msgNotConfigured', 'info');
      openManual();
      return none;
    }
    const book = store.book;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    extractAbort.current?.abort();
    extractAbort.current = controller;
    const stale = () => controller.signal.aborted || extractAbort.current !== controller;
    setProposing(true);
    try {
      const customerNames = ledger.customers.map((c) => c.alias);
      const result = await extractor.extract({ text: phrase, lang, book, signal: controller.signal, customers: customerNames });
      if (stale() || book !== store.book) return none;
      if (!result.ok) {
        say(`err_${result.error}`, 'info');
        openManual();
        return none;
      }
      // The model only proposes; explicit verbs and names said in the phrase fill what it left empty.
      const suggestion = repairSuggestion(parseSuggestion(result.raw).suggestion, phrase, ledger.customers);
      if (import.meta.env.DEV && book === 'demo') console.debug('[lend4iu] phrase', phrase, '| model', result.raw, '| repaired', suggestion);
      if (rejectEmpty && suggestion.amountCop === undefined && !suggestion.customerRef) {
        setDraft(null);
        say('msgNotUnderstood', 'info');
        return { outcome: 'unusable', issue: null };
      }
      const built = buildDraft(newId(), suggestion, ledger.customers);
      const matched = built.customer.status === 'matched' ? built.customer.customerId : '';
      const notFoundRef = built.customer.status === 'not_found' ? suggestion.customerRef : undefined;
      setDraft({
        draftId: built.draftId,
        kind: suggestion.kind === 'unknown' ? '' : suggestion.kind,
        customerId: matched,
        amountText: suggestion.amountCop !== undefined ? String(suggestion.amountCop) : '',
        note: suggestion.note ?? '',
        origin: result.origin,
        ...(notFoundRef ? { notFoundRef } : {}),
      });
      if (built.customer.status === 'ambiguous') say('msgAmbiguous', 'info');
      else if (notFoundRef) say('msgNotFound', 'info', { name: notFoundRef });
      else say('msgProposed', 'info');
      const issue: DraftIssue | null =
        built.customer.status === 'missing' ? 'customer'
        : built.customer.status === 'ambiguous' ? 'ambiguous'
        : built.customer.status === 'not_found' ? 'notFound'
        : suggestion.amountCop === undefined ? 'amount'
        : suggestion.kind === 'unknown' ? 'kind'
        : null;
      return { outcome: 'proposed', issue };
    } catch {
      if (stale()) return none;
      say('err_unknown', 'info');
      openManual();
      return none;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (extractAbort.current === controller) {
        extractAbort.current = null;
        setProposing(false);
      }
    }
  }

  async function proposeSpoken(phrase: string, amountOnly: boolean, signal: AbortSignal): Promise<Proposal> {
    let entry = phrase;
    if (amountOnly) {
      const review = voiceReview.current;
      if (!review) return { outcome: 'none', issue: null };
      entry = lang === 'es'
        ? `${review.kind === 'charge' ? 'Fíele' : 'Abono de'} ${phrase} a ${review.customer}`
        : `${review.kind === 'charge' ? 'Put on tab' : 'Payment'} ${phrase} for ${review.customer}`;
    }
    const outcome = await propose(entry, signal, !amountOnly);
    // Let the draft render and publish its current, validated confirmation callback.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return outcome;
  }

  function markEnded(outcome: 'saved' | 'cancelled', balanceCop?: number) {
    if (draft) draftEnd.current = { draftId: draft.draftId, outcome, ...(balanceCop !== undefined ? { balanceCop } : {}) };
  }

  function changeNarration(on: boolean) {
    setNarration(on);
    saveNarration(on);
    if (!on) narrator.cancel();
  }

  function toggleLang() {
    const next: Lang = lang === 'es' ? 'en' : 'es';
    setLang(next);
    saveLang(next);
  }

  async function switchBook(book: BookId) {
    if (book === store.book || !openStore) return;
    setVoiceEpoch((epoch) => epoch + 1);
    extractAbort.current?.abort();
    extractAbort.current = null;
    setProposing(false);
    setText('');
    setHeard(null);
    setDraft(null);
    try {
      const next = await openStore(book);
      setStore(next);
      setDraft(null);
      setOpenId(null);
      setStatus({ key: null, params: {}, tone: 'info' });
    } catch {
      say('loadError', 'error');
    }
  }

  async function runPending() {
    const action = pending;
    setPending(null);
    if (!action) return;
    try {
      if (action.type === 'reset') {
        setLedger(await store.reset());
        setOpenId(null);
        setDraft(null);
        say('resetDone', 'ok');
        return;
      }
      const { target } = action;
      let reversalId = reversalIds.current.get(target.id);
      if (!reversalId) {
        reversalId = newId();
        reversalIds.current.set(target.id, reversalId);
      }
      const result = await store.reverse(reversalId, target.id, new Date().toISOString());
      if (result.ok) {
        setLedger(result.state);
        const owner = result.state.customers.find((c) => c.id === target.customerId);
        say('reverseDone', 'ok', {
            name: owner?.alias ?? '',
            balance: formatCop(balanceOf(result.state, target.customerId)),
          });
      } else {
        say(`rej_${result.reason}`, 'error', { balance: formatCop(balanceOf(ledger, target.customerId)) });
      }
    } catch {
      say('storageError', 'error');
    }
  }

  const isDemo = store.book === 'demo';
  const aiLabel = !extractor.configured
    ? t('aiNotConfigured')
    : !online
      ? t('aiOffline')
      : t(`aiDevice_${device ?? 'unknown'}`);
  const canPrepare = extractor.configured && online && device === 'downloadable';
  const aiPill = canPrepare ? (
    <button
      type="button"
      class="pill"
      data-testid="ai-status"
      onClick={() => {
        setDevice('downloading');
        extractor.prepareDevice().then(setDevice, () => setDevice('unknown'));
      }}
    >
      {aiLabel}
    </button>
  ) : (
    <span class="pill" data-testid="ai-status">
      {aiLabel}
    </span>
  );
  const pendingMovement = pending?.type === 'reverse' ? pending.target : null;
  const owner = pendingMovement ? ledger.customers.find((c) => c.id === pendingMovement.customerId) : undefined;
  useBox({ box, t, lang, book: store.book, extractor, online, draftId: draft?.draftId ?? null, getReview: () => voiceReview.current, reviewSig, boxStatus, proposeSpoken, getDraftEnd: () => draftEnd.current, closeDraft: () => setDraft(null), narrator, narrationOn: narration, customers: ledger.customers.map((c) => c.alias), onHeard: setHeard });
  const statusText = status.key ? t(status.key, status.params) : '';

  return (
    <div class="app">
      <header class="top">
        <p class="brand">lend4iu<span aria-hidden="true">.</span></p>
        <div class="controls">
          <div class="books" role="group" aria-label={t('bookLabel')}>
            <button
              type="button"
              data-testid="book-demo"
              aria-pressed={isDemo}
              disabled={!openStore && !isDemo}
              onClick={() => void switchBook('demo')}
            >
              {t('bookDemo')}
            </button>
            <button
              type="button"
              data-testid="book-private"
              aria-pressed={!isDemo}
              disabled={!openStore && isDemo}
              onClick={() => void switchBook('private')}
            >
              {t('bookPrivate')}
            </button>
          </div>
          <button type="button" class="secondary language" data-testid="lang-toggle" aria-label={t('langToggleLabel')} onClick={toggleLang}>
            {t('langToggleText')}
          </button>
        </div>
      </header>
      <p class="offline" data-testid="offline-notice" role="status" hidden={online}>{online ? '' : t('offlineNotice')}</p>
      <div class="context">
        {isDemo ? <p class="banner" data-testid="demo-banner">{t('demoBanner')}</p> : <span>{t('bookPrivate')}</span>}
      </div>

      <main>
        {!draft && <div class="intro"><h1>{t('appTitle')}</h1><p>{t('appSubtitle')}</p></div>}
        <div role="status" aria-live="polite" class={`status ${status.tone}${statusText ? '' : ' empty'}`} data-testid="save-status">{statusText}</div>

        <VoiceControl extractor={extractor} book={store.book} lang={lang} t={t} online={online} compact={!!draft} contextKey={`${voiceEpoch}:${pending?.type ?? 'none'}`} status={aiPill}
          {...(voicePlatform ? { platform: voicePlatform } : {})}
          getReview={() => voiceReview.current} propose={async (...args) => { await proposeSpoken(...args); }} cancel={() => { markEnded('cancelled'); setDraft(null); }}
          customers={() => ledger.customers.map((c) => c.alias)}
          onSubmit={() => void propose()}
          leading={
            <button type="button" class="composer-icon composer-manual" data-testid="manual-btn" aria-label={t('manual')} title={t('manual')} onClick={manualClick}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14" /></svg>
              <span class="composer-label" aria-hidden="true">{t('manualShort')}</span>
            </button>
          }
          field={
            <>
              <label for="capture-input" class="sr-only">{t('captureLabel')}</label>
              <input id="capture-input" type="text" autocomplete="off" enterkeyhint="send" data-testid="capture-input" placeholder={t('captureLabel')}
                value={text} maxLength={MAX_PHRASE_LENGTH} aria-describedby="capture-notice" onInput={(event) => setText(event.currentTarget.value)} />
            </>
          }
          send={text.trim() === '' ? null : (
            <button type="submit" class="composer-icon composer-send" data-testid="propose-btn" disabled={proposing} aria-busy={proposing}
              aria-label={proposing ? t('reading') : t('propose')} title={t('propose')}>
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
              <span class="sr-only">{proposing ? t('reading') : t('propose')}</span>
            </button>
          )}
          extra={
            <>
              {heard && <p class="voice-transcript" data-testid="box-transcript">{t('heardPrefix')} “{heard}”</p>}
              {proposing && slow && <p class="hint" data-testid="slow-hint">{t('slowHint')}</p>}
              <div class="chips" role="group" aria-label={t('captureExamples')} hidden={!!draft}>
                {(['example1', 'example2'] as const).map((key) => <button type="button" class="chip" key={key} data-testid={`chip-${key}`} onClick={() => setText(t(key))}>{t(key)}</button>)}
              </div>
              <p class="hint" id="capture-notice" data-testid="capture-notice" hidden={!!draft}>{isDemo ? t('demoNotice') : t('privateNotice')}</p>
            </>
          } />

        <ErrorBoundary message={t('renderError')}>
        {draft && <ReviewForm key={draft.draftId} init={draft} ledger={ledger} store={store} t={t} newId={newId}
          onLedger={setLedger} onStatus={say} onDone={(balanceCop) => { markEnded('saved', balanceCop); setDraft(null); }} onCancel={() => { markEnded('cancelled'); setDraft(null); }} onVoiceReview={receiveVoiceReview} />}
        </ErrorBoundary>


        <BoxPanel box={box} t={t} narration={narration} onNarration={changeNarration} />

        <ErrorBoundary message={t('renderError')}>
        {openId ? (
          <CustomerDetail
            ledger={ledger}
            customerId={openId}
            t={t}
            lang={lang}
            onBack={() => setOpenId(null)}
            onReverse={(target) => setPending({ type: 'reverse', target })}
          />
        ) : (
          <CustomerList ledger={ledger} t={t} onOpen={setOpenId} />
        )}
        </ErrorBoundary>

        {isDemo && (
          <button type="button" class="secondary reset" data-testid="reset-demo" onClick={() => setPending({ type: 'reset' })}>
            {t('resetDemo')}
          </button>
        )}
      </main>
      <p class="app-footer">{t('appFooter')}</p>

      <ConfirmDialog
        open={pending !== null}
        title={pending?.type === 'reset' ? t('resetTitle') : t('reverseTitle')}
        body={
          pending?.type === 'reset'
            ? t('resetBody')
            : pendingMovement
              ? t('reverseBody', {
                  desc: `${pendingMovement.kind === 'charge' ? t('kindCharge') : t('kindPayment')} ${formatCop(pendingMovement.amountCop)}${owner ? ` (${owner.alias})` : ''}`,
                })
              : ''
        }
        confirmLabel={t('confirm')}
        cancelLabel={t('cancel')}
        onConfirm={() => void runPending()}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
