// VoiceControl.tsx: chat-style composer — [+ manual] [text field] [hold-to-talk mic | send arrow once text is typed],
// with the voice phase and AI status pill under it. Holds the mic session between presses and delegates each utterance.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { PhraseExtractor } from '../ai/types.js';
import type { Lang, T } from '../i18n/index.js';
import type { BookId } from '../storage/types.js';
import { browserVoice } from '../voice/browser.js';
import { createVoiceConversation, type VoiceConversation, type VoicePhase } from '../voice/session.js';
import type { VoicePlatform, VoiceReview, VoiceSession } from '../voice/types.js';

export const MIN_HOLD_MS = 300;
export const IDLE_CLOSE_MS = 30_000;

interface Props {
  extractor: PhraseExtractor;
  book: BookId;
  lang: Lang;
  t: T;
  online: boolean;
  compact: boolean;
  contextKey: string;
  /** Rendered in the status column under the phase text (the model/origin pill). */
  status: ComponentChildren;
  /** Left icon of the bar (manual entry). */
  leading: ComponentChildren;
  /** The text field (label + input). */
  field: ComponentChildren;
  /** Send button shown instead of the mic while the field has text; null shows the mic. */
  send: ComponentChildren | null;
  /** Hints, chips and slow notice under the status line. */
  extra?: ComponentChildren;
  onSubmit(): void;
  platform?: VoicePlatform;
  getReview(): VoiceReview | null;
  /** Notebook customer names, sent as spelling hints with the audio. */
  customers(): readonly string[];
  propose(text: string, amountOnly: boolean, signal: AbortSignal): Promise<void>;
  cancel(): void;
}

interface Hold {
  readonly release: () => void;
  readonly released: Promise<void>;
  releasedAt: number | null;
  readonly key: string | null;
}

interface Live {
  readonly session: VoiceSession;
  readonly conversation: VoiceConversation;
  readonly abort: AbortController;
}

const PRESS_KEYS = [' ', 'Spacebar', 'Enter'];

export function VoiceControl(props: Props) {
  const platform = props.platform ?? browserVoice;
  const [phase, setPhase] = useState<VoicePhase | null>(null);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState(false);
  const [held, setHeld] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const hold = useRef<Hold | null>(null);
  const turnAbort = useRef<AbortController | null>(null);
  const phaseRef = useRef<VoicePhase | null>(null);
  const live = useRef<Live | null>(null);
  const opening = useRef<{ promise: Promise<Live>; abort: AbortController } | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const reason = props.book !== 'demo' ? props.t('voicePrivate')
    : !props.online ? props.t('aiOffline')
      : !props.extractor.configured || !props.extractor.transcribe ? props.t('voiceNotConfigured')
        : !platform.supported() ? props.t('voiceUnsupported') : null;

  function clearIdle() {
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }
  function closeSession() {
    clearIdle();
    opening.current?.abort.abort();
    opening.current = null;
    const current = live.current;
    live.current = null;
    if (!current) return;
    current.abort.abort();
    current.session.close();
  }
  function updatePhase(value: VoicePhase | null) {
    phaseRef.current = value;
    setPhase(value);
  }
  function stopAll() {
    hold.current = null;
    setHeld(false);
    turnAbort.current?.abort();
    turnAbort.current = null;
    closeSession();
    updatePhase(null);
  }

  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') stopAll(); };
    document.addEventListener('visibilitychange', hide);
    return () => { stopAll(); document.removeEventListener('visibilitychange', hide); };
  }, [props.book, props.lang, props.extractor, props.online, props.contextKey]);

  function ensureSession(): Promise<Live> {
    if (live.current) return Promise.resolve(live.current);
    if (opening.current) return opening.current.promise;
    const abort = new AbortController();
    const promise = (async () => {
      const session = await platform.open(abort.signal);
      if (abort.signal.aborted) { session.close(); throw new DOMException('Aborted', 'AbortError'); }
      const a = latest.current;
      const conversation = createVoiceConversation({
        session, extractor: a.extractor, lang: a.lang, t: a.t,
        getReview: () => latest.current.getReview(),
        propose: (...args) => latest.current.propose(...args),
        cancel: () => latest.current.cancel(),
        phase: (value) => { if (live.current?.abort === abort) updatePhase(value); },
        transcript: (value) => { if (!abort.signal.aborted) setTranscript(value); },
        stop: () => { if (live.current?.abort === abort) closeSession(); },
        customers: () => latest.current.customers(),
      });
      const next: Live = { session, conversation, abort };
      live.current = next;
      return next;
    })();
    const own = { promise, abort };
    opening.current = own;
    const settle = () => { if (opening.current === own) opening.current = null; };
    promise.then(settle, settle);
    return promise;
  }

  async function runTurn(current: Hold) {
    const turn = new AbortController();
    turnAbort.current = turn;
    updatePhase('starting');
    setError(false);
    try {
      const { session, conversation } = await ensureSession();
      turn.signal.throwIfAborted();
      updatePhase('listening');
      const listenStart = performance.now();
      const clip = await session.listen(turn.signal, current.released);
      turn.signal.throwIfAborted();
      const heldMs = (current.releasedAt ?? performance.now()) - listenStart;
      await conversation.turn(heldMs < MIN_HOLD_MS ? null : clip, turn.signal);
    } catch {
      if (!turn.signal.aborted) setError(true);
    } finally {
      if (turnAbort.current === turn) {
        turnAbort.current = null;
        if (phaseRef.current !== 'confirming') updatePhase(null);
        if (!hold.current && live.current) {
          clearIdle();
          idleTimer.current = setTimeout(() => { closeSession(); updatePhase(null); }, IDLE_CLOSE_MS);
        }
      }
    }
  }

  function press(key: string | null) {
    if (reason || hold.current) return;
    if (['starting', 'thinking', 'saving'].includes(phaseRef.current ?? '')) return;
    turnAbort.current?.abort();
    clearIdle();
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    const current: Hold = { release, released, releasedAt: null, key };
    hold.current = current;
    setHeld(true);
    setTranscript('');
    void runTurn(current);
  }
  function letGo() {
    const current = hold.current;
    if (!current) return;
    hold.current = null;
    setHeld(false);
    current.releasedAt = performance.now();
    current.release();
  }
  function cancelHold() {
    if (!hold.current) return;
    hold.current = null;
    setHeld(false);
    turnAbort.current?.abort();
  }

  useEffect(() => {
    const node = button.current;
    if (!node) return;
    const down = (event: PointerEvent) => {
      if ((event.button ?? 0) !== 0) return;
      try { node.setPointerCapture?.(event.pointerId); } catch { /* capture is best effort */ }
      press(null);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (!PRESS_KEYS.includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat) press(event.key);
    };
    const keyUp = (event: KeyboardEvent) => {
      if (!PRESS_KEYS.includes(event.key)) return;
      event.preventDefault();
      if (hold.current?.key === event.key) letGo();
    };
    const away = () => cancelHold();
    const hidden = () => { if (document.visibilityState === 'hidden') cancelHold(); };
    const blockMenu = (event: Event) => event.preventDefault();
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointerup', letGo);
    node.addEventListener('pointercancel', away);
    node.addEventListener('lostpointercapture', away);
    node.addEventListener('contextmenu', blockMenu);
    node.addEventListener('keydown', keyDown);
    node.addEventListener('keyup', keyUp);
    node.addEventListener('blur', away);
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointerup', letGo);
      node.removeEventListener('pointercancel', away);
      node.removeEventListener('lostpointercapture', away);
      node.removeEventListener('contextmenu', blockMenu);
      node.removeEventListener('keydown', keyDown);
      node.removeEventListener('keyup', keyUp);
      node.removeEventListener('blur', away);
      window.removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [!!reason, props.send === null]);

  const recording = held && phase === 'listening';
  const mic = (
    <button type="button" ref={button} class={`composer-icon voice-talk${recording ? ' recording' : ''}`} data-testid="voice-talk"
      aria-label={props.t('voiceTalkLabel')} title={props.t('voiceTalkLabel')} aria-pressed={held} disabled={!!reason}>
      <svg class="talk-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
      </svg>
    </button>
  );
  return (
    <section class={`card voice-control${props.compact ? ' compact' : ''}`} aria-label={props.t('voiceTitle')}>
      <form class="composer" onSubmit={(event) => { event.preventDefault(); props.onSubmit(); }}>
        {props.leading}
        {props.field}
        {props.send ?? mic}
      </form>
      <div class="voice-status">
        <p class="voice-phase" data-testid="voice-phase" role="status" aria-live="polite">{phase ? props.t(`voicePhase_${phase}`) : props.t('voiceIdle')}</p>
        {props.status}
      </div>
      {transcript && <p class="voice-transcript" data-testid="voice-transcript">“{transcript}”</p>}
      {error && <p role="alert" class="warn" data-testid="voice-error">{props.t('voiceFailure')}</p>}
      {props.extra}
      <p class="hint voice-disclosure">{reason ?? props.t('voiceDemoNotice')}</p>
    </section>
  );
}
