// BoxPanel.tsx: header pill for the optional ESP32 USB box — connect button, connection status and the
// virtual-box switch (the only option when Web Serial is unsupported); the web app never depends on the box.

import { useEffect, useState } from 'preact/hooks';
import type { BoxConnection, BoxStatus } from '../device/box.js';
import type { T } from '../i18n/index.js';

export type BoxLike = Pick<BoxConnection, 'on' | 'show' | 'listen' | 'stop' | 'connect' | 'status'>;

export interface VirtualSwitch {
  readonly on: boolean;
  readonly toggle: () => void;
}

export function BoxPanel({ box, t, virtual }: { box: BoxLike; t: T; virtual?: VirtualSwitch }) {
  const [status, setStatus] = useState<BoxStatus>(box.status);
  useEffect(() => {
    setStatus(box.status);
    return box.on('status', setStatus);
  }, [box]);

  const virtualButton = virtual ? (
    <button type="button" data-testid="vbox-toggle" onClick={virtual.toggle}>
      {virtual.on ? t('vboxOff') : t('vboxActivate')}
    </button>
  ) : null;
  if (virtual?.on) {
    return (
      <div class="box-pill on" role="group" aria-label={t('boxTitle')}>
        <span class="box-dot" aria-hidden="true" />
        <span class="sr-only" data-testid="box-status" role="status">{t('vboxOn')}</span>
        <span aria-hidden="true">{t('vboxOn')}</span>
        {virtualButton}
      </div>
    );
  }
  if (status === 'unsupported') {
    return (
      <>
        <span class="sr-only" data-testid="box-unsupported" title={t('boxUnsupported')}>
          {t('boxUnsupported')}
        </span>
        {virtual && <div class="box-pill">{virtualButton}</div>}
      </>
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
      {!connected && virtualButton}
    </div>
  );
}
