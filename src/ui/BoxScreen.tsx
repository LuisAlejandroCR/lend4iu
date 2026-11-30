// BoxScreen.tsx: web mock of the physical USB box screen, showing the card the device currently displays.
// Colors follow firmware/lend4iu-box/cards.h per state; renders nothing when there is no card.
// With `virtual` it is labelled as a simulation and adds the on-screen button the hardware has.

import type { BoxCard } from './boxMirror.js';
import './box-screen.css';

const ACCENT: Record<BoxCard['state'], string> = {
  idle: '#F1BC9F',
  listening: '#F1BC9F',
  thinking: '#F1BC9F',
  review: '#F1BC9F',
  saving: '#F1BC9F',
  saved: '#ADD6C5',
  warn: '#F1BC9F',
  error: '#FFC0B7',
};

function Hummingbird() {
  return (
    <svg class="bs-bird" viewBox="0 0 120 70" aria-hidden="true" fill="none" stroke="#F1BC9F" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20 40 C34 28 52 26 66 32 C76 36 84 34 90 28" />
      <path d="M90 28 C94 24 98 24 102 26 L116 22 L104 30 C100 34 94 34 90 28" />
      <path d="M66 32 C60 18 48 8 34 6 C42 14 48 22 52 30" />
      <path d="M62 34 C66 22 76 12 90 8 C84 16 78 24 74 34" />
      <path d="M20 40 C12 46 8 54 6 64 C16 58 24 52 32 46" />
      <path d="M40 46 C48 52 60 52 70 44" />
      <circle cx="96" cy="26" r="1.6" fill="#1E2430" />
    </svg>
  );
}

export interface VirtualControls {
  readonly caption: string;
  readonly buttonLabel: string;
  readonly cancelLabel: string;
  readonly onPress: () => void;
  readonly onCancel: () => void;
}

export function BoxScreen({ card, virtual }: { card: BoxCard | null; virtual?: VirtualControls }) {
  if (!card) return null;
  const label = [card.title, card.body].filter((s) => s !== '').join('. ');
  const device = (
    <div class="bs-device" data-testid="box-screen" data-state={card.state} role="img" aria-label={label}>
      <div class="bs-screen" style={{ '--bs-accent': ACCENT[card.state] }}>
        <div class="bs-head" aria-hidden="true">
          <span>lend4iu</span>
          <span>{virtual ? 'SIM' : 'USB'}</span>
        </div>
        <div class="bs-title" aria-hidden="true">{card.title}</div>
        <div class="bs-body" aria-hidden="true">{card.body}</div>
        <Hummingbird />
      </div>
      <span class="bs-silk" aria-hidden="true">TPM408-2.8</span>
      {!virtual && <span class="bs-cable" aria-hidden="true" />}
    </div>
  );
  if (!virtual) return device;
  return (
    <div class="vbox" data-testid="vbox">
      {device}
      <p class="vbox-caption" data-testid="vbox-caption">{virtual.caption}</p>
      <div class="vbox-actions">
        <button type="button" class="vbox-button" data-testid="vbox-button" aria-label={virtual.buttonLabel} title={virtual.buttonLabel} onClick={virtual.onPress} />
        <button type="button" class="vbox-cancel" data-testid="vbox-cancel" onClick={virtual.onCancel}>{virtual.cancelLabel}</button>
      </div>
    </div>
  );
}
