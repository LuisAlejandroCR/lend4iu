// boxMirror.ts: wraps a BoxLike so every show() call is forwarded to the real box and also recorded.
// Subscribers get the last card the physical screen was told to display; everything else delegates.

import type { ShowArgs } from '../device/box.js';
import type { BoxLike } from './BoxPanel.js';

export type BoxCard = ShowArgs;

export interface BoxMirror {
  readonly box: BoxLike;
  subscribe(fn: (card: BoxCard | null) => void): () => void;
  current(): BoxCard | null;
}

export function mirrorBox(box: BoxLike): BoxMirror {
  let last: BoxCard | null = null;
  const subs = new Set<(card: BoxCard | null) => void>();
  const wrapped: BoxLike = {
    on: (event, handler) => box.on(event, handler),
    show: (args) => {
      last = args;
      for (const fn of [...subs]) fn(args);
      box.show(args);
    },
    listen: () => box.listen(),
    stop: () => box.stop(),
    connect: () => box.connect(),
    get status() {
      return box.status;
    },
  };
  return {
    box: wrapped,
    current: () => last,
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}
