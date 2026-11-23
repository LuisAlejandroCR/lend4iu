// BoxPanel.tsx: small card for the optional ESP32 USB box — connect button and connection status.
// Hidden behind a one-line note when Web Serial is unsupported; the web app never depends on the box.

import { useEffect, useState } from 'preact/hooks';
import type { BoxConnection, BoxStatus } from '../device/box.js';
import type { T } from '../i18n/index.js';

export type BoxLike = Pick<BoxConnection, 'on' | 'show' | 'listen' | 'stop' | 'connect' | 'status'>;

export function BoxPanel({ box, t }: { box: BoxLike; t: T }) {
  const [status, setStatus] = useState<BoxStatus>(box.status);
  useEffect(() => {
    setStatus(box.status);
    return box.on('status', setStatus);
  }, [box]);

  if (status === 'unsupported') {
    return (
      <p class="hint box-note" data-testid="box-unsupported">
        {t('boxUnsupported')}
      </p>
    );
  }
  const connected = status === 'connected';
  return (
    <section class="card box-panel" aria-labelledby="box-title">
      <h2 id="box-title">{t('boxTitle')}</h2>
      <p class="hint" data-testid="box-status" role="status">
        {status === 'connecting' ? t('boxConnecting') : connected ? t('boxConnected') : t('boxDisconnected')}
      </p>
      {!connected && (
        <button type="button" class="secondary" data-testid="box-connect" disabled={status === 'connecting'} onClick={() => void box.connect()}>
          {t('boxConnect')}
        </button>
      )}
    </section>
  );
}
