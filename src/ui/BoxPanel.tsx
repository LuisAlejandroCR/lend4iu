// BoxPanel.tsx: header pill for the optional ESP32 USB box — connect button and connection status.
// Shows a one-line note when Web Serial is unsupported; the web app never depends on the box.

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
      <span class="box-pill muted" data-testid="box-unsupported" title={t('boxUnsupported')}>
        {t('boxUnsupported')}
      </span>
    );
  }
  const connected = status === 'connected';
  const label = status === 'connecting' ? t('boxConnecting') : connected ? t('boxConnected') : t('boxDisconnected');
  return (
    <div class={`box-pill${connected ? ' on' : ''}`} role="group" aria-label={t('boxTitle')}>
      <span class="box-dot" aria-hidden="true" />
      <span class="sr-only" data-testid="box-status" role="status">{label}</span>
      {connected ? (
        <span aria-hidden="true">{label}</span>
      ) : (
        <button type="button" data-testid="box-connect" disabled={status === 'connecting'} onClick={() => void box.connect()}>
          {status === 'connecting' ? t('boxConnecting') : t('boxConnect')}
        </button>
      )}
    </div>
  );
}
