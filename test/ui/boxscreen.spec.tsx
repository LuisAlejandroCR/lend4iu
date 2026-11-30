// @vitest-environment jsdom
// boxscreen.spec.tsx: mirrorBox forwards show() and notifies subscribers; BoxScreen draws the card with
// the firmware accent per state and renders nothing without a card.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { mirrorBox } from '../../src/ui/boxMirror.js';
import { BoxScreen } from '../../src/ui/BoxScreen.js';
import type { BoxLike } from '../../src/ui/BoxPanel.js';
import type { BoxStatus, ShowArgs } from '../../src/device/box.js';

afterEach(() => cleanup());

function fake() {
  return {
    status: 'connected' as BoxStatus,
    on: vi.fn(() => () => {}),
    show: vi.fn<(a: ShowArgs) => void>(),
    listen: vi.fn(),
    stop: vi.fn(),
    connect: vi.fn(async () => {}),
  };
}

describe('mirrorBox', () => {
  it('forwards show and notifies subscribers with the same payload', () => {
    const real = fake();
    const m = mirrorBox(real as unknown as BoxLike);
    const seen: unknown[] = [];
    const off = m.subscribe((c) => seen.push(c));
    const card: ShowArgs = { state: 'review', title: 'Review', body: 'Fiado $ 8.000 a Rosa' };
    m.box.show(card);
    expect(real.show).toHaveBeenCalledWith(card);
    expect(seen).toEqual([card]);
    expect(m.current()).toBe(card);
    off();
    m.box.show({ state: 'idle', title: 'x', body: '' });
    expect(seen).toHaveLength(1);
  });

  it('delegates the other members and keeps status live', () => {
    const real = fake();
    const m = mirrorBox(real as unknown as BoxLike);
    m.box.listen();
    m.box.stop();
    void m.box.connect();
    m.box.on('status', () => {});
    expect(real.listen).toHaveBeenCalled();
    expect(real.stop).toHaveBeenCalled();
    expect(real.connect).toHaveBeenCalled();
    expect(real.on).toHaveBeenCalledWith('status', expect.any(Function));
    real.status = 'disconnected';
    expect(m.box.status).toBe('disconnected');
  });
});

describe('BoxScreen', () => {
  it('renders title and body with an accessible label', () => {
    render(<BoxScreen card={{ state: 'review', title: 'Te escuché', body: 'Fiado $ 8.000 a Rosa' }} />);
    const el = screen.getByTestId('box-screen');
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toContain('Te escuché');
    expect(el.getAttribute('aria-label')).toContain('Fiado $ 8.000 a Rosa');
    expect(el.textContent).toContain('Fiado $ 8.000 a Rosa');
  });

  it('uses the saved and error accents', () => {
    const accent = () =>
      (screen.getByTestId('box-screen').querySelector('.bs-screen') as HTMLElement).style.getPropertyValue('--bs-accent').toLowerCase();
    const { rerender } = render(<BoxScreen card={{ state: 'saved', title: 'a', body: 'b' }} />);
    expect(screen.getByTestId('box-screen').getAttribute('data-state')).toBe('saved');
    expect(accent()).toBe('#add6c5');
    rerender(<BoxScreen card={{ state: 'error', title: 'a', body: 'b' }} />);
    expect(accent()).toBe('#ffc0b7');
  });

  it('renders nothing without a card', () => {
    render(<BoxScreen card={null} />);
    expect(screen.queryByTestId('box-screen')).toBeNull();
  });
});
