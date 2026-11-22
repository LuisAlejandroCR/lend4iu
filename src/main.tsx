// main.tsx: app entry — opens the demo book, picks the AI extractor and mounts the Preact UI.
// If the book cannot be opened it renders a plain translated error instead of a blank page.
import { render } from 'preact';
import { App } from './ui/App.js';
import './ui/styles.css';
import { loadLang, makeT } from './i18n/index.js';
import { openLedgerStore } from './storage/indexeddb.js';
import { registerServiceWorker } from './ui/pwa.js';
import { selectExtractor } from './ai/index.js';

async function start(): Promise<void> {
  const root = document.getElementById('app')!;
  try {
    const store = await openLedgerStore('demo');
    render(
      <App store={store} extractor={selectExtractor()} lang={loadLang()} openStore={openLedgerStore} />,
      root,
    );
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'unknown';
    const t = makeT(loadLang());
    render(
      <p class="status error" role="alert" data-testid="boot-error">
        {t('loadErrorDetail', { code })}
      </p>,
      root,
    );
  }
}

void start();

registerServiceWorker({
  prod: import.meta.env.PROD,
  nav: navigator,
  win: window,
  loaded: document.readyState === 'complete',
});
