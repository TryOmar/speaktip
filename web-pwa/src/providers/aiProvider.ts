import { cleanJsonStr, isPunctuationOnlyDiff } from '@engine/coach/diffValidator';
import { analyzeOffline } from '../coachEngine';
import type { AIProviderId, CoachingResult, RegisterMode } from '../types';

export interface AICoachConfig {
  provider: AIProviderId;
  apiKey?: string;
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

  try {
    if (config.provider === 'ollama') {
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return parseAiPayload(data?.message?.content || '{}', trimmed, 'ollama', Math.round(performance.now() - t0));
    }

    if (config.provider === 'groq') {
      if (!config.apiKey?.trim()) return fallback('No Groq key added; used built-in coach.');
      const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey.trim()}`,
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return parseAiPayload(data?.choices?.[0]?.message?.content || '{}', trimmed, 'groq', Math.round(performance.now() - t0));
    }

    if (config.provider === 'gemini') {
      if (!config.apiKey?.trim()) return fallback('No Gemini key added; used built-in coach.');
      const model = config.model || 'gemini-2.5-flash';
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': config.apiKey.trim(),
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
          }),
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      return parseAiPayload(raw, trimmed, 'gemini', Math.round(performance.now() - t0));
    }

    if (config.provider === 'openai-compatible') {
      if (!config.baseUrl?.trim() || !config.apiKey?.trim()) {
        return fallback('Add base URL and key; used built-in coach.');
      }
      const res = await fetchWithTimeout(`${trimSlash(config.baseUrl)}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey.trim()}`,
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return parseAiPayload(data?.choices?.[0]?.message?.content || '{}', trimmed, 'openai-compatible', Math.round(performance.now() - t0));
    }
  } catch {
    return fallback('Switched to built-in offline coach because your provider could not be reached.');
  }

  return fallback();
}

export async function testAIConnection(config: AICoachConfig): Promise<ConnectionTestResult> {
  const t0 = performance.now();
  if (config.provider === 'offline') {
    return { ok: true, latencyMs: 1, message: 'Built-in offline coach is ready.' };
  }
  const res = await runCoachWithFallback('I have went to the store yesterday.', config);
  const latencyMs = Math.round(performance.now() - t0);
  if (res.tierUsed === config.provider) {
    return { ok: true, latencyMs, message: `Connected (${latencyMs} ms).` };
  }
  if (config.provider === 'ollama') {
    return {
      ok: false,
      latencyMs,
      message: 'Could not reach Ollama. Make sure it is running with OLLAMA_ORIGINS="https://speaktip.vercel.app".',
    };
  }
  return {
    ok: false,
    latencyMs,
    message: 'Could not connect. Check your API key, model name, or browser access settings.',
  };
}
