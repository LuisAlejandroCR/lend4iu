// probe.ts: operator evidence page logic. Runs the fictional sample phrase through Firebase AI Logic
// in PREFER_ON_DEVICE and ONLY_IN_CLOUD and prints UA, availability, inferenceSource, latency and raw JSON.

import { initializeApp, getApps } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from 'firebase/ai';
import { readAiConfig } from '../src/ai/config.js';
import { CLOUD_MODEL, readDeviceStatus } from '../src/ai/firebase.js';
import { buildPrompt, PHRASE_SCHEMA } from '../src/ai/prompt.js';

const PHRASE = 'Fíele doce mil a doña Rosa';
const out = document.getElementById('out') as HTMLPreElement;

function print(title: string, data: unknown): void {
  out.textContent = `${new Date().toISOString()}\n${title}\n${typeof data === 'string' ? data : JSON.stringify(data, null, 2)}\n\n${out.textContent}`;
}

function models(mode: (typeof InferenceMode)[keyof typeof InferenceMode]) {
  const config = readAiConfig();
  if (!config) throw new Error('Firebase env vars missing (see .env.example)');
  const app = getApps()[0] ?? initializeApp({ ...config.firebase });
  if (config.appCheck.siteKey || config.appCheck.debug) {
    if (config.appCheck.debug) (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    try {
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(config.appCheck.siteKey ?? 'debug-provider-unused'),
        isTokenAutoRefreshEnabled: true,
      });
    } catch {
      // already initialized
    }
  }
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  return getGenerativeModel(ai, {
    mode,
    onDeviceParams: {
      createOptions: {
        expectedInputs: [{ type: 'text', languages: ['es'] }],
        expectedOutputs: [{ type: 'text', languages: ['es'] }],
      },
      promptOptions: { responseConstraint: PHRASE_SCHEMA },
    },
    inCloudParams: {
      model: CLOUD_MODEL,
      generationConfig: { responseMimeType: 'application/json', responseSchema: PHRASE_SCHEMA as never, temperature: 0 },
    },
  });
}

async function run(label: string, mode: (typeof InferenceMode)[keyof typeof InferenceMode]): Promise<void> {
  try {
    const model = models(mode);
    const started = performance.now();
    const result = await model.generateContent(buildPrompt(PHRASE, 'es'));
    print(label, {
      userAgent: navigator.userAgent,
      inferenceSource: result.response.inferenceSource ?? 'absent',
      latencyMs: Math.round(performance.now() - started),
      raw: result.response.text(),
    });
  } catch (error) {
    print(`${label} FAILED`, String(error));
  }
}

document.getElementById('avail')!.addEventListener('click', async () => {
  print('availability', { userAgent: navigator.userAgent, es: await readDeviceStatus('es'), en: await readDeviceStatus('en') });
});
document.getElementById('prepare')!.addEventListener('click', async () => {
  try {
    await models(InferenceMode.ONLY_ON_DEVICE).initializeDeviceModel((p) => print('download progress', `${Math.round(p * 100)}%`));
    print('prepare done', await readDeviceStatus('es'));
  } catch (error) {
    print('prepare FAILED', String(error));
  }
});
document.getElementById('device')!.addEventListener('click', () => void run('PREFER_ON_DEVICE', InferenceMode.PREFER_ON_DEVICE));
document.getElementById('cloud')!.addEventListener('click', () => void run('ONLY_IN_CLOUD', InferenceMode.ONLY_IN_CLOUD));
