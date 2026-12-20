import { NextRequest, NextResponse } from 'next/server';
import Groq from 'groq-sdk';
import {
  buildPartnerSystemPrompt,
  cleanPartnerJsonResponse,
  DialogueRole,
  PartnerResponsePayload,
} from '@/lib/coach/partner';

const GROQ_FALLBACK_MODELS = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'allam-2-7b',
];

interface ChatHistoryItem {
  speaker: 'ai' | 'user';
  text: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      role = 'ielts_examiner',
      topic = 'General Discussion',
      stage,
      userSpeechText = '',
      conversationHistory = [] as ChatHistoryItem[],
      backend = 'groq',
      model = 'qwen/qwen3.8-27b',
      apiKey,
      speechDurationMs,
    } = body;

    const validatedRole: DialogueRole =
      role === 'job_interviewer' || role === 'conversational_partner'
        ? role
        : 'ielts_examiner';

    // Calculate pacing WPM
    let turnPacingWpm: number | undefined;
    if (typeof speechDurationMs === 'number' && speechDurationMs > 300 && userSpeechText) {
      const words = userSpeechText.trim().split(/\s+/).filter(Boolean).length;
      const minutes = speechDurationMs / 60000;
      if (minutes > 0) {
        turnPacingWpm = Math.round(words / minutes);
      }
    }

    const systemPrompt = buildPartnerSystemPrompt(validatedRole, topic, stage);

    // Format conversation history for LLM
    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
    ];

    if (Array.isArray(conversationHistory)) {
      for (const turn of conversationHistory.slice(-8)) {
        if (!turn.text) continue;
        messages.push({
          role: turn.speaker === 'user' ? 'user' : 'assistant',
          content: turn.text,
        });
      }
    }

    // Append the latest user turn if provided, or start prompt if first turn
    if (userSpeechText && userSpeechText.trim().length > 0) {
      messages.push({
        role: 'user',
        content: `User latest spoken turn: "${userSpeechText.trim()}"`,
      });
    } else {
      messages.push({
        role: 'user',
        content: `Start the conversation on topic: "${topic}". Ask your opening question as ${validatedRole}.`,
      });
    }

    let rawResponse = '';
    const groqKey = apiKey || process.env.GROQ_API_KEY;

    if (backend === 'groq' && groqKey) {
      const groq = new Groq({ apiKey: groqKey });
      const candidateModels = [model, ...GROQ_FALLBACK_MODELS.filter((m) => m !== model)];
      let lastErr: unknown;

      for (const m of candidateModels) {
        try {
          const completion = await groq.chat.completions.create({
            messages,
            model: m,
            response_format: { type: 'json_object' },
            temperature: 0.2,
          });
          rawResponse = completion.choices[0]?.message?.content || '{}';
          break;
        } catch (err) {
          lastErr = err;
          console.warn(`Partner LLM groq model ${m} failed, trying next:`, err);
        }
      }

      if (!rawResponse && lastErr) {
        console.warn('All Groq models failed for partner dialogue, falling back to heuristic reply');
      }
    } else if (backend === 'ollama') {
      try {
        const ollamaUrl = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
        const res = await fetch(`${ollamaUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: model || 'llama3.2',
            messages,
            format: 'json',
            stream: false,
            options: { temperature: 0.2 },
          }),
        });
        if (res.ok) {
          const data = await res.json();
          rawResponse = data.message?.content || '{}';
        }
      } catch (ollamaErr) {
        console.warn('Ollama unavailable for partner dialogue:', ollamaErr);
      }
    }

    let responsePayload: PartnerResponsePayload;

    if (rawResponse) {
      responsePayload = cleanPartnerJsonResponse(rawResponse, userSpeechText);
    } else {
      // Heuristic fallback response when no active LLM backend is configured or reachable
      responsePayload = generateHeuristicPartnerTurn(
        validatedRole,
        topic,
        userSpeechText,
        stage,
        conversationHistory.length
      );
    }

    if (turnPacingWpm !== undefined && responsePayload.coaching_feedback) {
      responsePayload.coaching_feedback.turn_pacing_wpm = turnPacingWpm;
    }

    return NextResponse.json({
      success: true,
      ...responsePayload,
    });
  } catch (error: unknown) {
    console.error('Conversational partner API error:', error);
    const message = error instanceof Error ? error.message : 'Internal error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

/**
 * Deterministic fallback dialogue generator for offline / test / no-key situations.
 */
function generateHeuristicPartnerTurn(
  role: DialogueRole,
  topic: string,
  userText: string,
  currentStage?: string,
  turnsCount = 0
): PartnerResponsePayload {
  const trimmed = userText.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);

  let aiSpeech = '';
  let stage = currentStage || 'part_1';
  let isFinal = false;

  if (role === 'ielts_examiner') {
    if (turnsCount === 0 || words.length === 0) {
      aiSpeech = `Good afternoon. Today we're discussing ${topic}. To start, could you tell me about your daily routine?`;
      stage = 'part_1';
    } else if (turnsCount <= 2) {
      aiSpeech = `Thank you. Now let's discuss how your interest in this subject began. What first drew your attention to it?`;
      stage = 'part_1';
    } else if (turnsCount <= 4) {
      aiSpeech = `Moving on to Part 2, here is your cue topic: Describe a memorable achievement related to this. You may speak for one to two minutes.`;
      stage = 'part_2';
    } else {
      aiSpeech = `In Part 3, let's explore broader trends. Do you believe technological developments will fundamentally change this field?`;
      stage = 'part_3';
      isFinal = turnsCount >= 6;
    }
  } else if (role === 'job_interviewer') {
    if (turnsCount === 0 || words.length === 0) {
      aiSpeech = `Welcome! Thank you for meeting with us. Could you walk me through your background and how it relates to this role?`;
      stage = 'icebreaker';
    } else if (turnsCount <= 2) {
      aiSpeech = `Tell me about a specific situation where you faced an unexpected technical roadblock. What exact actions did you take?`;
      stage = 'behavioral';
    } else if (turnsCount <= 4) {
      aiSpeech = `What were the concrete, measurable results of those actions, and what would you do differently in retrospect?`;
      stage = 'behavioral';
    } else {
      aiSpeech = `Do you have any questions for me regarding our team, architecture, or roadmap?`;
      stage = 'wrapup';
      isFinal = turnsCount >= 6;
    }
  } else {
    if (turnsCount === 0 || words.length === 0) {
      aiSpeech = `Hey! It's so nice to chat. We're talking about ${topic} today — what's your take on it?`;
      stage = 'casual';
    } else {
      aiSpeech = `That makes total sense! I especially like your point about that. How do your friends usually feel about it?`;
      stage = 'casual';
      isFinal = turnsCount >= 8;
    }
  }

  // Basic grammar heuristic for offline mode
  let hasError = false;
  const original = trimmed;
  let corrected = trimmed;
  let errorSpan = '';
  let correctedSpan = '';
  let reason = '';
  let betterAlternative = '';

  if (trimmed.toLowerCase().includes('i am agree')) {
    hasError = true;
    errorSpan = 'I am agree';
    correctedSpan = 'I agree';
    corrected = trimmed.replace(/i am agree/i, 'I agree');
    reason = '"Agree" is a verb in English, so use "I agree" rather than "I am agree".';
    betterAlternative = 'I completely agree with that perspective.';
  } else if (trimmed.toLowerCase().includes('he go to')) {
    hasError = true;
    errorSpan = 'he go to';
    correctedSpan = 'he goes to';
    corrected = trimmed.replace(/he go to/i, 'he goes to');
    reason = 'Third-person singular present requires "goes".';
    betterAlternative = 'He goes to work early every day.';
  }

  return {
    ai_speech_text: aiSpeech,
    stage,
    coaching_feedback: {
      has_error: hasError,
      original,
      corrected,
      error_span: errorSpan,
      corrected_span: correctedSpan,
      category: hasError ? 'Grammar' : 'None',
      reason,
      better_native_alternative: betterAlternative,
    },
    is_final_turn: isFinal,
  };
}
