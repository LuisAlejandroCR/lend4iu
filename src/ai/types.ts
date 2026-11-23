// types.ts: AI seam — turns one typed or spoken phrase into an untrusted suggestion.
// The model only proposes fields; parseSuggestion() validates them and the ledger computes balances.

import type { BookId } from '../storage/types.js';

export type Lang = 'es' | 'en';

/** Where the suggestion really came from; 'unverified' when the SDK did not report it. */
export type InferenceOrigin = 'on_device' | 'in_cloud' | 'unverified';

export type DeviceModelStatus =
  | 'unsupported' // no Prompt API in this browser
  | 'unavailable'
  | 'downloadable'
  | 'downloading'
  | 'available'
  | 'unknown';

export type ExtractErrorCode =
  | 'not_configured' // no Firebase config in this build
  | 'offline'
  | 'device_model_unavailable'
  | 'quota_or_permission'
  | 'timeout'
  | 'bad_output'
  | 'unknown';

export interface ExtractRequest {
  readonly text: string;
  readonly lang: Lang;
  /** 'private' forces ONLY_ON_DEVICE: real data never goes to the cloud. */
  readonly book: BookId;
  readonly signal?: AbortSignal;
  /** Customer names already in the notebook, as spelling hints; the model must not invent others. */
  readonly customers?: readonly string[];
}

export type ExtractResult =
  | { readonly ok: true; readonly raw: unknown; readonly origin: InferenceOrigin; readonly latencyMs: number }
  | { readonly ok: false; readonly error: ExtractErrorCode; readonly detail?: string };

export interface AudioClip {
  readonly mimeType: 'audio/wav';
  readonly data: string;
}

export interface TranscribeRequest {
  readonly audio: AudioClip;
  readonly lang: Lang;
  readonly book: BookId;
  readonly signal?: AbortSignal;
  /** Demo-notebook customer names (fictional) as spelling hints for the transcription. */
  readonly customers?: readonly string[];
}

export type TranscribeResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: ExtractErrorCode };

export interface PhraseExtractor {
  readonly configured: boolean;
  deviceStatus(lang: Lang): Promise<DeviceModelStatus>;
  /** Must be called from a user gesture; resolves when the on-device model is ready or fails. */
  prepareDevice(onProgress?: (loaded: number) => void): Promise<DeviceModelStatus>;
  extract(request: ExtractRequest): Promise<ExtractResult>;
  /** Audio uses Firebase AI Logic in cloud, demo book only. Absence disables the voice session. */
  transcribe?(request: TranscribeRequest): Promise<TranscribeResult>;
}
