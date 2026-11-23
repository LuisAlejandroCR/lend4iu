// useBox.ts: wires the optional USB box into the app — feeds box events and app context to the pure
// controller and executes its effects (show, listen, transcribe, confirm, cancel). The box only presses
// buttons: confirm goes through the same save path as Guardar, for exactly the draft id on the device.

import { useEffect, useRef } from 'preact/hooks';
import type { AudioClip, PhraseExtractor } from '../ai/types.js';
import { createBoxController, type BoxContext, type BoxTextKey, type ControllerEvent, type DraftIssue, type Effect } from '../device/controller.js';
import { createEndpointer, NO_SPEECH_MS } from '../device/endpoint.js';
import type { BookId } from '../storage/types.js';
import type { Lang, MessageKey, T } from '../i18n/index.js';
import type { VoiceReview } from '../voice/types.js';
import type { Narrator } from '../voice/narrator.js';
import { spokenNumber } from '../voice/speech.js';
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
  readonly proposeSpoken: (phrase: string, amountOnly: boolean, signal: AbortSignal) => Promise<{ outcome: 'proposed' | 'unusable' | 'none'; issue: DraftIssue | null }>;
  /** The last draft the web closed, so the box can end a review it was showing with the right card. */
  readonly getDraftEnd: () => { draftId: string; outcome: 'saved' | 'cancelled'; balanceCop?: number } | null;
  readonly closeDraft: () => void;
  readonly narrator: Narrator;
  readonly narrationOn: boolean;
  /** Notebook customer names, sent as spelling hints with the audio. */
  readonly customers: readonly string[];
  /** What the transcription heard, shown under the composer; null clears it when a new capture starts. */
  readonly onHeard: (text: string | null) => void;
}

const SPOKEN_KEYS: Partial<Record<BoxTextKey, MessageKey>> = {
  'box.listening': 'boxSay_listening',
  'box.thinking': 'boxSay_thinking',
  'box.notUnderstood': 'boxSay_notUnderstood',
  'box.cancelled': 'boxSay_cancelled',
  'box.offline': 'boxSay_offline',
  'box.private': 'boxSay_private',
  'box.noTranscribe': 'boxSay_noTranscribe',
  'box.saveFailed': 'boxSay_saveFailed',
  'box.blocked': 'boxSay_blocked',
  'box.missingCustomer': 'boxSay_missingCustomer',
  'box.missingAmount': 'boxSay_missingAmount',
  'box.whichCustomer': 'boxSay_whichCustomer',
  'box.unknownCustomer': 'boxSay_unknownCustomer',
  'box.missingKind': 'boxSay_missingKind',
  'box.cantSave': 'boxSay_cantSave',
};

const BOX_EVENTS: ReadonlyArray<ControllerEvent['t']> = ['button', 'audio', 'audioFailed', 'failed', 'proposed', 'saved', 'saveFailed'];

function draftIdOf(review: VoiceReview): string | null {
  try {
    const parsed: unknown = JSON.parse(review.fingerprint);
    return Array.isArray(parsed) && typeof parsed[0] === 'string' ? parsed[0] : null;
  } catch {
    return null;
  }
}

const BODY_MAX = 60;
/** Terminal cards (saved, cancelled, errors, warnings) return to the idle card after this long unless something else happens first. */
export const RESULT_HOLD_MS = 4_000;
/** With nobody speaking, the mic is still kept open at least this long, even if the spoken cue used up most of NO_SPEECH_MS. */
export const MIN_OPEN_MIC_MS = 2_000;
/** Upper bound on how long the box waits for the spoken "listening" line before it starts recording. */
export const LISTEN_CUE_MAX_MS = 3_000;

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
  const awaitingTranscript = useRef(false);
  const lastReview = useRef<string | null>(null);
  const lastKey = useRef<BoxTextKey | null>(null);
  const saved = useRef<{ name: string; balance: number } | null>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingListen = useRef<(() => void) | null>(null);
  const endpointer = useRef(createEndpointer());
  /** The web stopped the box because nobody spoke: the clip that follows is not sent to transcribe. */
  const silentStop = useRef(false);
  /** When the user pressed to talk: the no-speech limit counts from the press, not from when the mic opened. */
  const pressedAt = useRef(0);

  function clearResultTimer(): void {
    if (resultTimer.current) clearTimeout(resultTimer.current);
    resultTimer.current = null;
  }

  /** Sends a deferred listen right away (another box event arrived first) so the box never misses its stop. */
  function flushListen(): void {
    const send = pendingListen.current;
    pendingListen.current = null;
    send?.();
  }

  /** The spoken cue plays before the box opens its mic, so the computer speaker is not recorded with the phrase. */
  function startListening(): void {
    const a = latest.current;
    endpointer.current.reset();
    silentStop.current = false;
    pressedAt.current = Date.now();
    if (!a.narrationOn) {
      a.box.listen();
      return;
    }
    let sent = false;
    const send = () => {
      if (sent) return;
      sent = true;
      if (pendingListen.current === send) pendingListen.current = null;
      clearTimeout(cap);
      if (controller.current.phase === 'listening') latest.current.box.listen();
    };
    const cap = setTimeout(send, LISTEN_CUE_MAX_MS);
    pendingListen.current = send;
    lastKey.current = 'box.listening';
    lastReview.current = null;
    void a.narrator.say(a.t('boxSay_listening'), a.lang, a.book === 'private' ? { localOnly: true } : undefined).then(send);
  }

  function context(): BoxContext {
    const a = latest.current;
    const review = a.getReview();
    const confirmable = review !== null && a.draftId !== null && draftIdOf(review) === a.draftId;
    const summary = review ? boxSummary(a.t, review) : undefined;
    const end = a.getDraftEnd();
    return {
      book: a.book,
      hasDraft: a.draftId !== null,
      draftId: a.draftId,
      confirmable,
      online: a.online,
      transcribeAvailable: a.book === 'demo' && a.extractor.configured && typeof a.extractor.transcribe === 'function',
      ...(summary ? { summary } : {}),
      ...(end
        ? { ended: { draftId: end.draftId, outcome: end.outcome, ...(end.balanceCop !== undefined ? { balance: formatCop(end.balanceCop) } : {}) } }
        : {}),
    };
  }

  function text(key: Parameters<T>[0], params?: Parameters<T>[1]): string {
    return latest.current.t(key, params);
  }

  function narrate(effect: Extract<Effect, { t: 'show' }>, event: ControllerEvent): void {
    const a = latest.current;
    const key = effect.title.key;
    const afterTranscript = event.t === 'context' && key === 'box.review' && awaitingTranscript.current;
    if (!afterTranscript && !BOX_EVENTS.includes(event.t)) return;
    let line: string | null = null;
    const spoken = SPOKEN_KEYS[key];
    if (key === 'box.listening' && lastKey.current === key && pendingListen.current) return;
    if (spoken) {
      if (key === 'box.thinking' && lastKey.current === key) return;
      line = a.t(spoken);
    } else if (key === 'box.review') {
      const review = a.getReview();
      if (!review || event.t === 'saveFailed') return;
      if (effect.draftId !== undefined && lastReview.current === effect.draftId) return;
      lastReview.current = effect.draftId ?? null;
      awaitingTranscript.current = false;
      line = a.t('boxSay_review', {
        kind: a.t(review.kind === 'charge' ? 'kindCharge' : 'kindPayment'),
        amount: spokenNumber(a.lang, review.amountCop), name: review.customer,
      });
    } else if (key === 'box.saved') {
      if (!saved.current) return;
      line = a.t('boxSay_saved', { name: saved.current.name, balance: spokenNumber(a.lang, saved.current.balance) });
    }
    if (line === null) return;
    if (key !== 'box.review') lastReview.current = null;
    lastKey.current = key;
    if (a.narrationOn) a.narrator.say(line, a.lang, a.book === 'private' ? { localOnly: true } : undefined);
  }

  function run(effects: Effect[], event: ControllerEvent): void {
    const a = latest.current;
    for (const effect of effects) {
      switch (effect.t) {
        case 'send':
          if (effect.cmd === 'listen') startListening();
          else a.box.stop();
          break;
        case 'show':
          a.box.show({
            state: effect.state,
            title: text(effect.title.key, effect.title.params),
            body: effect.body ? text(effect.body.key, effect.body.params) : '',
            ...(effect.draftId !== undefined ? { draftId: effect.draftId } : {}),
          });
          narrate(effect, event);
          break;
        case 'transcribe':
          awaitingTranscript.current = true;
          void transcribe(effect.clip);
          break;
        case 'confirm':
          void confirm(effect.draftId);
          break;
        case 'cancel':
          awaitingTranscript.current = false;
          abort.current?.abort();
          a.closeDraft();
          break;
      }
    }
  }

  function dispatch(event: ControllerEvent): void {
    if (event.t === 'disconnected' || event.t === 'hello') {
      clearResultTimer();
      pendingListen.current = null;
    } else if (event.t === 'button' || event.t === 'audio' || event.t === 'audioFailed') {
      clearResultTimer();
      flushListen();
    }
    const effects = controller.current.handle(event, context());
    run(effects, event);
    const shown = effects.filter((effect): effect is Extract<Effect, { t: 'show' }> => effect.t === 'show').pop();
    if (shown) {
      // Only a new card moves the timer: context events that change nothing must not cancel a running hold.
      clearResultTimer();
      if (shown.hold) {
        resultTimer.current = setTimeout(() => {
          resultTimer.current = null;
          if (latest.current.boxStatus === 'connected') dispatch({ t: 'resultDone' });
        }, RESULT_HOLD_MS);
      }
    }
    if (event.t === 'failed' || event.t === 'audioFailed') awaitingTranscript.current = false;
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
      a.onHeard(null);
      const result = await a.extractor.transcribe?.({ audio: clip, lang: a.lang, book: a.book, signal: own.signal, customers: a.customers });
      if (own.signal.aborted) return;
      if (!result || !result.ok || result.text.trim() === '') {
        dispatch({ t: 'failed' });
        return;
      }
      latest.current.onHeard(result.text.trim());
      const proposal = await latest.current.proposeSpoken(result.text, false, own.signal);
      if (own.signal.aborted) return;
      // The controller decides: a confirmable draft goes to review, any other draft is closed with a "falta ..." card.
      if (proposal.outcome === 'proposed') dispatch({ t: 'proposed', issue: proposal.issue });
      else dispatch({ t: 'failed' });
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
    saved.current = review ? { name: review.customer, balance } : null;
    dispatch({ t: 'saved', balance: formatCop(balance) });
  }

  useEffect(() => {
    const { box } = latest.current;
    const offs = [
      box.on('button', ({ press }) => dispatch({ t: 'button', press })),
      box.on('audioChunk', ({ seq, pcm }) => {
        if (controller.current.phase !== 'listening') return;
        if (seq === 0) endpointer.current.reset();
        const ep = endpointer.current;
        let decision = ep.push(pcm);
        if (decision === null && !ep.heardSpeech && ep.elapsedMs >= MIN_OPEN_MIC_MS && Date.now() - pressedAt.current >= NO_SPEECH_MS) decision = 'no_speech';
        if (decision === null) return;
        if (import.meta.env.DEV) console.debug('[lend4iu] box stop', decision, `audio ${ep.elapsedMs} ms`, `since press ${Date.now() - pressedAt.current} ms`);
        // Same as a short press: the box stops and sends what it has.
        silentStop.current = decision === 'no_speech';
        dispatch({ t: 'button', press: 'short' });
      }),
      box.on('audio', (clip) => {
        if (silentStop.current) {
          silentStop.current = false;
          dispatch({ t: 'audioFailed' });
          return;
        }
        dispatch({ t: 'audio', clip });
      }),
      box.on('audioFailed', () => dispatch({ t: 'audioFailed' })),
      box.on('disconnect', () => dispatch({ t: 'disconnected' })),
      box.on('hello', () => dispatch({ t: 'hello' })),
    ];
    return () => {
      for (const off of offs) off();
      abort.current?.abort();
      clearResultTimer();
      pendingListen.current = null;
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
