// App.tsx: single-page shell — header, capture, review form, customers and detail, confirm dialogs.
// All dependencies (store, extractor, id source, store opener) are injected so tests and e2e can drive it.

import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { balanceOf, emptyLedger, type LedgerState, type Movement } from '../ledger/ledger.js';
import { buildDraft, parseSuggestion } from '../ledger/suggestion.js';
import type { BookId, LedgerStore } from '../storage/types.js';
import type { DeviceModelStatus, PhraseExtractor } from '../ai/types.js';
import { makeT, saveLang, type Lang, type MessageKey, type Params } from '../i18n/index.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { formatCop, randomId } from './format.js';
import { MAX_PHRASE_LENGTH } from '../ai/prompt.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { ReviewForm, parseAmountText, type DraftInit, type StatusTone } from './ReviewForm.js';
import { NotebookView } from './NotebookView.js';
import { downloadCsv } from './csv.js';
import { mirrorBox, type BoxCard } from './boxMirror.js';
import { BoxScreen } from './BoxScreen.js';
import { PrivateCover } from './PrivateCover.js';
import { VoiceControl } from './VoiceControl.js';
import { BoxPanel, type BoxLike } from './BoxPanel.js';
import { useBox } from './useBox.js';
import { BoxConnection } from '../device/box.js';
import { VirtualBox } from '../device/virtualBox.js';
import type { VoicePlatform, VoiceReview } from '../voice/types.js';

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
  /** Test seam for the on-screen virtual box (defaults to one that records from the browser microphone). */
  readonly makeVirtualBox?: () => VirtualBox;
}


type Pending = { readonly type: 'reverse'; readonly target: Movement } | { readonly type: 'reset' } | null;

export function App({ store: initialStore, extractor, lang: initialLang, openStore, newId = randomId, voicePlatform, box: boxProp, makeVirtualBox = () => new VirtualBox() }: AppProps) {
  const [realBox] = useState<BoxLike>(() => boxProp ?? new BoxConnection());
  const [virtualBox, setVirtualBox] = useState<VirtualBox | null>(null);
  const activeBox: BoxLike = virtualBox ?? realBox;
  // Everything talks to the mirrored box, so the web can draw exactly what the device shows.
  const mirror = useMemo(() => mirrorBox(activeBox), [activeBox]);
  const box = mirror.box;
  const [boxCard, setBoxCard] = useState<BoxCard | null>(mirror.current());
  useEffect(() => { setBoxCard(mirror.current()); return mirror.subscribe(setBoxCard); }, [mirror]);
  const [showCover, setShowCover] = useState(false);
  const [boxStatus, setBoxStatus] = useState<string>(box.status);
  const [reviewSig, setReviewSig] = useState<string | null>(null);
  const [store, setStore] = useState(initialStore);
  const [lang, setLang] = useState<Lang>(initialLang);
  const [ledger, setLedger] = useState<LedgerState>(emptyLedger);
  const [status, setStatus] = useState<{ key: MessageKey | null; params: Params; tone: StatusTone }>({ key: null, params: {}, tone: 'info' });
  const [voiceEpoch, setVoiceEpoch] = useState(0);
  const [draft, setDraft] = useState<DraftInit | null>(null);
  const [text, setText] = useState('');
  const [proposing, setProposing] = useState(false);
  const [slow, setSlow] = useState(false);
  const [pageId, setPageId] = useState<string | null>(null);
  const moreRef = useRef<HTMLDetailsElement>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [device, setDevice] = useState<DeviceModelStatus | null>(null);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const extractAbort = useRef<AbortController | null>(null);
  const reversalIds = useRef(new Map<string, string>());
  const voiceReview = useRef<VoiceReview | null>(null);
  const receiveVoiceReview = useCallback((next: VoiceReview | null) => { voiceReview.current = next; queueMicrotask(() => setReviewSig(voiceReview.current?.fingerprint ?? null)); }, []);
  const t = makeT(lang);

  useEffect(() => { setBoxStatus(box.status); return box.on('status', setBoxStatus); }, [box]);
  const toggleVirtual = () => {
    moreRef.current?.removeAttribute('open');
    if (virtualBox) { void virtualBox.close(); setVirtualBox(null); return; }
    const next = makeVirtualBox();
    void next.connect();
    setVirtualBox(next);
  };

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

  async function propose(override?: string, signal?: AbortSignal, rejectEmpty = false): Promise<'proposed' | 'unusable' | 'none'> {
    const phrase = (override ?? text).trim();
    if (signal?.aborted) return 'none';
    if (!phrase || proposing) return 'none';
    if (!extractor.configured) {
      say('msgNotConfigured', 'info');
      openManual();
      return 'none';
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
      const result = await extractor.extract({ text: phrase, lang, book, signal: controller.signal });
      if (stale() || book !== store.book) return 'none';
      if (!result.ok) {
        say(`err_${result.error}`, 'info');
        openManual();
        return 'none';
      }
      const { suggestion } = parseSuggestion(result.raw);
      if (rejectEmpty && suggestion.amountCop === undefined && !suggestion.customerRef) {
        setDraft(null);
        say('msgNotUnderstood', 'info');
        return 'unusable';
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
      else setStatus({ key: null, params: {}, tone: 'info' });
      return 'proposed';
    } catch {
      if (stale()) return 'none';
      say('err_unknown', 'info');
      openManual();
      return 'none';
    } finally {
      signal?.removeEventListener('abort', abort);
      if (extractAbort.current === controller) {
        extractAbort.current = null;
        setProposing(false);
      }
    }
  }

  async function submitTyped() {
    const sent = text;
    const outcome = await propose();
    if (outcome === 'proposed') setText((current) => (current === sent ? '' : current));
  }

  async function proposeSpoken(phrase: string, amountOnly: boolean, signal: AbortSignal): Promise<'proposed' | 'unusable' | 'none'> {
    let entry = phrase;
    if (amountOnly) {
      const review = voiceReview.current;
      if (!review) return 'none';
      entry = lang === 'es'
        ? `${review.kind === 'charge' ? 'Fíele' : 'Abono de'} ${phrase} a ${review.customer}`
        : `${review.kind === 'charge' ? 'Put on tab' : 'Payment'} ${phrase} for ${review.customer}`;
    }
    setText(entry);
    const outcome = await propose(entry, signal, !amountOnly);
    // Let the draft render and publish its current, validated confirmation callback.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return outcome;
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
    setDraft(null);
    try {
      const next = await openStore(book);
      setStore(next);
      if (book === 'private') setShowCover(true);
      setDraft(null);
      setPageId(null);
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
        setPageId(null);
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
  const aiProblem = !extractor.configured || !online;
  const aiStatus = canPrepare ? (
    <button type="button" class="pill" data-testid="ai-status" onClick={() => {
      setDevice('downloading');
      extractor.prepareDevice().then(setDevice, () => setDevice('unknown'));
    }}>{aiLabel}</button>
  ) : (
    <span class="pill" data-testid="ai-status">{aiLabel}</span>
  );
  const pendingMovement = pending?.type === 'reverse' ? pending.target : null;
  const owner = pendingMovement ? ledger.customers.find((c) => c.id === pendingMovement.customerId) : undefined;
  useBox({ box, t, lang, book: store.book, extractor, online, draftId: draft?.draftId ?? null, getReview: () => voiceReview.current, reviewSig, boxStatus, proposeSpoken, closeDraft: () => setDraft(null) });
  const statusText = status.key ? t(status.key, status.params) : '';

  return (
    <div class="app">
      <header class="top">
        <p class="brand"><img class="brand-bird" src="/brand-bird.png" alt="" width="32" height="31" />lend4iu<span aria-hidden="true">.</span></p>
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
          <BoxPanel box={box} t={t} virtual={{ on: virtualBox !== null, toggle: toggleVirtual }} />
          <button type="button" class="secondary language" data-testid="lang-toggle" aria-label={t('langToggleLabel')} onClick={toggleLang}>
            {t('langToggleText')}
          </button>
          <details class="more" ref={moreRef}>
            <summary data-testid="more-btn" aria-label={t('moreLabel')}>⋯</summary>
            <div class="more-pop">
              {!aiProblem && <div class="more-info">{aiStatus}</div>}
              <button type="button" data-testid="export-csv" onClick={() => {
                moreRef.current?.removeAttribute('open');
                downloadCsv(ledger, lang, `lend4iu-${store.book}-${new Date().toISOString().slice(0, 10)}.csv`);
              }}>{t('notebookExport')}</button>
              <button type="button" class="more-vbox" data-testid="vbox-toggle-more" onClick={toggleVirtual}>{virtualBox ? t('vboxOff') : t('vboxActivate')}</button>
              {isDemo && (
                <button type="button" data-testid="reset-demo" onClick={() => { moreRef.current?.removeAttribute('open'); setPending({ type: 'reset' }); }}>
                  {t('resetDemo')}
                </button>
              )}
            </div>
          </details>
        </div>
      </header>
      <p class="offline" data-testid="offline-notice" role="status" hidden={online}>{online ? '' : t('offlineNotice')}</p>
      <div class="context">
        {isDemo ? <p class="banner" data-testid="demo-banner">{t('demoBanner')}</p> : <span>{t('bookPrivate')}</span>}
      </div>

      <main>
        <h1 class="sr-only">{t('appTitle')}</h1>
        <ErrorBoundary message={t('renderError')}>
          <NotebookView beside={boxStatus === 'connected' ? <BoxScreen card={boxCard ?? { state: 'idle', title: t('box.idle'), body: t('box.idleHint') }} {...(virtualBox ? { virtual: { caption: t('vboxCaption'), buttonLabel: t('vboxButton'), cancelLabel: t('vboxCancel'), onPress: () => virtualBox.press('short'), onCancel: () => virtualBox.press('long') } } : {})} /> : null} ledger={ledger} customerId={draft?.customerId || pageId} t={t} lang={lang} book={store.book} onSelect={setPageId} onReverse={(target) => setPending({ type: 'reverse', target })}
            onNew={manualClick}
          dock={<>
              <VoiceControl variant="dock" extractor={extractor} book={store.book} lang={lang} t={t} online={online} compact={!!draft} contextKey={`${voiceEpoch}:${pending?.type ?? 'none'}`}
                {...(voicePlatform ? { platform: voicePlatform } : {})}
                getReview={() => voiceReview.current} propose={async (...args) => { await proposeSpoken(...args); }} cancel={() => setDraft(null)} />
              <form class="nb-compose" data-testid="capture-shell" aria-labelledby="capture-title" onSubmit={(event) => { event.preventDefault(); void submitTyped(); }}>
                <h2 id="capture-title" class="sr-only">{t('captureTitle')}</h2>
                <label for="capture-input" class="sr-only">{t('captureLabel')}</label>
                <input id="capture-input" type="text" autocomplete="off" enterkeyhint="send" data-testid="capture-input" placeholder={t('captureLabel')}
                  value={text} maxLength={MAX_PHRASE_LENGTH} aria-describedby="capture-notice" onInput={(event) => setText(event.currentTarget.value)} />
                <button type="submit" class="primary" data-testid="propose-btn" disabled={proposing || text.trim() === ''} aria-busy={proposing}>{proposing ? t('reading') : t('propose')}</button>
                <button type="button" class="secondary" data-testid="manual-btn" onClick={manualClick}>{t('manual')}</button>
              </form>
            </>}
          dockNotes={<>
              {isDemo && (
                <div class="chips" role="group" aria-label={t('captureExamples')}>
                  {(['example1', 'example2'] as const).map((key) => <button type="button" class="chip" key={key} data-testid={`chip-${key}`} onClick={() => setText(t(key))}>{t(key)}</button>)}
                </div>
              )}
              {aiProblem && aiStatus}
              <p class="nb-notice" id="capture-notice" data-testid="capture-notice">{isDemo ? t('demoNotice') : t('privateNotice')}</p>
              {proposing && slow && <p class="nb-notice" data-testid="slow-hint">{t('slowHint')}</p>}
            </>}
            floating={draft ? (
              <ErrorBoundary message={t('renderError')}>
                <ReviewForm variant="sheet" key={draft.draftId} init={draft} ledger={ledger} store={store} t={t} newId={newId}
                  onLedger={setLedger} onStatus={say} onDone={() => setDraft(null)} onCancel={() => setDraft(null)} onVoiceReview={receiveVoiceReview} />
              </ErrorBoundary>
            ) : null}
            draft={draft ? { customerId: draft.customerId, kind: draft.kind, origin: draft.origin,
              amountCop: ((p) => (p.status === 'ok' ? p.value : null))(parseAmountText(draft.amountText)) } : null} />
        </ErrorBoundary>
        <p class="sr-only" role="status" aria-live="polite" data-testid="draft-ready">{draft && draft.origin !== 'manual' ? t('reviewTitle') : ''}</p>
        <div role="status" aria-live="polite" class={`status ${status.tone}${statusText ? '' : ' empty'}`} data-testid="save-status"><span key={statusText}>{statusText}</span></div>



      </main>
      <p class="app-footer"><img class="footer-bird" src="/brand-bird.png" alt="" width="28" height="27" />{t('appFooter')}</p>

      {showCover && (
        <PrivateCover labels={{ label: t('privateCoverLabel'), tag: t('privateCoverTag'), caption: t('privateCoverCaption') }} onDone={() => setShowCover(false)} />
      )}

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
