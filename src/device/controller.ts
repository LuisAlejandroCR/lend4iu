// controller.ts: pure state machine that maps box events plus app context to commands and effects.
// No Preact, no I/O: the UI feeds events in and executes the returned effects. Texts are i18n keys, not strings.

import type { AudioClip } from '../ai/types.js';
import type { BookId } from '../storage/types.js';
import type { BoxState, PressKind } from './protocol.js';

export type BoxTextKey =
  | 'box.idle'
  | 'box.idleHint'
  | 'box.listening'
  | 'box.listeningHint'
  | 'box.thinking'
  | 'box.review'
  | 'box.reviewHint'
  | 'box.saving'
  | 'box.saved'
  | 'box.cancelled'
  | 'box.offline'
  | 'box.private'
  | 'box.noTranscribe'
  | 'box.blocked'
  | 'box.notUnderstood'
  | 'box.saveFailed';

export interface BoxText {
  readonly key: BoxTextKey;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface BoxContext {
  readonly book: BookId;
  readonly hasDraft: boolean;
  readonly draftId: string | null;
  readonly confirmable: boolean;
  readonly online: boolean;
  readonly transcribeAvailable: boolean;
  /** Short human summary of the draft, passed through as the {summary} param of box.reviewHint (the body the box draws the amount from). */
  readonly summary?: string;
}

export type ControllerEvent =
  | { readonly t: 'button'; readonly press: PressKind }
  | { readonly t: 'audio'; readonly clip: AudioClip }
  | { readonly t: 'audioFailed' }
  | { readonly t: 'context' }
  | { readonly t: 'failed' }
  | { readonly t: 'saved'; readonly balance?: string }
  | { readonly t: 'saveFailed' }
  | { readonly t: 'disconnected' }
  | { readonly t: 'hello' }
  | { readonly t: 'settle'; readonly token: number };

export type Effect =
  | { readonly t: 'send'; readonly cmd: 'listen' | 'stop' }
  | {
      readonly t: 'show';
      readonly state: BoxState;
      readonly title: BoxText;
      readonly body?: BoxText;
      readonly draftId?: string;
    }
  | { readonly t: 'transcribe'; readonly clip: AudioClip }
  | { readonly t: 'confirm'; readonly draftId: string }
  | { readonly t: 'cancel'; readonly draftId: string | null }
  /** Feed back `{ t: 'settle', token }` after `ms`; the controller ignores it if any other event came first. */
  | { readonly t: 'settle'; readonly ms: number; readonly token: number };

type Phase = 'idle' | 'listening' | 'awaiting_audio' | 'transcribing' | 'saving';

export interface BoxController {
  handle(event: ControllerEvent, ctx: BoxContext): Effect[];
  readonly phase: Phase;
}

/** How long an ending card (saved, not understood, offline, cancelled…) stays before the box returns to the start screen. */
export const SETTLE_MS = 4000;

function warn(state: BoxState, title: BoxTextKey): Effect {
  return { t: 'show', state, title: { key: title } };
}

export function createBoxController(): BoxController {
  let phase: Phase = 'idle';
  let shownDraft: string | null = null;
  const confirmed = new Set<string>();
  let token = 0;

  function ending(...shown: Effect[]): Effect[] {
    return [...shown, { t: 'settle', ms: SETTLE_MS, token }];
  }

  function resync(ctx: BoxContext): Effect[] {
    if (ctx.hasDraft && ctx.draftId !== null && ctx.confirmable && !confirmed.has(ctx.draftId)) {
      shownDraft = ctx.draftId;
      return [
        {
          t: 'show',
          state: 'review',
          title: { key: 'box.review' },
          body: { key: 'box.reviewHint', params: { summary: ctx.summary ?? '' } },
          draftId: ctx.draftId,
        },
      ];
    }
    shownDraft = null;
    if (ctx.hasDraft) return [warn('warn', 'box.blocked')];
    return [{ t: 'show', state: 'idle', title: { key: 'box.idle' }, body: { key: 'box.idleHint' } }];
  }

  function shortPress(ctx: BoxContext): Effect[] {
    switch (phase) {
      case 'saving':
      case 'transcribing':
      case 'awaiting_audio':
        return [];
      case 'listening':
        phase = 'awaiting_audio';
        return [{ t: 'send', cmd: 'stop' }, warn('thinking', 'box.thinking')];
      case 'idle':
        break;
    }
    if (ctx.hasDraft) {
      if (ctx.draftId !== null && ctx.confirmable && ctx.draftId === shownDraft && !confirmed.has(ctx.draftId)) {
        confirmed.add(ctx.draftId);
        phase = 'saving';
        return [
          { t: 'confirm', draftId: ctx.draftId },
          { t: 'show', state: 'saving', title: { key: 'box.saving' }, draftId: ctx.draftId },
        ];
      }
      return resync(ctx);
    }
    if (ctx.book === 'private') return ending(warn('warn', 'box.private'));
    if (!ctx.online) return ending(warn('warn', 'box.offline'));
    if (!ctx.transcribeAvailable) return ending(warn('warn', 'box.noTranscribe'));
    phase = 'listening';
    return [{ t: 'send', cmd: 'listen' }, { t: 'show', state: 'listening', title: { key: 'box.listening' }, body: { key: 'box.listeningHint' } }];
  }

  function longPress(ctx: BoxContext): Effect[] {
    if (phase === 'saving') return [];
    const wasListening = phase === 'listening';
    phase = 'idle';
    shownDraft = null;
    const out: Effect[] = [];
    if (wasListening) out.push({ t: 'send', cmd: 'stop' });
    out.push({ t: 'cancel', draftId: ctx.draftId });
    return [...out, ...ending(warn('idle', 'box.cancelled'))];
  }

  function audio(clip: AudioClip, ctx: BoxContext): Effect[] {
    if (phase !== 'listening' && phase !== 'awaiting_audio') return [];
    if (ctx.book === 'private') {
      phase = 'idle';
      return ending(warn('warn', 'box.private'));
    }
    if (!ctx.online) {
      phase = 'idle';
      return ending(warn('warn', 'box.offline'));
    }
    if (!ctx.transcribeAvailable) {
      phase = 'idle';
      return ending(warn('warn', 'box.noTranscribe'));
    }
    phase = 'transcribing';
    return [warn('thinking', 'box.thinking'), { t: 'transcribe', clip }];
  }

  return {
    get phase() {
      return phase;
    },
    handle(event, ctx) {
      if (event.t === 'settle') {
        if (event.token !== token || phase !== 'idle') return [];
        token++;
        return resync(ctx);
      }
      token++;
      switch (event.t) {
        case 'button':
          return event.press === 'short' ? shortPress(ctx) : longPress(ctx);
        case 'audio':
          return audio(event.clip, ctx);
        case 'audioFailed':
          if (phase === 'listening' || phase === 'awaiting_audio') {
            phase = 'idle';
            return ending(warn('error', 'box.notUnderstood'));
          }
          return [];
        case 'context':
          if (phase === 'saving' || phase === 'listening' || phase === 'awaiting_audio') return [];
          phase = 'idle';
          return resync(ctx);
        case 'failed':
          if (phase !== 'transcribing') return [];
          phase = 'idle';
          return ending(warn('error', 'box.notUnderstood'));
        case 'saved': {
          if (phase !== 'saving') return [];
          phase = 'idle';
          shownDraft = null;
          const body: BoxText =
            event.balance === undefined ? { key: 'box.saved' } : { key: 'box.saved', params: { balance: event.balance } };
          return ending({ t: 'show', state: 'saved', title: body });
        }
        case 'saveFailed': {
          if (phase !== 'saving') return [];
          phase = 'idle';
          if (ctx.draftId !== null) confirmed.delete(ctx.draftId);
          return [warn('error', 'box.saveFailed'), ...resync(ctx)];
        }
        case 'hello':
          // The box rebooted: drop any in-progress capture like a disconnect and redraw; a save in flight is left to finish (confirmed ids stay, so no duplicate).
          if (phase === 'saving') return [];
          phase = 'idle';
          shownDraft = null;
          return resync(ctx);
        case 'disconnected':
          phase = 'idle';
          shownDraft = null;
          return [];
      }
    },
  };
}
