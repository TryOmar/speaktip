import type { TTSProviderId } from '../types';
import type { ConnectionTestResult } from './aiProvider';
import { classifyHttpStatus, parseRetryAfterMs, ttsKeyBalancer } from './keyStore';

export type AccentCode = 'US' | 'UK' | 'AU' | 'CA' | 'IN' | 'Other';
export type VoiceTier = 'natural' | 'standard';

export interface TTSConfig {
  provider: TTSProviderId;
  apiKey?: string;
  apiKeys?: string[];
  baseUrl?: string;
  voiceId: string;
  rate: number; // 0.75 - 1.25
  onWordBoundary?: (charIndex: number) => void;
}

export interface VoiceOption {
  id: string;
  displayName: string;
  rawName: string;
  lang: string;
  accentCode: AccentCode;
  tier: VoiceTier;
  isLocal: boolean;
}

class TtsHttpError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(status: number, retryAfterMs?: number) {
    super(`HTTP ${status}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const MAX_CACHE = 30;
const audioCache = new Map<string, string>();
let currentAudio: HTMLAudioElement | null = null;
let playbackGen = 0;
let activeCancelCb: (() => void) | null = null;

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function clampRate(rate: number): number {
  return Math.min(1.25, Math.max(0.75, Number.isFinite(rate) ? rate : 1));
}

function resolveKeyPool(config: TTSConfig): string[] {
  const pool = (config.apiKeys || []).map((k) => k.trim()).filter(Boolean);
  if (pool.length > 0) return Array.from(new Set(pool));
  const single = (config.apiKey || '').trim();
  return single ? [single] : [];
}

function putCache(key: string, url: string): void {
  if (audioCache.has(key)) return;
  if (audioCache.size >= MAX_CACHE) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey) {
      URL.revokeObjectURL(audioCache.get(oldestKey)!);
      audioCache.delete(oldestKey);
    }
  }
  audioCache.set(key, url);
}

export function clearAudioCache(): void {
  for (const url of audioCache.values()) {
    URL.revokeObjectURL(url);
  }
  audioCache.clear();
}

export function registerPlaybackStopListener(cb: (() => void) | null): void {
  activeCancelCb = cb;
}

export function stopSpeaking(): void {
  playbackGen += 1;
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore Chromium cancellation edge cases
    }
  }
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  if (activeCancelCb) {
    const cb = activeCancelCb;
    activeCancelCb = null;
    cb();
  }
}

function parseAccentCode(lang: string, name: string): AccentCode {
  const l = lang.toLowerCase();
  if (l.startsWith('en-us') || /\bUS\b|United States/i.test(name)) return 'US';
  if (l.startsWith('en-gb') || /\bUK\b|United Kingdom|British/i.test(name)) return 'UK';
  if (l.startsWith('en-au') || /Australia/i.test(name)) return 'AU';
  if (l.startsWith('en-ca') || /Canada/i.test(name)) return 'CA';
  if (l.startsWith('en-in') || /India/i.test(name)) return 'IN';
  return 'Other';
}

function cleanVoiceDisplayName(rawName: string): string {
  let clean = rawName.trim();
  // Microsoft Edge: "Microsoft Aria Online (Natural) - English (United States)"
  clean = clean.replace(/^Microsoft\s+/i, '');
  clean = clean.replace(/\s+Online\s*\(Natural\)/i, '');
  clean = clean.replace(/\s+Multilingual/i, ' (Multi)');
  clean = clean.replace(/\s*-\s*English\s*\([^)]+\)\s*$/i, '');
  clean = clean.replace(/\s*Desktop\s*$/i, '');
  // Apple/macOS: "Daniel (Enhanced)", "Flo (English (US))"
  clean = clean.replace(/\s*\(English\s*\([^)]+\)\)\s*$/i, '');
  clean = clean.replace(/\s*\((Enhanced|Premium|Compact)\)\s*$/i, '');
  // Chrome/Google: "Google US English", "Google UK English Female"
  if (/^Google\s+/i.test(clean)) {
    clean = clean.replace(/^Google\s+(US|UK|AU|CA|IN)\s+English\s*/i, (_m, _acc) => 'Google ');
    clean = clean.replace(/\s+/g, ' ').trim();
    if (clean === 'Google') clean = 'Google Standard';
  }
  return clean.trim() || rawName;
}

export function rankBrowserVoices(voices: SpeechSynthesisVoice[]): VoiceOption[] {
  const score = (v: SpeechSynthesisVoice): number => {
    let s = 0;
    if (/Microsoft .* Online \(Natural\)/i.test(v.name)) s += 120;
    else if (/Natural|Neural|Premium|Enhanced/i.test(v.name)) s += 70;
    if (/Aria|Jenny|Guy|Ryan|Sonia|Ava|Andrew|Emma|Brian/i.test(v.name)) s += 18;
    if (v.lang.toLowerCase().startsWith('en-us') || v.lang.toLowerCase().startsWith('en-gb')) s += 15;
    if (!navigator.onLine && v.localService) s += 90;
    else if (v.localService) s += 8;
    return s;
  };

  return [...voices]
    .filter((v) => v.lang.toLowerCase().startsWith('en'))
    .sort((a, b) => score(b) - score(a))
    .map((v) => {
      const isNatural = /Natural|Neural|Premium|Enhanced/i.test(v.name);
      return {
        id: v.name,
        displayName: cleanVoiceDisplayName(v.name),
        rawName: v.name,
        lang: v.lang,
        accentCode: parseAccentCode(v.lang, v.name),
        tier: isNatural ? 'natural' : 'standard',
        isLocal: v.localService,
      };
    });
}

function pcm16Base64ToWavBlob(base64Pcm: string, sampleRate = 24000): Blob {
  const bin = atob(base64Pcm);
  const pcmLen = bin.length;
  const buffer = new ArrayBuffer(44 + pcmLen);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmLen, true);
  for (let i = 0; i < pcmLen; i++) view.setUint8(44 + i, bin.charCodeAt(i));
  return new Blob([buffer], { type: 'audio/wav' });
}

function speakBrowser(
  text: string,
  voiceId: string,
  rate: number,
  gen: number,
  onWordBoundary?: (charIndex: number) => void
): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window) || gen !== playbackGen) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const u = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const chosen =
      voices.find((v) => v.name === voiceId) ||
      voices.find((v) => /Microsoft .* Online \(Natural\)/i.test(v.name) && v.lang.toLowerCase().startsWith('en')) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en'));
    if (chosen) {
      u.voice = chosen;
      u.lang = chosen.lang;
    } else {
      u.lang = 'en-US';
    }
    u.rate = clampRate(rate);
    if (onWordBoundary) {
      u.onboundary = (ev) => {
        if (gen !== playbackGen) return;
        if (ev.name === 'word') {
          onWordBoundary(ev.charIndex);
        }
      };
    }
    // Safety guard for Chromium dropped onend after cancel()
    const fallbackMs = Math.min(25_000, Math.max(4_000, text.length * 140));
    const timer = window.setTimeout(finish, fallbackMs);
    const origEnd = finish;
    u.onend = () => { window.clearTimeout(timer); origEnd(); };
    u.onerror = () => { window.clearTimeout(timer); origEnd(); };
    try {
      window.speechSynthesis.speak(u);
    } catch {
      window.clearTimeout(timer);
      finish();
    }
  });
}

async function fetchTtsBlobWithKey(text: string, config: TTSConfig, key: string): Promise<Blob> {
  const rate = clampRate(config.rate);

  if (config.provider === 'google-cloud-tts') {
    const res = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: 'en-US', name: config.voiceId || 'en-US-Neural2-F' },
        audioConfig: { audioEncoding: 'MP3', speakingRate: rate },
      }),
    });
    if (!res.ok) throw new TtsHttpError(res.status, parseRetryAfterMs(res));
    const data = await res.json();
    const bin = atob(data.audioContent);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'audio/mpeg' });
  }

  if (config.provider === 'gemini-tts') {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voiceId || 'Kore' } } },
          },
        }),
      }
    );
    if (!res.ok) throw new TtsHttpError(res.status, parseRetryAfterMs(res));
    const data = await res.json();
    const b64 = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!b64) throw new Error('Empty audio response');
    return pcm16Base64ToWavBlob(b64, 24000);
  }

  if (config.provider === 'elevenlabs') {
    const voice = encodeURIComponent(config.voiceId || 'EXAVITQu4vr4xnSDxMaL');
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'xi-api-key': key, Accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: 'eleven_flash_v2_5',
        voice_settings: { stability: 0.5, similarity_boost: 0.75, speed: rate },
      }),
    });
    if (!res.ok) throw new TtsHttpError(res.status, parseRetryAfterMs(res));
    return res.blob();
  }

  const base = trimSlash(config.baseUrl || 'https://api.openai.com/v1');
  const res = await fetch(`${base}/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini-tts',
      voice: config.voiceId || 'alloy',
      input: text,
      speed: rate,
      response_format: 'mp3',
    }),
  });
  if (!res.ok) throw new TtsHttpError(res.status, parseRetryAfterMs(res));
  return res.blob();
}

function playAudioUrl(url: string, gen: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (gen !== playbackGen) {
      resolve();
      return;
    }
    const audio = new Audio(url);
    currentAudio = audio;
    const cleanup = () => {
      if (currentAudio === audio) currentAudio = null;
    };
    audio.onended = () => { cleanup(); resolve(); };
    audio.onerror = () => { cleanup(); reject(new Error('Audio playback failed')); };
    audio.play().catch((err) => { cleanup(); reject(err); });
  });
}

export async function speakWithFallback(
  text: string,
  config: TTSConfig
): Promise<{ usedFallback: boolean; cancelled?: boolean; error?: string }> {
  stopSpeaking();
  const gen = playbackGen;

  if (config.provider === 'browser' || !navigator.onLine) {
    await speakBrowser(text, config.voiceId, config.rate, gen, config.onWordBoundary);
    return { usedFallback: config.provider !== 'browser', cancelled: gen !== playbackGen };
  }

  const cacheKey = `${config.provider}|${config.voiceId}|${clampRate(config.rate)}|${text}`;
  const cachedUrl = audioCache.get(cacheKey);
  if (cachedUrl) {
    try {
      await playAudioUrl(cachedUrl, gen);
      return { usedFallback: false, cancelled: gen !== playbackGen };
    } catch {
      // fall through to browser voice
    }
  }

  const pool = resolveKeyPool(config);
  if (pool.length === 0) {
    await speakBrowser(text, '', config.rate, gen, config.onWordBoundary);
    return { usedFallback: true, cancelled: gen !== playbackGen, error: 'Missing voice API key' };
  }

  const ordered = ttsKeyBalancer.getCandidateOrder(config.provider, pool);
  let lastError = 'Voice provider unavailable';

  for (const key of ordered) {
    if (gen !== playbackGen) return { usedFallback: false, cancelled: true };
    try {
      const blob = await fetchTtsBlobWithKey(text, config, key);
      if (gen !== playbackGen) return { usedFallback: false, cancelled: true };
      ttsKeyBalancer.markSuccess(config.provider, key);
      const url = URL.createObjectURL(blob);
      putCache(cacheKey, url);
      await playAudioUrl(url, gen);
      return { usedFallback: false, cancelled: gen !== playbackGen };
    } catch (err) {
      if (err instanceof TtsHttpError) {
        ttsKeyBalancer.markFailure(config.provider, key, classifyHttpStatus(err.status), err.retryAfterMs);
        lastError = err.message;
      } else {
        ttsKeyBalancer.markFailure(config.provider, key, 'transient');
        lastError = err instanceof Error ? err.message : 'Voice provider unavailable';
      }
    }
  }

  if (gen !== playbackGen) return { usedFallback: false, cancelled: true };
  await speakBrowser(text, '', config.rate, gen, config.onWordBoundary);
  return { usedFallback: true, cancelled: gen !== playbackGen, error: lastError };
}

export async function testTTSVoice(config: TTSConfig): Promise<ConnectionTestResult> {
  const t0 = performance.now();
  const sample = 'Hello! This is your SpeakTip coach voice.';
  if (config.provider === 'browser') {
    const res = await speakWithFallback(sample, config);
    if (res.cancelled) return { ok: true, latencyMs: 0, message: 'Preview stopped.' };
    return { ok: true, latencyMs: Math.round(performance.now() - t0), message: 'Preview complete.' };
  }
  const pool = resolveKeyPool(config);
  if (pool.length === 0) {
    return { ok: false, latencyMs: 0, message: 'Add at least one voice API key first.' };
  }
  const res = await speakWithFallback(sample, config);
  if (res.cancelled) return { ok: true, latencyMs: 0, message: 'Preview stopped.' };
  const latencyMs = Math.round(performance.now() - t0);
  if (!res.usedFallback) {
    const poolNote = pool.length > 1 ? ` Pool: ${pool.length} balanced keys.` : '';
    return { ok: true, latencyMs, message: `Voice ready (${latencyMs} ms).${poolNote}` };
  }
  return {
    ok: false,
    latencyMs,
    message: `Could not reach voice provider with ${pool.length > 1 ? `your ${pool.length} keys` : 'your key'}. Played fallback voice.`,
  };
}
