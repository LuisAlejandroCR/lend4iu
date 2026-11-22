// firebase.spec.ts: PhraseExtractor routing, origin mapping and error handling with the Firebase SDK mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiConfig } from '../../src/ai/config.js';

const h = vi.hoisted(() => ({
  getGenerativeModel: vi.fn(),
  generateContent: vi.fn(),
  initializeDeviceModel: vi.fn(),
  getAI: vi.fn(() => ({})),
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/app', () => ({ initializeApp: h.initializeApp, getApps: () => [] }));
vi.mock('firebase/app-check', () => ({ initializeAppCheck: vi.fn(), ReCaptchaEnterpriseProvider: class {} }));
vi.mock('firebase/ai', () => ({
  getAI: h.getAI,
  GoogleAIBackend: class {},
  getGenerativeModel: h.getGenerativeModel,
  InferenceMode: {
    PREFER_ON_DEVICE: 'prefer_on_device',
    ONLY_ON_DEVICE: 'only_on_device',
    ONLY_IN_CLOUD: 'only_in_cloud',
    PREFER_IN_CLOUD: 'prefer_in_cloud',
  },
}));

import { createPhraseExtractor } from '../../src/ai/firebase.js';

const config: AiConfig = { firebase: { apiKey: 'k', projectId: 'p', appId: 'a' }, appCheck: { debug: false } };
const reply = (text: string, inferenceSource?: string) => ({
  response: { text: () => text, ...(inferenceSource ? { inferenceSource } : {}) },
});
const JSON_OK = '{"kind":"charge","customerRef":"Rosa","amountCop":12000}';

beforeEach(() => {
  vi.clearAllMocks();
  h.getGenerativeModel.mockImplementation(() => ({
    generateContent: h.generateContent,
    initializeDeviceModel: h.initializeDeviceModel,
  }));
  h.generateContent.mockResolvedValue(reply(JSON_OK, 'on_device'));
  vi.stubGlobal('LanguageModel', { availability: vi.fn().mockResolvedValue('available') });
});

afterEach(() => vi.unstubAllGlobals());

describe('unconfigured', () => {
  it('returns not_configured and never touches the SDK', async () => {
    const ex = createPhraseExtractor({ config: null });
    expect(ex.configured).toBe(false);
    expect(await ex.extract({ text: 'x', lang: 'es', book: 'demo' })).toEqual({ ok: false, error: 'not_configured' });
    expect(h.getAI).not.toHaveBeenCalled();
    expect(h.getGenerativeModel).not.toHaveBeenCalled();
  });
});

describe('audio transcription', () => {
  const audio = { mimeType: 'audio/wav' as const, data: 'UklGRg==' };
  it('uses Firebase cloud audio and keeps text extraction as a separate hybrid request', async () => {
    const ex = createPhraseExtractor({ config });
    h.generateContent.mockResolvedValueOnce(reply('Rosa abonó cinco mil', 'in_cloud'));
    expect(await ex.transcribe!({ audio, lang: 'es', book: 'demo' })).toEqual({ ok: true, text: 'Rosa abonó cinco mil' });
    expect(h.getGenerativeModel.mock.calls[0]![1]).toMatchObject({ model: 'gemini-3.5-flash-lite' });
    expect(h.generateContent.mock.calls[0]![0][1]).toEqual({ type: 'inlineData', inlineData: audio });
    await ex.extract({ text: 'Rosa abonó cinco mil', lang: 'es', book: 'demo' });
    expect(h.getGenerativeModel.mock.calls[1]![1].mode).toBe('prefer_on_device');
  });
  it('refuses private audio before initializing Firebase', async () => {
    const ex = createPhraseExtractor({ config });
    expect(await ex.transcribe!({ audio, lang: 'es', book: 'private' })).toMatchObject({ ok: false });
    expect(h.getGenerativeModel).not.toHaveBeenCalled();
    expect(h.generateContent).not.toHaveBeenCalled();
  });
  it('refuses an already stopped recording', async () => {
    const controller = new AbortController(); controller.abort();
    const ex = createPhraseExtractor({ config });
    expect(await ex.transcribe!({ audio, lang: 'es', book: 'demo', signal: controller.signal })).toMatchObject({ ok: false });
    expect(h.generateContent).not.toHaveBeenCalled();
  });
  it('rejects empty, malformed and oversized audio without sending it', async () => {
    const ex = createPhraseExtractor({ config });
    for (const data of ['', 'not base64!', 'A'.repeat(5_600_001)]) {
      expect(await ex.transcribe!({ audio: { ...audio, data }, lang: 'en', book: 'demo' })).toMatchObject({ ok: false });
    }
    expect(h.generateContent).not.toHaveBeenCalled();
  });
  it('never turns an empty transcription into a command', async () => {
    h.generateContent.mockResolvedValueOnce(reply('   ', 'in_cloud'));
    expect(await createPhraseExtractor({ config }).transcribe!({ audio, lang: 'es', book: 'demo' })).toEqual({ ok: false, error: 'bad_output' });
  });
});

describe('routing', () => {
  it('private book always requests ONLY_ON_DEVICE, for both languages', async () => {
    const ex = createPhraseExtractor({ config });
    await ex.extract({ text: 'a', lang: 'es', book: 'private' });
    await ex.extract({ text: 'a', lang: 'en', book: 'private' });
    const modes = h.getGenerativeModel.mock.calls.map((c) => c[1].mode);
    expect(modes).toEqual(['only_on_device', 'only_on_device']);
    expect(modes).not.toContain('only_in_cloud');
    expect(modes).not.toContain('prefer_on_device');
  });

  it('private book surfaces device_model_unavailable instead of falling back', async () => {
    h.generateContent.mockRejectedValue(Object.assign(new Error('Inference mode is ONLY_ON_DEVICE, but an on-device model is not available.'), { code: 'unsupported' }));
    const ex = createPhraseExtractor({ config });
    const r = await ex.extract({ text: 'a', lang: 'es', book: 'private' });
    expect(r).toMatchObject({ ok: false, error: 'device_model_unavailable' });
    expect(h.generateContent).toHaveBeenCalledTimes(1);
  });

  it('demo book uses PREFER_ON_DEVICE with language options and the shared schema', async () => {
    const ex = createPhraseExtractor({ config });
    await ex.extract({ text: 'a', lang: 'en', book: 'demo' });
    const params = h.getGenerativeModel.mock.calls[0]![1];
    expect(params.mode).toBe('prefer_on_device');
    expect(params.onDeviceParams.createOptions.expectedInputs).toEqual([{ type: 'text', languages: ['en'] }]);
    expect(params.onDeviceParams.promptOptions.responseConstraint).toBe(params.inCloudParams.generationConfig.responseSchema);
    expect(params.inCloudParams.generationConfig.responseMimeType).toBe('application/json');
  });
});

describe('private book guards', () => {
  it('no Prompt API: SDK never called', async () => {
    vi.unstubAllGlobals();
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'private' });
    expect(r).toMatchObject({ ok: false, error: 'device_model_unavailable' });
    expect(h.getGenerativeModel).not.toHaveBeenCalled();
    expect(h.generateContent).not.toHaveBeenCalled();
  });

  it('availability downloadable: SDK never called', async () => {
    vi.stubGlobal('LanguageModel', { availability: vi.fn().mockResolvedValue('downloadable') });
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'private' });
    expect(r).toMatchObject({ ok: false, error: 'device_model_unavailable' });
    expect(h.generateContent).not.toHaveBeenCalled();
  });

  it.each(['in_cloud', undefined])('discards a private result with inferenceSource %s', async (source) => {
    h.generateContent.mockResolvedValue(reply(JSON_OK, source));
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'private' });
    expect(r).toMatchObject({ ok: false, error: 'device_model_unavailable' });
  });

  it('accepts a private on_device result', async () => {
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'private' });
    expect(r).toMatchObject({ ok: true, origin: 'on_device' });
  });
});

describe('timeouts', () => {
  const sdkTimeout = () => h.generateContent.mock.calls[0]![1].timeout;

  it('defaults to 45 s for demo and 20 s for private', async () => {
    await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'demo' });
    expect(sdkTimeout()).toBe(45_000);
    h.generateContent.mockClear();
    await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'private' });
    expect(sdkTimeout()).toBe(20_000);
  });

  it('an injected number applies to both books', async () => {
    const ex = createPhraseExtractor({ config, timeoutMs: 1234 });
    await ex.extract({ text: 'a', lang: 'es', book: 'demo' });
    await ex.extract({ text: 'a', lang: 'es', book: 'private' });
    expect(h.generateContent.mock.calls.map((c) => c[1].timeout)).toEqual([1234, 1234]);
  });
});

describe('input limits', () => {
  it('rejects empty and too-long text without calling the SDK', async () => {
    const ex = createPhraseExtractor({ config });
    expect(await ex.extract({ text: '   ', lang: 'es', book: 'demo' })).toEqual({ ok: false, error: 'unknown', detail: 'empty' });
    expect(await ex.extract({ text: 'x'.repeat(201), lang: 'es', book: 'demo' })).toEqual({ ok: false, error: 'unknown', detail: 'too_long' });
    expect(h.getGenerativeModel).not.toHaveBeenCalled();
  });
});

describe('results', () => {
  it.each([
    ['on_device', 'on_device'],
    ['in_cloud', 'in_cloud'],
    [undefined, 'unverified'],
    ['weird', 'unverified'],
  ])('maps inferenceSource %s to %s', async (source, origin) => {
    h.generateContent.mockResolvedValue(reply(JSON_OK, source));
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'demo' });
    expect(r).toMatchObject({ ok: true, origin, raw: { kind: 'charge', amountCop: 12000 } });
    if (r.ok) expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it.each(['not json', '[1,2]', '', 'null'])('bad output %j gives bad_output', async (text) => {
    h.generateContent.mockResolvedValue(reply(text, 'on_device'));
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'demo' });
    expect(r).toMatchObject({ ok: false, error: 'bad_output' });
  });

  it('text() throwing gives bad_output', async () => {
    h.generateContent.mockResolvedValue({ response: { text: () => { throw new Error('blocked'); } } });
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'demo' });
    expect(r).toMatchObject({ ok: false, error: 'bad_output' });
  });

  it('times out', async () => {
    h.generateContent.mockReturnValue(new Promise(() => {}));
    const r = await createPhraseExtractor({ config, timeoutMs: 20 }).extract({ text: 'a', lang: 'es', book: 'demo' });
    expect(r).toEqual({ ok: false, error: 'timeout' });
  });

  it('maps 429 and 403 to quota_or_permission', async () => {
    h.generateContent.mockRejectedValue(Object.assign(new Error('x'), { customErrorData: { status: 429 } }));
    const ex = createPhraseExtractor({ config });
    expect(await ex.extract({ text: 'a', lang: 'es', book: 'demo' })).toMatchObject({ error: 'quota_or_permission' });
    h.generateContent.mockRejectedValue(new Error('[403] App Check token invalid'));
    expect(await ex.extract({ text: 'a', lang: 'es', book: 'demo' })).toMatchObject({ error: 'quota_or_permission' });
  });

  it('maps failures to offline when navigator.onLine is false (demo book)', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    h.generateContent.mockRejectedValue(new TypeError('Failed to fetch'));
    const r = await createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'demo' });
    vi.unstubAllGlobals();
    expect(r).toMatchObject({ ok: false, error: 'offline' });
  });

  it('aborted request does not throw', async () => {
    h.generateContent.mockReturnValue(new Promise(() => {}));
    const ctl = new AbortController();
    const p = createPhraseExtractor({ config }).extract({ text: 'a', lang: 'es', book: 'demo', signal: ctl.signal });
    setTimeout(() => ctl.abort(), 10);
    expect(await p).toMatchObject({ ok: false });
  });
});

describe('device', () => {
  it('deviceStatus is unsupported without the Prompt API', async () => {
    vi.unstubAllGlobals();
    expect(await createPhraseExtractor({ config }).deviceStatus('es')).toBe('unsupported');
  });

  it('deviceStatus passes language options and maps availability', async () => {
    const availability = vi.fn().mockResolvedValue('downloadable');
    vi.stubGlobal('LanguageModel', { availability });
    const status = await createPhraseExtractor({ config: null }).deviceStatus('en');
    vi.unstubAllGlobals();
    expect(status).toBe('downloadable');
    expect(availability).toHaveBeenCalledWith({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
  });

  it('prepareDevice forwards progress through initializeDeviceModel', async () => {
    vi.stubGlobal('LanguageModel', { availability: vi.fn().mockResolvedValue('available') });
    h.initializeDeviceModel.mockImplementation(async (cb: (n: number) => void) => cb(0.5));
    const seen: number[] = [];
    const status = await createPhraseExtractor({ config }).prepareDevice((n) => seen.push(n));
    vi.unstubAllGlobals();
    expect(seen).toEqual([0.5]);
    expect(status).toBe('available');
  });
});
