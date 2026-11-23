// BoxPanel.tsx: small card for the optional ESP32 USB box — connect button and connection status.
// Hidden behind a one-line note when Web Serial is unsupported; the web app never depends on the box.

import { useEffect, useState } from 'preact/hooks';
import type { BoxConnection, BoxStatus } from '../device/box.js';
import type { T } from '../i18n/index.js';

export type BoxLike = Pick<BoxConnection, 'on' | 'show' | 'listen' | 'stop' | 'connect' | 'status'>;

interface Props {
  box: BoxLike;
  t: T;
  narration: boolean;
  onNarration(on: boolean): void;
}

export function BoxPanel({ box, t, narration, onNarration }: Props) {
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
      {connected && (
        <button type="button" class="secondary box-narration" data-testid="box-narration" aria-pressed={narration}
          aria-describedby="box-voice-hint" onClick={() => onNarration(!narration)}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
            <path d="M3 9v6h4l5 4V5L7 9H3z" />
            {narration && <path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />}
          </svg>
          <span>{t(narration ? 'boxVoiceOn' : 'boxVoiceOff')}</span>
        </button>
      )}
      {connected && <p class="hint" id="box-voice-hint" data-testid="box-voice-hint">{t('boxVoiceHint')}</p>}
    </section>
  );
}
