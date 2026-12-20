import { cleanJsonStr, isPunctuationOnlyDiff } from '@engine/coach/diffValidator';
import { analyzeOffline } from '../coachEngine';
import type { AIProviderId, CoachingResult, RegisterMode } from '../types';
import { aiKeyBalancer, classifyHttpStatus, parseRetryAfterMs } from './keyStore';

export interface AICoachConfig {
  provider: AIProviderId;
  apiKey?: string;
  apiKeys?: string[];
  baseUrl?: string;
  model?: string;
  register: RegisterMode;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

const SYSTEM_PROMPT =
  'You are SpeakTip, a warm, concise English speaking coach. Return ONLY valid JSON with keys: ' +
  '{"isAccurate":boolean,"correctedText":string,"nativeUpgrade":string,"category":string,"tip":string}. ' +
  'Keep tips under 22 plain-English words. Do not use em dashes.';

class ProviderHttpError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(status: number, retryAfterMs?: number) {
    super(`HTTP ${status}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 12000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function resolveKeyPool(config: AICoachConfig): string[] {
  const pool = (config.apiKeys || []).map((k) => k.trim()).filter(Boolean);
  if (pool.length > 0) return Array.from(new Set(pool));
  const single = (config.apiKey || '').trim();
  return single ? [single] : [];
}

function parseAiPayload(rawJson: string, original: string, provider: AIProviderId, latencyMs: number): CoachingResult {
  const parsed = JSON.parse(cleanJsonStr(rawJson || '{}'));
  const corr = String(parsed.correctedText || original);
  const isAcc = Boolean(parsed.isAccurate) || isPunctuationOnlyDiff(original, corr);
  const tip = String(parsed.tip || (isAcc ? 'Clear and natural delivery.' : 'Try this smoother phrasing.'));
  return {
    isAccurate: isAcc,
    correctedText: isAcc ? original : corr,
    nativeUpgrade: String(parsed.nativeUpgrade || corr),
    category: String(parsed.category || (isAcc ? 'Fluent' : 'Grammar')),
    tip,
    diffs: isAcc ? [] : [{ bad: original, good: corr, category: String(parsed.category || 'Grammar'), why: tip }],
    tierUsed: provider,
    latencyMs,
    fillerCount: (original.match(/\b(um|uh|er|ah|basically|literally|you know)\b/gi) || []).length,
  };
}

async function callWithKey(
  provider: AIProviderId,
  apiKey: string,
  userPrompt: string,
  original: string,
  config: AICoachConfig,
  t0: number
): Promise<CoachingResult> {
  if (provider === 'groq') {
    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: config.model || 'llama-3.3-70b-versatile',
        temperature: 0.3,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) throw new ProviderHttpError(res.status, parseRetryAfterMs(res));
    const data = await res.json();
    return parseAiPayload(data?.choices?.[0]?.message?.content || '{}', original, 'groq', Math.round(performance.now() - t0));
  }

  if (provider === 'gemini') {
    const model = config.model || 'gemini-2.5-flash';
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
        }),
      }
    );
    if (!res.ok) throw new ProviderHttpError(res.status, parseRetryAfterMs(res));
    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    return parseAiPayload(raw, original, 'gemini', Math.round(performance.now() - t0));
  }

  const base = trimSlash(config.baseUrl || '');
  const res = await fetchWithTimeout(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: config.model || 'gpt-4o-mini',
      temperature: 0.3,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!res.ok) throw new ProviderHttpError(res.status, parseRetryAfterMs(res));
  const data = await res.json();
  return parseAiPayload(
    data?.choices?.[0]?.message?.content || '{}',
    original,
    'openai-compatible',
    Math.round(performance.now() - t0)
  );
}

export async function runCoachWithFallback(text: string, config: AICoachConfig): Promise<CoachingResult> {
  const trimmed = text.trim();
  const fallback = (note?: string): CoachingResult => {
    const res = analyzeOffline(trimmed, config.register);
    if (note) res.tip = `${res.tip} (${note})`;
    return res;
  };

  if (config.provider === 'offline') return fallback();
  if (!navigator.onLine && config.provider !== 'ollama') {
    return fallback('Offline right now; used built-in coach.');
  }

  const userPrompt = `Tone: ${config.register}. Sentence: "${trimmed}"`;
  const t0 = performance.now();

  if (config.provider === 'ollama') {
    try {
      const base = trimSlash(config.baseUrl || 'http://localhost:11434');
      const res = await fetchWithTimeout(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.model || 'llama3.2:3b',
          stream: false,
          format: 'json',
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) throw new ProviderHttpError(res.status);
      const data = await res.json();
      return parseAiPayload(data?.message?.content || '{}', trimmed, 'ollama', Math.round(performance.now() - t0));
    } catch {
      return fallback('Could not reach Ollama; used built-in coach.');
    }
  }

  if (config.provider === 'openai-compatible' && !config.baseUrl?.trim()) {
    return fallback('Add base URL first; used built-in coach.');
  }

  const pool = resolveKeyPool(config);
  if (pool.length === 0) {
    return fallback('No API key added; used built-in coach.');
  }

  const ordered = aiKeyBalancer.getCandidateOrder(config.provider, pool);
  for (const key of ordered) {
    try {
      const result = await callWithKey(config.provider, key, userPrompt, trimmed, config, t0);
      aiKeyBalancer.markSuccess(config.provider, key);
      return result;
    } catch (err) {
      if (err instanceof ProviderHttpError) {
        aiKeyBalancer.markFailure(config.provider, key, classifyHttpStatus(err.status), err.retryAfterMs);
      } else {
        aiKeyBalancer.markFailure(config.provider, key, 'transient');
      }
    }
  }

  return fallback('All keys unavailable; used built-in coach.');
}

export async function testAIConnection(config: AICoachConfig): Promise<ConnectionTestResult> {
  const t0 = performance.now();
  if (config.provider === 'offline') {
    return { ok: true, latencyMs: 1, message: 'Built-in offline coach is ready.' };
  }
  const pool = resolveKeyPool(config);
  const res = await runCoachWithFallback('I have went to the store yesterday.', config);
  const latencyMs = Math.round(performance.now() - t0);
  if (res.tierUsed === config.provider) {
    const poolNote = pool.length > 1 ? ` Pool: ${pool.length} balanced keys.` : '';
    return { ok: true, latencyMs, message: `Connected (${latencyMs} ms).${poolNote}` };
  }
  if (config.provider === 'ollama') {
    return {
      ok: false,
      latencyMs,
      message: 'Could not reach Ollama. Check OLLAMA_ORIGINS="https://speaktip.vercel.app".',
    };
  }
  if (pool.length === 0) {
    return { ok: false, latencyMs, message: 'Add at least one API key first.' };
  }
  return {
    ok: false,
    latencyMs,
    message: `Could not connect with ${pool.length > 1 ? `any of your ${pool.length} keys` : 'your key'}. Check key or model name.`,
  };
}
