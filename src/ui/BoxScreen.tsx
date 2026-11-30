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
  return <img class="bs-bird" src="/brand-bird.png" alt="" aria-hidden="true" draggable={false} />;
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
