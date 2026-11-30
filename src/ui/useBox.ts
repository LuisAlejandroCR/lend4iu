// useBox.ts: wires the optional USB box into the app — feeds box events and app context to the pure
// controller and executes its effects (show, listen, transcribe, confirm, cancel). The box only presses
// buttons: confirm goes through the same save path as Guardar, for exactly the draft id on the device.

import { useEffect, useRef } from 'preact/hooks';
import type { AudioClip, PhraseExtractor } from '../ai/types.js';
import { createBoxController, type BoxContext, type ControllerEvent, type Effect } from '../device/controller.js';
import type { BookId } from '../storage/types.js';
import type { Lang, T } from '../i18n/index.js';
import type { VoiceReview } from '../voice/types.js';
import { formatCop } from './format.js';
import type { BoxLike } from './BoxPanel.js';

interface Args {
  readonly box: BoxLike;
  readonly t: T;
  readonly lang: Lang;
  readonly book: BookId;
  readonly extractor: PhraseExtractor;
  readonly online: boolean;
  readonly draftId: string | null;
  readonly getReview: () => VoiceReview | null;
  readonly reviewSig: string | null;
  readonly boxStatus: string;
  readonly proposeSpoken: (phrase: string, amountOnly: boolean, signal: AbortSignal) => Promise<'proposed' | 'unusable' | 'none'>;
  readonly closeDraft: () => void;
}

function draftIdOf(review: VoiceReview): string | null {
  try {
    const parsed: unknown = JSON.parse(review.fingerprint);
    return Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : null;
  } catch {
    return null;
  }
}

const BODY_MAX = 60;

/** "Fiado $ 12.000 · Rosa Pérez": the amount is never cut; only the customer name is shortened to fit the box body. */
export function boxSummary(t: T, review: Pick<VoiceReview, 'kind' | 'amountCop' | 'customer'>): string {
  const head = `${review.kind === 'charge' ? t('boxKindCharge') : t('boxKindPayment')} ${formatCop(review.amountCop).replace(/\s/g, ' ')}`;
  const frame = [...t('box.reviewHint', { summary: '' })].length;
  const room = BODY_MAX - frame - [...head].length - 3;
  const name = [...review.customer];
  if (room < 2) return head;
  const shown = name.length <= room ? review.customer : `${name.slice(0, room - 1).join('').trimEnd()}…`;
  return `${head} · ${shown}`;
}

export function useBox(args: Args): void {
  const controller = useRef(createBoxController());
  const latest = useRef(args);
  latest.current = args;
  const skipContext = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function context(): BoxContext {
    const a = latest.current;
    const review = a.getReview();
    const confirmable = review !== null && a.draftId !== null && draftIdOf(review) === a.draftId;
    const summary = review ? boxSummary(a.t, review) : undefined;
    return {
      book: a.book,
      hasDraft: a.draftId !== null,
      draftId: a.draftId,
      confirmable,
      online: a.online,
      transcribeAvailable: a.book === 'demo' && a.extractor.configured && typeof a.extractor.transcribe === 'function',
      ...(summary ? { summary } : {}),
    };
  }

  function text(key: Parameters<T>[0], params?: Parameters<T>[1]): string {
    return latest.current.t(key, params);
  }

  function run(effects: Effect[]): void {
    const a = latest.current;
    for (const effect of effects) {
      switch (effect.t) {
        case 'send':
          if (effect.cmd === 'listen') a.box.listen();
          else a.box.stop();
          break;
        case 'show':
          a.box.show({
            state: effect.state,
            title: text(effect.title.key, effect.title.params),
            body: effect.body ? text(effect.body.key, effect.body.params) : '',
            ...(effect.draftId !== undefined ? { draftId: effect.draftId } : {}),
          });
          break;
        case 'transcribe':
          void transcribe(effect.clip);
          break;
        case 'confirm':
          void confirm(effect.draftId);
          break;
        case 'cancel':
          abort.current?.abort();
          a.closeDraft();
          break;
        case 'settle': {
          if (settleTimer.current !== null) clearTimeout(settleTimer.current);
          const token = effect.token;
          settleTimer.current = setTimeout(() => {
            settleTimer.current = null;
            dispatch({ t: 'settle', token });
          }, effect.ms);
          break;
        }
      }
    }
  }

  function dispatch(event: ControllerEvent): void {
    run(controller.current.handle(event, context()));
  }

  async function transcribe(clip: AudioClip): Promise<void> {
    const a = latest.current;
    const own = new AbortController();
    abort.current?.abort();
    abort.current = own;
    try {
      if (a.book !== 'demo') {
        dispatch({ t: 'failed' });
        return;
      }
      const result = await a.extractor.transcribe?.({ audio: clip, lang: a.lang, book: a.book, signal: own.signal });
      if (own.signal.aborted) return;
      if (!result || !result.ok || result.text.trim() === '') {
        dispatch({ t: 'failed' });
        return;
      }
      await latest.current.proposeSpoken(result.text, false, own.signal);
      // A usable draft already moved the box through the context event; anything else is not understood.
      if (!own.signal.aborted) dispatch({ t: 'failed' });
    } catch {
      if (!own.signal.aborted) dispatch({ t: 'failed' });
    }
  }

  async function confirm(draftId: string): Promise<void> {
    const review = latest.current.getReview();
    let balance: number | null = null;
    if (review && draftIdOf(review) === draftId) {
      try {
        balance = await review.confirm();
      } catch {
        balance = null;
      }
    }
    if (balance === null) {
      dispatch({ t: 'saveFailed' });
      return;
    }
    skipContext.current = true;
    dispatch({ t: 'saved', balance: formatCop(balance) });
  }

  useEffect(() => {
    const { box } = latest.current;
    const offs = [
      box.on('button', ({ press }) => dispatch({ t: 'button', press })),
      box.on('audio', (clip) => dispatch({ t: 'audio', clip })),
      box.on('audioFailed', () => dispatch({ t: 'audioFailed' })),
      box.on('disconnect', () => dispatch({ t: 'disconnected' })),
      box.on('hello', () => dispatch({ t: 'hello' })),
    ];
    return () => {
      for (const off of offs) off();
      abort.current?.abort();
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    };
  }, [args.box]);

  useEffect(() => {
    if (args.boxStatus !== 'connected') return;
    if (skipContext.current) {
      skipContext.current = false;
      return;
    }
    dispatch({ t: 'context' });
  }, [args.boxStatus, args.book, args.draftId, args.reviewSig, args.online, args.lang]);
}
