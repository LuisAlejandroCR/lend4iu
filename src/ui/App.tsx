// App.tsx: single-page shell — header, capture, review form, customers and detail, confirm dialogs.
// All dependencies (store, extractor, id source, store opener) are injected so tests and e2e can drive it.

import { useEffect, useRef, useState } from 'preact/hooks';
import { balanceOf, emptyLedger, type LedgerState, type Movement } from '../ledger/ledger.js';
import { buildDraft, parseSuggestion } from '../ledger/suggestion.js';
import type { BookId, LedgerStore } from '../storage/types.js';
import type { DeviceModelStatus, PhraseExtractor } from '../ai/types.js';
import { makeT, saveLang, type Lang } from '../i18n/index.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { CustomerDetail, CustomerList } from './CustomerViews.js';
import { formatCop, randomId } from './format.js';
import { MAX_PHRASE_LENGTH } from '../ai/prompt.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { ReviewForm, type DraftInit, type StatusTone } from './ReviewForm.js';

export interface AppProps {
  readonly store: LedgerStore;
  readonly extractor: PhraseExtractor;
  readonly lang: Lang;
  /** Opens the other book when the user switches; without it the switch is disabled. */
  readonly openStore?: (book: BookId) => Promise<LedgerStore>;
  readonly newId?: () => string;
}


type Pending = { readonly type: 'reverse'; readonly target: Movement } | { readonly type: 'reset' } | null;

export function App({ store: initialStore, extractor, lang: initialLang, openStore, newId = randomId }: AppProps) {
  const [store, setStore] = useState(initialStore);
  const [lang, setLang] = useState<Lang>(initialLang);
  const [ledger, setLedger] = useState<LedgerState>(emptyLedger);
  const [status, setStatus] = useState<{ text: string; tone: StatusTone }>({ text: '', tone: 'info' });
  const [draft, setDraft] = useState<DraftInit | null>(null);
  const [text, setText] = useState('');
  const [proposing, setProposing] = useState(false);
  const [slow, setSlow] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [device, setDevice] = useState<DeviceModelStatus | null>(null);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const extractAbort = useRef<AbortController | null>(null);
  const reversalIds = useRef(new Map<string, string>());
  const t = makeT(lang);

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
      () => alive && setStatus({ text: t('loadError'), tone: 'error' }),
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

  const say = (message: string, tone: StatusTone) => setStatus({ text: message, tone });

  function openManual() {
    setDraft({ draftId: newId(), kind: '', customerId: '', amountText: '', note: '', origin: 'manual' });
  }

  function manualClick() {
    extractAbort.current?.abort();
    extractAbort.current = null;
    setProposing(false);
    openManual();
  }

  async function propose() {
    const phrase = text.trim();
    if (!phrase || proposing) return;
    if (!extractor.configured) {
      say(t('msgNotConfigured'), 'info');
      openManual();
      return;
    }
    const book = store.book;
    const controller = new AbortController();
    extractAbort.current?.abort();
    extractAbort.current = controller;
    const stale = () => controller.signal.aborted || extractAbort.current !== controller;
    setProposing(true);
    try {
      const result = await extractor.extract({ text: phrase, lang, book, signal: controller.signal });
      if (stale() || book !== store.book) return;
      if (!result.ok) {
        say(t(`err_${result.error}`), 'info');
        openManual();
        return;
      }
      const { suggestion } = parseSuggestion(result.raw);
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
      if (built.customer.status === 'ambiguous') say(t('msgAmbiguous'), 'info');
      else if (notFoundRef) say(t('msgNotFound', { name: notFoundRef }), 'info');
      else say(t('msgProposed'), 'info');
    } catch {
      if (stale()) return;
      say(t('err_unknown'), 'info');
      openManual();
    } finally {
      if (extractAbort.current === controller) {
        extractAbort.current = null;
        setProposing(false);
      }
    }
  }

  function toggleLang() {
    const next: Lang = lang === 'es' ? 'en' : 'es';
    setLang(next);
    saveLang(next);
  }

  async function switchBook(book: BookId) {
    if (book === store.book || !openStore) return;
    extractAbort.current?.abort();
    extractAbort.current = null;
    setProposing(false);
    setText('');
    setDraft(null);
    try {
      const next = await openStore(book);
      setStore(next);
      setDraft(null);
      setOpenId(null);
      setStatus({ text: '', tone: 'info' });
    } catch {
      say(t('loadError'), 'error');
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
        say(t('resetDone'), 'ok');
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
        say(
          t('reverseDone', {
            name: owner?.alias ?? '',
            balance: formatCop(balanceOf(result.state, target.customerId)),
          }),
          'ok',
        );
      } else {
        say(t(`rej_${result.reason}`, { balance: formatCop(balanceOf(ledger, target.customerId)) }), 'error');
      }
    } catch {
      say(t('storageError'), 'error');
    }
  }

  const isDemo = store.book === 'demo';
  const aiLabel = !extractor.configured
    ? t('aiNotConfigured')
    : !online
      ? t('aiOffline')
      : t(`aiDevice_${device ?? 'unknown'}`);
  const canPrepare = extractor.configured && online && device === 'downloadable';
  const pendingMovement = pending?.type === 'reverse' ? pending.target : null;
  const owner = pendingMovement ? ledger.customers.find((c) => c.id === pendingMovement.customerId) : undefined;

  return (
    <div class="app">
      <header class="top">
        <h1>lend4iu</h1>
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
          <button type="button" class="secondary" data-testid="lang-toggle" aria-label={t('langToggleLabel')} onClick={toggleLang}>
            {t('langToggleText')}
          </button>
          {canPrepare ? (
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
          )}
        </div>
      </header>
      <p class="offline" data-testid="offline-notice" role="status" hidden={online}>
        {online ? '' : t('offlineNotice')}
      </p>
      {isDemo && (
        <p class="banner" data-testid="demo-banner">
          {t('demoBanner')}
        </p>
      )}

      <main>
        <section class="card" aria-labelledby="capture-title">
          <h2 id="capture-title">{t('captureTitle')}</h2>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void propose();
            }}
          >
            <label for="capture-input">{t('captureLabel')}</label>
            <input
              id="capture-input"
              type="text"
              autocomplete="off"
              enterkeyhint="send"
              data-testid="capture-input"
              value={text}
              maxLength={MAX_PHRASE_LENGTH}
              aria-describedby="capture-notice"
              onInput={(event) => setText(event.currentTarget.value)}
            />
            <p class="hint" id="capture-notice" data-testid="capture-notice">
              {isDemo ? t('demoNotice') : t('privateNotice')}
            </p>
            <div class="chips" role="group" aria-label={t('captureExamples')}>
              {(['example1', 'example2'] as const).map((key) => (
                <button type="button" class="chip" key={key} data-testid={`chip-${key}`} onClick={() => setText(t(key))}>
                  {t(key)}
                </button>
              ))}
            </div>
            <div class="row">
              <button type="submit" class="primary" data-testid="propose-btn" disabled={proposing || text.trim() === ''} aria-busy={proposing}>
                {proposing ? t('reading') : t('propose')}
              </button>
              <button type="button" class="secondary" data-testid="manual-btn" onClick={manualClick}>
                {t('manual')}
              </button>
            </div>
            {proposing && slow && (
              <p class="hint" data-testid="slow-hint">
                {t('slowHint')}
              </p>
            )}
          </form>
        </section>

        <div
          role="status"
          aria-live="polite"
          class={`status ${status.tone}${status.text ? '' : ' empty'}`}
          data-testid="save-status"
        >
          {status.text}
        </div>

        <ErrorBoundary message={t('renderError')}>
        {draft && (
          <ReviewForm
            key={draft.draftId}
            init={draft}
            ledger={ledger}
            store={store}
            t={t}
            newId={newId}
            onLedger={setLedger}
            onStatus={say}
            onDone={() => setDraft(null)}
            onCancel={() => setDraft(null)}
          />
        )}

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
