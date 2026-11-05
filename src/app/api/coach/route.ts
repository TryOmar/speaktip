import { NextRequest, NextResponse } from 'next/server';
import Groq from 'groq-sdk';
import crypto from 'crypto';
import { db, schema } from '@/db';
import { ensureSession } from '@/db/recordings';
import { buildCoachSystemPrompt, CoachFeedback } from '@/lib/coach/prompt';
import { splitIntoAtomicSentences } from '@/lib/coach/sentenceSplitter';
import { isPunctuationOnlyDiff, cleanJsonStr } from '@/lib/coach/diffValidator';

const GROQ_FALLBACK_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'allam-2-7b',
];

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      text,
      backend = 'groq',
      model = 'qwen/qwen3.8-27b',
      apiKey,
      sessionId,
      audioStartMs,
      audioEndMs,
      clientUtteranceId,
      mode = 'conversational',
      recentContext = [],
    } = body;

    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      return NextResponse.json({ skipped: true, reason: 'Empty text' }, { status: 400 });
    }

    // Split speech into atomic thoughts (sub-18 words)
    const clauses = splitIntoAtomicSentences(text);
    if (clauses.length === 0) {
      return NextResponse.json({ skipped: true, reason: 'No valid clauses' });
    }

    // A client-owned sentence block is already one atomic unit. Allow a
    // one-word answer there ("Yes.", "Correct.") while keeping the legacy
    // batch filter for longer free-form transcripts.
    const minimumWords = clientUtteranceId ? 1 : 2;
    const processedClauses = clauses.filter(
      (clause) => clause.trim().split(/\s+/).filter(Boolean).length >= minimumWords
    );

    if (processedClauses.length === 0) {
      return NextResponse.json({
        success: true,
        count: 0,
        results: [],
        clientUtteranceId: clientUtteranceId ?? null,
      });
    }

    const totalWords = processedClauses.reduce(
      (acc, clause) => acc + clause.trim().split(/\s+/).filter(Boolean).length,
      0
    );
    const hasClientStart = typeof audioStartMs === 'number' && Number.isFinite(audioStartMs);
    const hasClientRange =
      hasClientStart &&
      typeof audioEndMs === 'number' &&
      Number.isFinite(audioEndMs) &&
      audioEndMs >= audioStartMs;
    let currentClauseStart = hasClientStart ? audioStartMs : null;
    const totalDuration = hasClientRange ? Math.max(0, audioEndMs - audioStartMs) : null;

    const results = [];

    for (let clauseIndex = 0; clauseIndex < processedClauses.length; clauseIndex++) {
      const clause = processedClauses[clauseIndex];
      const words = clause.trim().split(/\s+/).filter(Boolean);

      let clauseStartMs: number | null = null;
      let clauseEndMs: number | null = null;

      if (hasClientRange && processedClauses.length === 1) {
        // The client captured a real acoustic onset and end offset. Never
        // replace those with a word-count estimate.
        clauseStartMs = Math.round(audioStartMs);
        clauseEndMs = Math.round(audioEndMs);
      } else if (
        currentClauseStart !== null &&
        totalDuration !== null &&
        totalWords > 0
      ) {
        const isLast = clauseIndex === processedClauses.length - 1;
        const portion = (words.length / totalWords) * totalDuration;
        clauseStartMs = Math.round(currentClauseStart);
        clauseEndMs = isLast
          ? Math.round(audioStartMs + totalDuration)
          : Math.round(currentClauseStart + portion);
        currentClauseStart = clauseEndMs;
      } else if (hasClientStart) {
        clauseStartMs = Math.round(audioStartMs);
      }

      const utteranceId = crypto.randomBytes(5).toString('hex');
      const startTime = Date.now();
      let rawResponse = '';
      let parsedFeedback: CoachFeedback | null = null;
      let effectiveModel = model;

      const systemPrompt = buildCoachSystemPrompt(
        typeof mode === 'string' ? mode : 'conversational'
      );
      let userMessage = clause;
      if (Array.isArray(recentContext) && recentContext.length > 0) {
        const cleanContext = recentContext
          .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          .slice(-3)
          .join(' ... ');
        if (cleanContext) {
          userMessage = `[Previous context: ${cleanContext}]\nTarget clause: "${clause}"`;
        }
      }

      try {
        if (backend === 'groq') {
          const groqKey = apiKey || process.env.GROQ_API_KEY;
          if (!groqKey) {
            return NextResponse.json(
              {
                error: 'Groq API key not configured. Please enter your API key in Settings or set GROQ_API_KEY in .env.local',
              },
              { status: 400 }
            );
          }

          const groq = new Groq({ apiKey: groqKey });
          
          // Try requested model first, fallback if unavailable
          const modelsToTry = [model, ...GROQ_FALLBACK_MODELS.filter((m) => m !== model)];
          let lastErr: unknown = null;
          let completion: Groq.Chat.Completions.ChatCompletion | null = null;

          for (const m of modelsToTry) {
            try {
              completion = await groq.chat.completions.create({
                model: m,
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userMessage },
                ],
                response_format: { type: 'json_object' },
                temperature: 0.1,
              });
              effectiveModel = m;
              break;
            } catch (err: unknown) {
              lastErr = err;
              console.warn(`Groq model ${m} failed, trying fallback...`);
            }
          }

          if (!completion) {
            if (lastErr instanceof Error) {
              throw lastErr;
            }
            throw new Error('All Groq models failed');
          }

          rawResponse = completion.choices[0]?.message?.content || '{}';
        } else {
          // Local Ollama
          const ollamaUrl = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
          const res = await fetch(`${ollamaUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: model || 'llama3.2',
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userMessage },
              ],
              format: 'json',
              stream: false,
              options: { temperature: 0.1 },
            }),
          });

          if (!res.ok) {
            throw new Error(`Ollama server returned status ${res.status}. Is Ollama running on port 11434?`);
          }

          const data = await res.json();
          rawResponse = data.message?.content || '{}';
        }

        const cleaned = cleanJsonStr(rawResponse);
        parsedFeedback = JSON.parse(cleaned);

        // Filter false positive punctuation/casing differences
        if (
          parsedFeedback &&
          parsedFeedback.has_error &&
          isPunctuationOnlyDiff(parsedFeedback.original, parsedFeedback.corrected)
        ) {
          parsedFeedback.has_error = false;
        }
      } catch (err: unknown) {
        console.error('Coaching inference error for clause:', clause, err);
        const errMessage = err instanceof Error ? err.message : 'Inference error';
        parsedFeedback = {
          has_error: false,
          original: clause,
          corrected: clause,
          error_span: '',
          corrected_span: '',
          category: 'Error',
          reason: errMessage,
          better_native_alternative: clause,
        };
      }

      const latencyMs = Date.now() - startTime;
      const feedbackId = crypto.randomUUID();
      const now = new Date();

      if (parsedFeedback) {
        parsedFeedback.utterance_id = utteranceId;
        parsedFeedback.latency_ms = latencyMs;
        parsedFeedback.backend_used = `${backend} (${effectiveModel})`;

        // Persist utterance and feedback into SQLite atomically
        try {
          // Create the parent session row only when we are actually storing
          // an utterance, so failed calls don't leave empty sessions behind.
          if (sessionId) ensureSession(sessionId);

          db.transaction((tx) => {
            tx.insert(schema.utterances)
              .values({
                id: utteranceId,
                sessionId: sessionId || null,
                userId: 'local_user',
                text: clause,
                language: 'en-US',
                isStarred: false,
                audioStartMs: clauseStartMs,
                audioEndMs: clauseEndMs,
                createdAt: now,
              })
              .run();

            tx.insert(schema.feedback)
              .values({
                id: feedbackId,
                utteranceId: utteranceId,
                hasError: parsedFeedback.has_error,
                original: parsedFeedback.original || clause,
                corrected: parsedFeedback.corrected || clause,
                errorSpan: parsedFeedback.error_span || '',
                correctedSpan: parsedFeedback.corrected_span || '',
                category: parsedFeedback.category || 'Grammar',
                reason: parsedFeedback.reason || '',
                betterNativeAlternative: parsedFeedback.better_native_alternative || '',
                latencyMs,
                backendUsed: `${backend} (${effectiveModel})`,
                createdAt: now,
              })
              .run();
          });
        } catch (dbErr) {
          console.error('Failed to insert into local DB:', dbErr);
        }

        results.push({
          utteranceId,
          clause,
          clientUtteranceId: clientUtteranceId ?? null,
          clauseIndex,
          feedback: parsedFeedback,
          audioStartMs: clauseStartMs,
          audioEndMs: clauseEndMs,
          latencyMs,
          timestamp: now.toISOString(),
        });
      }
    }

    return NextResponse.json({
      success: true,
      count: results.length,
      results,
      result: results[0] ?? null,
      clientUtteranceId: clientUtteranceId ?? null,
    });
  } catch (error: unknown) {
    console.error('API /api/coach error:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
