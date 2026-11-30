// VoiceControl.tsx: hands-free voice session — mic toggle, phase, transcript and disclosure, as a card or a notebook dock pill.
// The session logic lives in voice/session.ts; this file only renders and starts or stops it.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { PhraseExtractor } from '../ai/types.js';
import type { Lang, T } from '../i18n/index.js';
import type { BookId } from '../storage/types.js';
import { browserVoice } from '../voice/browser.js';
import { runVoiceSession, type VoicePhase } from '../voice/session.js';
import type { VoicePlatform, VoiceReview, VoiceSession } from '../voice/types.js';

interface Props {
  extractor: PhraseExtractor;
  book: BookId;
  lang: Lang;
  t: T;
  online: boolean;
  compact: boolean;
  contextKey: string;
  platform?: VoicePlatform;
  getReview(): VoiceReview | null;
  propose(text: string, amountOnly: boolean, signal: AbortSignal): Promise<void>;
  cancel(): void;
  /** 'dock': compact mic pill for the notebook's bottom bar; 'card': the original standalone card. */
  variant?: 'card' | 'dock';
}

export function VoiceControl(props: Props) {
  const platform = props.platform ?? browserVoice;
  const [phase, setPhase] = useState<VoicePhase | null>(null);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const activeSession = useRef<VoiceSession | null>(null);
  const latest = useRef(props);
  latest.current = props;

  function stop() {
    controller.current?.abort();
    controller.current = null;
    activeSession.current = null;
    setPhase(null);
  }
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => { stop(); document.removeEventListener('visibilitychange', hide); };
  }, [props.book, props.lang, props.extractor, props.online, props.contextKey]);

  const reason = props.book !== 'demo' ? props.t('voicePrivate')
    : !props.online ? props.t('aiOffline')
      : !props.extractor.configured || !props.extractor.transcribe ? props.t('voiceNotConfigured')
        : !platform.supported() ? props.t('voiceUnsupported') : null;

  async function start() {
    if (controller.current || reason) return;
    const active = new AbortController();
    controller.current = active;
    setPhase('starting'); setError(false); setTranscript('');
    try {
      const session = await platform.open(active.signal);
      activeSession.current = session;
      try {
        active.signal.throwIfAborted();
        await runVoiceSession({
          session, extractor: props.extractor, lang: props.lang, t: props.t, signal: active.signal,
          getReview: () => latest.current.getReview(),
          propose: (...args) => latest.current.propose(...args),
          cancel: () => latest.current.cancel(),
          phase: (value) => { if (!active.signal.aborted) setPhase(value); },
          transcript: (value) => { if (!active.signal.aborted) setTranscript(value); },
        });
      } finally { session.close(); }
    } catch {
      if (!active.signal.aborted) setError(true);
    } finally {
      if (controller.current === active) { controller.current = null; setPhase(null); }
    }
  }

  const hearing = phase === 'listening' || phase === 'confirming';

  if (props.variant === 'dock') {
    return (
      <div class={`voice-dock${phase ? ' live' : ''}`}>
        {(transcript || error) && (
          <div class="voice-bubble">
            {transcript && <p class="voice-transcript" data-testid="voice-transcript">“{transcript}”</p>}
            {error && <p role="alert" class="warn" data-testid="voice-error">{props.t('voiceFailure')}</p>}
          </div>
        )}
        <button type="button" class="voice-mic" data-testid="voice-toggle" disabled={!phase && !!reason} title={reason ?? props.t('voiceDemoNotice')}
          aria-describedby="voice-disclosure" onClick={() => phase ? stop() : void start()}>
          <span class={`voice-mark${phase ? ' active' : ''}`} aria-hidden="true"><span /><span /><span /><span /><span /></span>
          <span class="voice-mic-text">
            <strong>{props.t(phase ? 'voiceStop' : 'voiceStart')}</strong>
            <small class="voice-phase" data-testid="voice-phase" role="status" aria-live="polite">{phase ? props.t(`voicePhase_${phase}`) : props.t('voiceIdle')}</small>
          </span>
        </button>
        {hearing && (
          <button type="button" class="voice-done" data-testid="voice-done" onClick={() => activeSession.current?.endTurn?.()}>{props.t('voiceDone')}</button>
        )}
        <p class="sr-only" id="voice-disclosure">{reason ?? props.t('voiceDemoNotice')}</p>
      </div>
    );
  }

  return (
    <section class={`card voice-control${props.compact ? ' compact' : ''}`} aria-labelledby="voice-title">
      <div class="voice-heading"><div><h2 id="voice-title">{props.t('voiceTitle')}</h2><p class="hint">{props.t('voiceHint')}</p></div><div class={`voice-mark${phase ? ' active' : ''}`} aria-hidden="true"><span /><span /><span /><span /><span /></div></div>
      <p class="voice-phase" data-testid="voice-phase" role="status" aria-live="polite">{phase ? props.t(`voicePhase_${phase}`) : props.t('voiceIdle')}</p>
      {transcript && <p class="voice-transcript" data-testid="voice-transcript">“{transcript}”</p>}
      {error && <p role="alert" class="warn" data-testid="voice-error">{props.t('voiceFailure')}</p>}
      <button type="button" class={phase ? 'secondary' : 'primary'} data-testid="voice-toggle" disabled={!phase && !!reason} onClick={() => phase ? stop() : void start()}>{props.t(phase ? 'voiceStop' : 'voiceStart')}</button>
      <p class="hint voice-disclosure">{reason ?? props.t('voiceDemoNotice')}</p>
    </section>
  );
}
