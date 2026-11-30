// @vitest-environment jsdom
// privatecover.spec.tsx: PrivateCover timing — hold then open then onDone once, click skip, reduced-motion path.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { COVER_OPEN_MS, PrivateCover } from '../../src/ui/PrivateCover.js';

const labels = { label: 'Private notebook', tag: 'Private tag', caption: 'Never leaves' };

function mockReduced(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  vi.useFakeTimers();
  mockReduced(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('PrivateCover', () => {
  it('renders the label text and aria-label', () => {
    render(<PrivateCover labels={labels} onDone={() => {}} />);
    expect(screen.getByTestId('private-cover').getAttribute('aria-label')).toBe('Private notebook');
    expect(screen.getByText('Private tag')).toBeTruthy();
    expect(screen.getByText(/Never leaves/)).toBeTruthy();
  });

  it('opens after holdMs and calls onDone once after the open duration', () => {
    const onDone = vi.fn();
    render(<PrivateCover labels={labels} onDone={onDone} holdMs={1000} />);
    act(() => void vi.advanceTimersByTime(999));
    expect(screen.getByTestId('private-cover').classList.contains('opening')).toBe(false);
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByTestId('private-cover').classList.contains('opening')).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(COVER_OPEN_MS));
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(5000));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('click skips immediately and calls onDone once', () => {
    const onDone = vi.fn();
    render(<PrivateCover labels={labels} onDone={onDone} holdMs={1000} />);
    fireEvent.click(screen.getByTestId('private-cover'));
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(5000));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('Escape skips immediately', () => {
    const onDone = vi.fn();
    render(<PrivateCover labels={labels} onDone={onDone} holdMs={1000} />);
    fireEvent.keyDown(screen.getByTestId('private-cover'), { key: 'Escape' });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('reduced motion calls onDone after holdMs without the opening phase', () => {
    mockReduced(true);
    const onDone = vi.fn();
    render(<PrivateCover labels={labels} onDone={onDone} holdMs={1000} />);
    act(() => void vi.advanceTimersByTime(999));
    expect(onDone).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('private-cover').classList.contains('opening')).toBe(false);
  });

  it('does not call onDone after unmount', () => {
    const onDone = vi.fn();
    const { unmount } = render(<PrivateCover labels={labels} onDone={onDone} holdMs={1000} />);
    unmount();
    act(() => void vi.advanceTimersByTime(5000));
    expect(onDone).not.toHaveBeenCalled();
  });
});
