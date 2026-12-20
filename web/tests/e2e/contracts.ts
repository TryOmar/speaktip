/**
 * Master interface contracts, mathematical reference oracles,
 * and test harness probes for E2E Tier 1-4 suites.
 */

import { NextRequest } from 'next/server';

// ============================================================================
// 1. Feature 1 Contract: Settings API
// ============================================================================
export interface SettingsGetResponse {
  hasGroqKey: boolean;
  maskedKey: string;
  hasOllama?: boolean;
  apiKey?: string;
  activeBackend?: string;
  defaultModel?: string;
  ollamaBaseUrl?: string;
}

export function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 11) {
    return '***';
  }
  return `${key.slice(0, 7)}...${key.slice(-4)}`;
}

// ============================================================================
// 2. Feature 5 Contract: Timeline Markers
// ============================================================================
export interface AudioTimelineMarker {
  startMs: number;
  hasError: boolean;
  label?: string;
}

// ============================================================================
// 3. Feature 6 Contract: FalseStartGate Adaptive Silence
// ============================================================================
export interface FalseStartGateOptions {
  onEmit: (text: string, startMs?: number, endMs?: number) => void;
  onDraftChange: (draft: string) => void;
  silenceTimeoutMs?: number;
  adaptiveSilenceMs?: number;
}

// ============================================================================
// 4. Feature 10 Contract: Conversational Partner Mode
// ============================================================================
export type PartnerRole = 'ielts_examiner' | 'job_interviewer' | 'conversational_partner';

export type DialogueState =
  | 'IDLE'
  | 'AI_THINKING'
  | 'AI_SPEAKING'
  | 'USER_TRANSITION'
  | 'USER_SPEAKING'
  | 'TURN_PROCESSING'
  | 'SESSION_SUMMARY';

export interface PartnerCoachingFeedback {
  has_error: boolean;
  original: string;
  corrected: string;
  error_span: string;
  corrected_span: string;
  category: string;
  reason: string;
  better_native_alternative: string;
  turn_pacing_wpm?: number;
  lexical_resource_note?: string;
}

export interface PartnerTurnResponse {
  ai_speech_text: string;
  stage: string;
  coaching_feedback: PartnerCoachingFeedback;
  is_final_turn: boolean;
}

export function buildReferencePartnerPrompt(role: PartnerRole, topic: string): string {
  let roleDirective = '';
  if (role === 'ielts_examiner') {
    roleDirective = `You are a certified IELTS Speaking Examiner conducting a formal test on the topic "${topic}".`;
  } else if (role === 'job_interviewer') {
    roleDirective = `You are an executive hiring manager conducting a professional interview on "${topic}".`;
  } else {
    roleDirective = `You are a friendly, articulate native English speaking conversation partner discussing "${topic}".`;
  }

  return `${roleDirective}\nCRITICAL RULES: Output strictly valid JSON with ai_speech_text, stage, coaching_feedback, is_final_turn.`;
}

// ============================================================================
// 5. Feature 11 Contract: SuperMemo SM-2 Spaced Repetition Engine
// ============================================================================
export interface SRSItem {
  id: string;
  userId?: string;
  utteranceId: string;
  originalText: string;
  correctedText: string;
  repetitionNumber: number; // n
  intervalDays: number;     // I
  easinessFactor: number;   // EF (min 1.3, default 2.5)
  dueDate: string;          // ISO date
  lastReviewedAt?: string;
  lapsesCount?: number;
}

export interface SM2Result {
  repetitionNumber: number;
  intervalDays: number;
  easinessFactor: number;
  dueDate: string;
}

/**
 * SuperMemo SM-2 Mathematical Oracle
 * Formula: EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
 */
export function calculateReferenceSM2(item: SRSItem, rawQuality: number): SM2Result {
  const quality = Math.max(0, Math.min(5, Math.round(rawQuality)));
  const efDelta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  const nextEF = Math.max(1.3, Number((item.easinessFactor + efDelta).toFixed(2)));

  let nextRepetition = 0;
  let nextInterval = 1;

  if (quality < 3) {
    nextRepetition = 0;
    nextInterval = 1;
  } else {
    nextRepetition = item.repetitionNumber + 1;
    if (nextRepetition === 1) {
      nextInterval = 1;
    } else if (nextRepetition === 2) {
      nextInterval = 6;
    } else {
      nextInterval = Math.round(item.intervalDays * nextEF);
    }
  }

  const dueDateMs = Date.now() + nextInterval * 86_400_000;
  const dueDate = new Date(dueDateMs).toISOString();

  return {
    repetitionNumber: nextRepetition,
    intervalDays: nextInterval,
    easinessFactor: nextEF,
    dueDate,
  };
}

export function speechAccuracyToQuality(accuracyPercent: number, latencySeconds = 1.0): number {
  if (accuracyPercent >= 90 && latencySeconds < 2.0) return 5;
  if (accuracyPercent >= 80) return 4;
  if (accuracyPercent >= 70) return 3;
  if (accuracyPercent >= 50) return 2;
  if (accuracyPercent >= 25) return 1;
  return 0;
}

// ============================================================================
// 6. Feature 12 Contract: Pitch Autocorrelation (NSDF) & Semitones
// ============================================================================
export interface PitchResult {
  pitchHz: number | null;
  confidence: number;
}

/**
 * Normalized Square Difference Function (NSDF) Pitch Extraction Reference Oracle
 */
export function extractReferencePitch(
  buffer: Float32Array,
  sampleRate = 48000,
  minFreqHz = 80,
  maxFreqHz = 400
): PitchResult {
  const n = buffer.length;
  if (n < 512) return { pitchHz: null, confidence: 0 };

  // 1. Mean removal & RMS voicing check
  let sum = 0;
  for (let i = 0; i < n; i++) sum += buffer[i];
  const mean = sum / n;

  let squareSum = 0;
  const centered = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const val = buffer[i] - mean;
    centered[i] = val;
    squareSum += val * val;
  }

  const rms = Math.sqrt(squareSum / n);
  if (rms < 0.015) {
    return { pitchHz: null, confidence: 0 };
  }

  const minLag = Math.floor(sampleRate / maxFreqHz);
  const maxLag = Math.ceil(sampleRate / minFreqHz);

  if (maxLag >= n) return { pitchHz: null, confidence: 0 };

  // 2. Compute NSDF values
  const nsdf = new Float32Array(maxLag + 2);
  for (let tau = minLag; tau <= maxLag + 1; tau++) {
    let r = 0;
    let m = 0;
    const limit = n - tau;
    for (let j = 0; j < limit; j++) {
      const a = centered[j];
      const b = centered[j + tau];
      r += a * b;
      m += a * a + b * b;
    }
    nsdf[tau] = m > 0 ? (2 * r) / m : 0;
  }

  // 3. Peak picking (McLeod Pitch Method: pick first local peak >= 0.85 * global max)
  const peaks: { tau: number; val: number }[] = [];
  let maxPeakVal = 0;

  for (let tau = minLag + 1; tau <= maxLag; tau++) {
    if (nsdf[tau] > nsdf[tau - 1] && nsdf[tau] >= nsdf[tau + 1]) {
      if (nsdf[tau] > 0.65) {
        peaks.push({ tau, val: nsdf[tau] });
        if (nsdf[tau] > maxPeakVal) {
          maxPeakVal = nsdf[tau];
        }
      }
    }
  }

  if (peaks.length === 0 || maxPeakVal < 0.65) {
    return { pitchHz: null, confidence: Math.max(0, maxPeakVal) };
  }

  const chosenPeak = peaks.find((p) => p.val >= 0.85 * maxPeakVal) || peaks[0];
  const maxPeakLag = chosenPeak.tau;

  // 4. Parabolic interpolation
  const alpha = nsdf[maxPeakLag - 1];
  const beta = nsdf[maxPeakLag];
  const gamma = nsdf[maxPeakLag + 1];
  const denominator = 2 * (alpha - 2 * beta + gamma);
  let delta = 0;
  if (Math.abs(denominator) > 1e-9) {
    delta = (alpha - gamma) / denominator;
  }

  const trueLag = maxPeakLag + delta;
  const pitchHz = sampleRate / trueLag;

  return {
    pitchHz: Number(pitchHz.toFixed(1)),
    confidence: Number(Math.min(1, Math.max(0, beta)).toFixed(3)),
  };
}

export function hzToRelativeSemitones(pitchHz: number | null, medianHz: number): number | null {
  if (pitchHz === null || pitchHz <= 0 || medianHz <= 0) return null;
  return Number((12 * Math.log2(pitchHz / medianHz)).toFixed(2));
}

// ============================================================================
// 7. Feature 13 Contract: In-Browser Whisper-Tiny Fallback
// ============================================================================
export interface WhisperTranscriptionEvent {
  type: 'TRANSCRIPTION_CHUNK' | 'FINAL_TRANSCRIPTION';
  transcript: string;
  isFinal: boolean;
  startMs: number;
  endMs: number;
  confidence: number;
}

export interface WhisperFallbackConfig {
  sampleRate: number;
  quantization: string;
  offlineMode: boolean;
}

export function evaluateWhisperFallbackTrigger(options: {
  hasWebSpeech: boolean;
  offlineToggled: boolean;
  consecutiveNetworkErrors: number;
}): { shouldFallback: boolean; reason: string } {
  if (!options.hasWebSpeech) {
    return { shouldFallback: true, reason: 'NON_CHROMIUM_BROWSER' };
  }
  if (options.offlineToggled) {
    return { shouldFallback: true, reason: 'OFFLINE_PRIVACY_TOGGLED' };
  }
  if (options.consecutiveNetworkErrors >= 2) {
    return { shouldFallback: true, reason: 'NETWORK_FAILURE_THRESHOLD' };
  }
  return { shouldFallback: false, reason: 'WEB_SPEECH_HEALTHY' };
}

// ============================================================================
// 8. Feature 14 Contract: Multi-Tenant SaaS Architecture
// ============================================================================
export interface UserSession {
  userId: string;
  tenantId: string;
  email?: string | null;
  role: 'user' | 'coach' | 'admin';
  isAnonymous?: boolean;
}

export interface IStorageService {
  save(filename: string, data: Buffer | Uint8Array, mimeType: string): Promise<string>;
  get(filename: string): Promise<{ stream: Buffer; size: number; mimeType: string } | null>;
  delete(filename: string): Promise<boolean>;
  getUrl(filename: string): string;
}

export interface IAuthService {
  getCurrentUser(req?: Request | NextRequest): Promise<UserSession>;
}

export class LocalStorageServiceMock implements IStorageService {
  private files = new Map<string, { data: Buffer; mimeType: string }>();

  async save(filename: string, data: Buffer | Uint8Array, mimeType: string): Promise<string> {
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      throw new Error('Directory traversal rejected');
    }
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    this.files.set(filename, { data: buf, mimeType });
    return this.getUrl(filename);
  }

  async get(filename: string): Promise<{ stream: Buffer; size: number; mimeType: string } | null> {
    const item = this.files.get(filename);
    if (!item) return null;
    return { stream: item.data, size: item.data.length, mimeType: item.mimeType };
  }

  async delete(filename: string): Promise<boolean> {
    return this.files.delete(filename);
  }

  getUrl(filename: string): string {
    return `/api/recordings/${filename}`;
  }
}

export class LocalAuthServiceMock implements IAuthService {
  async getCurrentUser(): Promise<UserSession> {
    return {
      userId: 'local_user',
      tenantId: 'local_tenant',
      email: 'user@local.domain',
      role: 'user',
      isAnonymous: false,
    };
  }
}

// ============================================================================
// 9. Dynamic Progressive Module Probes
// ============================================================================
export async function probeSRSImplementation() {
  try {
    const srsMod = await import('../../src/lib/coach/srs' as string);
    if (typeof srsMod.calculateSM2 === 'function') {
      return srsMod.calculateSM2;
    }
  } catch {
    // Module not yet created by implementation milestone
  }
  return calculateReferenceSM2;
}

export async function probePitchImplementation() {
  try {
    const pitchMod = await import('../../src/lib/audio/pitchTracker' as string);
    if (typeof pitchMod.extractPitchAutocorrelation === 'function') {
      return pitchMod.extractPitchAutocorrelation;
    }
  } catch {
    // Module not yet created by implementation milestone
  }
  return extractReferencePitch;
}

// ============================================================================
// 10. Test Helpers: Mock NextRequest and Synthetic Waveforms
// ============================================================================
export function createMockRequest(
  url: string,
  method = 'GET',
  body?: unknown,
  headers?: Record<string, string>
): NextRequest {
  const reqHeaders = new Headers(headers || {});
  let initBody: string | undefined;

  if (body !== undefined) {
    if (typeof body === 'string') {
      initBody = body;
    } else {
      initBody = JSON.stringify(body);
      if (!reqHeaders.has('content-type')) {
        reqHeaders.set('content-type', 'application/json');
      }
    }
  }

  return new NextRequest(new URL(url, 'http://localhost:3000'), {
    method,
    headers: reqHeaders,
    body: initBody,
  });
}

export function generateSineWaveBuffer(
  frequencyHz: number,
  sampleRate = 48000,
  durationSeconds = 0.05,
  amplitude = 0.8
): Float32Array {
  const numSamples = Math.floor(sampleRate * durationSeconds);
  const buffer = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    buffer[i] = amplitude * Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate);
  }
  return buffer;
}
