// controller.ts: pure state machine that maps box events plus app context to commands and effects.
// No Preact, no I/O: the UI feeds events in and executes the returned effects. Texts are i18n keys, not strings.
// Every flow the box starts ends on the box with a terminal ("result") card that returns to the idle card.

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
  | 'box.saveFailed'
  | 'box.missingCustomer'
  | 'box.missingAmount'
  | 'box.whichCustomer'
  | 'box.unknownCustomer'
  | 'box.missingKind'
  | 'box.cantSave'
  | 'box.retryHint'
  | 'box.closerHint';

/** Why a box-started draft cannot be confirmed on the box; null means no specific reason. */
export type DraftIssue = 'customer' | 'amount' | 'ambiguous' | 'notFound' | 'kind';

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
  /** The last draft the web closed (saved with Guardar or cancelled), so the box can show how it ended. */
  readonly ended?: { readonly draftId: string; readonly outcome: 'saved' | 'cancelled'; readonly balance?: string };
}

export type ControllerEvent =
  | { readonly t: 'button'; readonly press: PressKind }
  | { readonly t: 'audio'; readonly clip: AudioClip }
  | { readonly t: 'audioFailed' }
  /** The web heard no speech while listening: stop the box and show not-understood, without transcribing. */
  | { readonly t: 'noSpeech' }
  | { readonly t: 'context' }
  | { readonly t: 'failed' }
  | { readonly t: 'proposed'; readonly issue: DraftIssue | null }
  | { readonly t: 'resultDone' }
  | { readonly t: 'saved'; readonly balance?: string }
  | { readonly t: 'saveFailed' }
  | { readonly t: 'disconnected' }
  | { readonly t: 'hello' };

export type Effect =
  | { readonly t: 'send'; readonly cmd: 'listen' | 'stop' }
  | {
      readonly t: 'show';
      readonly state: BoxState;
      readonly title: BoxText;
      readonly body?: BoxText;
      readonly draftId?: string;
      /** Terminal card: the UI returns the box to the idle card after a short hold. */
      readonly hold?: true;
    }
  | { readonly t: 'transcribe'; readonly clip: AudioClip }
  | { readonly t: 'confirm'; readonly draftId: string }
  | { readonly t: 'cancel'; readonly draftId: string | null };

type Phase = 'idle' | 'listening' | 'awaiting_audio' | 'transcribing' | 'saving' | 'result';

export interface BoxController {
  handle(event: ControllerEvent, ctx: BoxContext): Effect[];
  readonly phase: Phase;
}

const ISSUE_KEYS: Record<DraftIssue, BoxTextKey> = {
  customer: 'box.missingCustomer',
  amount: 'box.missingAmount',
  ambiguous: 'box.whichCustomer',
  notFound: 'box.unknownCustomer',
  kind: 'box.missingKind',
};

function warn(state: BoxState, title: BoxTextKey): Effect {
  return { t: 'show', state, title: { key: title } };
}

export function createBoxController(): BoxController {
  let phase: Phase = 'idle';
  let shownDraft: string | null = null;
  /** The draft the box itself started by voice; only those are closed by the box when they cannot be saved. */
  let boxDraft: string | null = null;
  /** The draft open when the current result card appeared; a different one ends the card early. */
  let heldDraft: string | null = null;
  const confirmed = new Set<string>();

  function isConfirmable(ctx: BoxContext): boolean {
    return ctx.hasDraft && ctx.draftId !== null && ctx.confirmable && !confirmed.has(ctx.draftId);
  }

  /** A terminal card: it returns to the idle card by itself (resultDone) and never confirms anything. */
  function result(state: BoxState, key: BoxTextKey, ctx: BoxContext, params?: BoxText['params'], body?: BoxTextKey): Effect {
    phase = 'result';
    heldDraft = ctx.draftId;
    shownDraft = null;
    boxDraft = null;
    return {
      t: 'show',
      state,
      title: params ? { key, params } : { key },
      ...(body ? { body: { key: body } } : {}),
      hold: true,
    };
  }

  function idleCard(): Effect {
    return { t: 'show', state: 'idle', title: { key: 'box.idle' }, body: { key: 'box.idleHint' } };
  }

  function resync(ctx: BoxContext): Effect[] {
    if (shownDraft !== null && !ctx.hasDraft && ctx.ended?.draftId === shownDraft) {
      if (ctx.ended.outcome === 'saved') {
        return [result('saved', 'box.saved', ctx, ctx.ended.balance !== undefined ? { balance: ctx.ended.balance } : undefined)];
      }
      return [result('idle', 'box.cancelled', ctx)];
    }
    if (isConfirmable(ctx) && ctx.draftId !== null) {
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
    return [idleCard()];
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
      case 'result':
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
      phase = 'idle';
      return resync(ctx);
    }
    if (ctx.book === 'private') return [result('warn', 'box.private', ctx)];
    if (!ctx.online) return [result('warn', 'box.offline', ctx)];
    if (!ctx.transcribeAvailable) return [result('warn', 'box.noTranscribe', ctx)];
    phase = 'listening';
    return [{ t: 'send', cmd: 'listen' }, { t: 'show', state: 'listening', title: { key: 'box.listening' }, body: { key: 'box.listeningHint' } }];
  }

  function longPress(ctx: BoxContext): Effect[] {
    if (phase === 'saving') return [];
    const out: Effect[] = [];
    if (phase === 'listening') out.push({ t: 'send', cmd: 'stop' });
    out.push({ t: 'cancel', draftId: ctx.draftId }, result('idle', 'box.cancelled', ctx));
    return out;
  }

  function audio(clip: AudioClip, ctx: BoxContext): Effect[] {
    if (phase !== 'listening' && phase !== 'awaiting_audio') return [];
    if (ctx.book === 'private') return [result('warn', 'box.private', ctx)];
    if (!ctx.online) return [result('warn', 'box.offline', ctx)];
    if (!ctx.transcribeAvailable) return [result('warn', 'box.noTranscribe', ctx)];
    phase = 'transcribing';
    return [warn('thinking', 'box.thinking'), { t: 'transcribe', clip }];
  }

  function notUnderstood(ctx: BoxContext): Effect {
    // Only here is the mic the likely problem (nothing heard, or nothing usable), so only here: come closer.
    return result('error', 'box.notUnderstood', ctx, undefined, 'box.closerHint');
  }

  function onContext(ctx: BoxContext): Effect[] {
    switch (phase) {
      case 'saving':
      case 'listening':
      case 'awaiting_audio':
        return [];
      case 'transcribing':
        // A draft the box can confirm already arrived; anything else waits for proposed / failed.
        if (!isConfirmable(ctx)) return [];
        boxDraft = ctx.draftId;
        phase = 'idle';
        return resync(ctx);
      case 'result':
        if (ctx.hasDraft && ctx.draftId !== heldDraft) {
          phase = 'idle';
          return resync(ctx);
        }
        return [];
      case 'idle':
        return resync(ctx);
    }
  }

  return {
    get phase() {
      return phase;
    },
    handle(event, ctx) {
      switch (event.t) {
        case 'button':
          return event.press === 'short' ? shortPress(ctx) : longPress(ctx);
        case 'audio':
          return audio(event.clip, ctx);
        case 'noSpeech':
          if (phase !== 'listening') return [];
          return [{ t: 'send', cmd: 'stop' }, notUnderstood(ctx)];
        case 'audioFailed':
          if (phase === 'listening' || phase === 'awaiting_audio') return [notUnderstood(ctx)];
          return [];
        case 'context':
          return onContext(ctx);
        case 'failed':
          if (phase !== 'transcribing') return [];
          return [notUnderstood(ctx)];
        case 'proposed': {
          if (phase !== 'transcribing') return [];
          if (isConfirmable(ctx)) {
            boxDraft = ctx.draftId;
            phase = 'idle';
            return resync(ctx);
          }
          const out: Effect[] = [];
          if (ctx.hasDraft) out.push({ t: 'cancel', draftId: ctx.draftId });
          out.push(result('error', event.issue ? ISSUE_KEYS[event.issue] : 'box.cantSave', ctx, undefined, 'box.retryHint'));
          return out;
        }
        case 'saved':
          if (phase !== 'saving') return [];
          return [result('saved', 'box.saved', ctx, event.balance === undefined ? undefined : { balance: event.balance })];
        case 'saveFailed': {
          if (phase !== 'saving') return [];
          if (ctx.draftId !== null) confirmed.delete(ctx.draftId);
          const own = ctx.draftId !== null && ctx.draftId === boxDraft;
          const card = result('error', 'box.saveFailed', ctx);
          // A box-started draft is closed (the user repeats by voice); a web-started one stays and shows again as review.
          return own ? [{ t: 'cancel', draftId: ctx.draftId }, card] : [card];
        }
        case 'resultDone':
          if (phase !== 'result') return [];
          phase = 'idle';
          return resync(ctx);
        case 'hello':
          // The box rebooted: drop any in-progress capture like a disconnect and redraw; a save in flight is left to finish (confirmed ids stay, so no duplicate).
          if (phase === 'saving') return [];
          if (phase === 'transcribing') {
            phase = 'idle';
            shownDraft = null;
            boxDraft = null;
            return [{ t: 'cancel', draftId: ctx.draftId }, idleCard()];
          }
          phase = 'idle';
          shownDraft = null;
          boxDraft = null;
          return resync(ctx);
        case 'disconnected':
          phase = 'idle';
          shownDraft = null;
          boxDraft = null;
          heldDraft = null;
          return [];
      }
    },
  };
}
