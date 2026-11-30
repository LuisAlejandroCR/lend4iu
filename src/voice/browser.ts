// Browser audio plumbing only. Speech recognition is deliberately delegated to Firebase AI Logic.
import type { AudioClip } from '../ai/types.js';
import type { VoicePlatform, VoiceSession } from './types.js';

export function pcmToWav(samples: Float32Array, sampleRate: number): AudioClip {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const label = (offset: number, text: string) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  label(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); label(8, 'WAVE');
  label(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); label(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => {
    const value = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  });
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return { mimeType: 'audio/wav', data: btoa(chunks.join('')) };
}

export const browserVoice: VoicePlatform = {
  supported: () => typeof window !== 'undefined' && window.isSecureContext &&
    !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' &&
    typeof AudioContext !== 'undefined' && 'speechSynthesis' in window,

  async open(signal): Promise<VoiceSession> {
    const context = new AudioContext();
    let stream: MediaStream;
    try {
      await context.resume();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
    } catch (error) {
      void context.close();
      throw error;
    }
    let closed = false;
    let cancelListen: (() => void) | undefined;
    let finishTurn: (() => void) | undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      cancelListen?.();
      stream.getTracks().forEach((track) => track.stop());
      window.speechSynthesis.cancel();
      void context.close();
      signal.removeEventListener('abort', close);
    };
    signal.addEventListener('abort', close, { once: true });
    if (signal.aborted) { close(); throw new DOMException('Aborted', 'AbortError'); }

    return {
      close,
      endTurn: () => finishTurn?.(),
      listen(turnSignal) {
        if (closed || turnSignal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
        return new Promise((resolve, reject) => {
          const chunks: BlobPart[] = [];
          const source = context.createMediaStreamSource(stream);
          const analyser = context.createAnalyser();
          analyser.fftSize = 2048;
          source.connect(analyser);
          const values = new Float32Array(analyser.fftSize);
          const preferred = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((type) => MediaRecorder.isTypeSupported(type));
          const current = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined);
          let interval: ReturnType<typeof setInterval>;
          let speechMs = 0;
          let lastVoice = performance.now();
          const start = lastVoice;
          let aborted = false;
          let settled = false;
          const cleanup = () => {
            clearInterval(interval);
            source.disconnect();
            analyser.disconnect();
            turnSignal.removeEventListener('abort', abort);
            cancelListen = undefined;
            finishTurn = undefined;
          };
          const abort = () => {
            aborted = true;
            if (current.state !== 'inactive') current.stop();
            if (!settled) { settled = true; reject(new DOMException('Aborted', 'AbortError')); }
            cleanup();
          };
          cancelListen = abort;
          finishTurn = () => { clearInterval(interval); if (current.state !== 'inactive') current.stop(); };
          turnSignal.addEventListener('abort', abort, { once: true });
          current.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
          current.onerror = () => {
            if (!settled) { settled = true; reject(new Error('recording_failed')); }
            if (current.state !== 'inactive') current.stop();
            cleanup();
          };
          current.onstop = async () => {
            cleanup();
            if (aborted || settled) return;
            settled = true;
            if (speechMs < 250) { resolve(null); return; }
            try {
              const buffer = await context.decodeAudioData(await new Blob(chunks, { type: current.mimeType }).arrayBuffer());
              if (turnSignal.aborted || closed) throw new DOMException('Aborted', 'AbortError');
              resolve(pcmToWav(buffer.getChannelData(0), buffer.sampleRate));
            } catch (error) { reject(error); }
          };
          current.start();
          interval = setInterval(() => {
            analyser.getFloatTimeDomainData(values);
            const rms = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
            const now = performance.now();
            if (rms > .018) { speechMs += 50; lastVoice = now; }
            // A short turn ends on silence. Silence alone can never authorize or submit audio.
            if ((speechMs >= 250 && now - lastVoice > 1200) || now - start > (speechMs ? 15000 : 9000)) {
              clearInterval(interval);
              if (current.state !== 'inactive') current.stop();
            }
          }, 50);
        });
      },
      speak(text, lang, turnSignal) {
        if (closed || turnSignal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
        return new Promise((resolve, reject) => {
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = lang === 'es' ? 'es-CO' : 'en-US';
          const localVoice = window.speechSynthesis.getVoices().find((voice) => voice.localService && voice.lang.startsWith(lang));
          if (localVoice) utterance.voice = localVoice;
          const finish = (error?: Error) => {
            clearTimeout(timer);
            turnSignal.removeEventListener('abort', abort);
            error ? reject(error) : resolve();
          };
          const abort = () => { window.speechSynthesis.cancel(); finish(new DOMException('Aborted', 'AbortError')); };
          const timer = setTimeout(() => { window.speechSynthesis.cancel(); finish(new Error('speech_timeout')); }, 30000);
          utterance.onend = () => finish();
          utterance.onerror = () => finish(new Error('speech_failed'));
          turnSignal.addEventListener('abort', abort, { once: true });
          window.speechSynthesis.speak(utterance);
        });
      },
    };
  },
};
