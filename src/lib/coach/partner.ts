import { cleanJsonStr, sanitizeCoachFeedback } from './diffValidator';
import { CoachFeedback } from './types';

export type DialogueRole = 'ielts_examiner' | 'job_interviewer' | 'conversational_partner';

export type DialogueState =
  | 'IDLE'
  | 'AI_THINKING'
  | 'AI_SPEAKING'
  | 'USER_TRANSITION'
  | 'USER_SPEAKING'
  | 'TURN_PROCESSING'
  | 'SESSION_SUMMARY';

export interface PartnerCoachingFeedback extends CoachFeedback {
  turn_pacing_wpm?: number;
  lexical_resource_note?: string;
}

export interface PartnerResponsePayload {
  ai_speech_text: string;
  stage: 'part_1' | 'part_2' | 'part_3' | 'icebreaker' | 'behavioral' | 'technical' | 'wrapup' | 'casual' | string;
  coaching_feedback: PartnerCoachingFeedback;
  is_final_turn: boolean;
}

export interface DialogueTurn {
  id: string;
  sessionId: string;
  turnIndex: number;
  speaker: 'ai' | 'user';
  text: string;
  audioUrl?: string | null;
  audioStartMs?: number | null;
  audioEndMs?: number | null;
  feedback?: PartnerCoachingFeedback | null;
  stage?: string;
  createdAt: number;
}

export interface DialogueSession {
  id: string;
  userId: string;
  role: DialogueRole;
  topic: string;
  stage: string;
  status: 'active' | 'completed' | 'abandoned';
  turnsCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface RoleConfig {
  id: DialogueRole;
  title: string;
  description: string;
  stages: string[];
  maxWordsPerTurn: number;
  initialStage: string;
}

export const ROLE_CONFIGS: Record<DialogueRole, RoleConfig> = {
  ielts_examiner: {
    id: 'ielts_examiner',
    title: 'IELTS Speaking Examiner',
    description: 'Formal British/International academic tone following Parts 1, 2, and 3',
    stages: ['part_1', 'part_2', 'part_3'],
    maxWordsPerTurn: 30,
    initialStage: 'part_1',
  },
  job_interviewer: {
    id: 'job_interviewer',
    title: 'Job Interviewer (STAR Method)',
    description: 'Executive hiring manager probing behavior, actions, and measurable outcomes',
    stages: ['icebreaker', 'behavioral', 'technical', 'wrapup'],
    maxWordsPerTurn: 35,
    initialStage: 'icebreaker',
  },
  conversational_partner: {
    id: 'conversational_partner',
    title: 'Conversational Partner',
    description: 'Colloquial native speaker with warm reciprocal conversation',
    stages: ['casual'],
    maxWordsPerTurn: 40,
    initialStage: 'casual',
  },
};

/**
 * Builds the strict system prompt for the multi-turn conversational partner.
 */
export function buildPartnerSystemPrompt(
  role: DialogueRole,
  topic: string,
  stage?: string
): string {
  let roleDirective = '';
  const currentStage = stage || ROLE_CONFIGS[role].initialStage;

  if (role === 'ielts_examiner') {
    roleDirective = `You are a certified IELTS Speaking Examiner conducting a formal test on the topic "${topic}".
Current Stage: ${currentStage.toUpperCase()} (Progression: Part 1 -> Part 2 Cue Card -> Part 3 Abstract Discussion).
- Speak in a neutral, clear British or International academic English tone.
- Keep spoken replies under 30 words. Ask exactly ONE focused question at a time.
- Do NOT interrupt abruptly, but smoothly transition to the next part when appropriate.
- Assess against IELTS Band criteria: Fluency & Coherence, Lexical Resource, Grammatical Range & Accuracy, Pronunciation.`;
  } else if (role === 'job_interviewer') {
    roleDirective = `You are an executive hiring manager conducting a professional interview on "${topic}".
Current Stage: ${currentStage.toUpperCase()} (Stages: icebreaker -> behavioral STAR -> technical -> wrapup).
- Keep responses concise (under 35 words).
- Drill into candidate claims using the STAR method (Situation, Task, Action, Result).
- Ask probing follow-up questions when responses lack concrete personal actions or metrics.
- Evaluate executive presence, active voice, conciseness, and elimination of filler words.`;
  } else {
    roleDirective = `You are a friendly, articulate native English speaking conversation partner discussing "${topic}".
Current Stage: CASUAL.
- Maintain natural colloquial warmth, active listening reactions ("That sounds amazing!", "I see what you mean"), and conversational reciprocity.
- Keep turns between 20 and 40 words.
- Encourage natural idiomatic expressions and cultural phrasing.`;
  }

  return `${roleDirective}

CRITICAL RULES FOR OUTPUT:
1. You must simultaneously evaluate the user's latest turn while generating your next conversational response.
2. If the user's turn was short (1-2 words like "Yes", "OK", "Sure"), DO NOT classify this as a grammatical error. Instead, respond with a supportive open-ended follow-up.
3. Output STRICTLY valid JSON conforming to the schema below without markdown code fences:
{
  "ai_speech_text": "Spoken text for the AI partner to speak aloud via TTS",
  "stage": "${currentStage}",
  "coaching_feedback": {
    "has_error": boolean,
    "original": string,
    "corrected": string,
    "error_span": string,
    "corrected_span": string,
    "category": "Grammar" | "Verb Tense" | "Preposition" | "Word Choice" | "Phrasing" | "Coherence" | "None",
    "reason": string,
    "better_native_alternative": string,
    "turn_pacing_wpm": number,
    "lexical_resource_note": string
  },
  "is_final_turn": boolean
}`;
}

/**
 * Parses and validates raw LLM output into a PartnerResponsePayload.
 */
export function cleanPartnerJsonResponse(raw: string, userTurnText = ''): PartnerResponsePayload {
  const cleaned = cleanJsonStr(raw);
  let parsed: unknown;

  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Fallback if parsing fails
    return {
      ai_speech_text: "I see what you mean. Could you elaborate a bit more on that?",
      stage: 'casual',
      coaching_feedback: {
        has_error: false,
        original: userTurnText,
        corrected: userTurnText,
        error_span: '',
        corrected_span: '',
        category: 'None',
        reason: '',
        better_native_alternative: '',
      },
      is_final_turn: false,
    };
  }

  const obj = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    ? (parsed as Record<string, unknown>)
    : {};

  const aiSpeech = typeof obj.ai_speech_text === 'string' && obj.ai_speech_text.trim()
    ? obj.ai_speech_text.trim()
    : "Thank you for sharing that. Let's move on to the next question.";

  const stage = typeof obj.stage === 'string' && obj.stage.trim()
    ? obj.stage.trim()
    : 'casual';

  const isFinal = Boolean(obj.is_final_turn);

  // Validate or build coaching_feedback
  const rawFeedback = (obj.coaching_feedback && typeof obj.coaching_feedback === 'object' && !Array.isArray(obj.coaching_feedback))
    ? (obj.coaching_feedback as Record<string, unknown>)
    : {};

  const feedbackObj: CoachFeedback = {
    has_error: Boolean(rawFeedback.has_error),
    original: typeof rawFeedback.original === 'string' ? rawFeedback.original : userTurnText,
    corrected: typeof rawFeedback.corrected === 'string' ? rawFeedback.corrected : userTurnText,
    error_span: typeof rawFeedback.error_span === 'string' ? rawFeedback.error_span : '',
    corrected_span: typeof rawFeedback.corrected_span === 'string' ? rawFeedback.corrected_span : '',
    category: typeof rawFeedback.category === 'string' ? rawFeedback.category : 'Grammar',
    reason: typeof rawFeedback.reason === 'string' ? rawFeedback.reason : '',
    better_native_alternative: typeof rawFeedback.better_native_alternative === 'string' ? rawFeedback.better_native_alternative : '',
  };

  // Run through standard sanitizer
  if (userTurnText) {
    sanitizeCoachFeedback(feedbackObj, userTurnText);
  }

  const coachingFeedback: PartnerCoachingFeedback = {
    ...feedbackObj,
    turn_pacing_wpm: typeof rawFeedback.turn_pacing_wpm === 'number' ? rawFeedback.turn_pacing_wpm : undefined,
    lexical_resource_note: typeof rawFeedback.lexical_resource_note === 'string' ? rawFeedback.lexical_resource_note : undefined,
  };

  return {
    ai_speech_text: aiSpeech,
    stage,
    coaching_feedback: coachingFeedback,
    is_final_turn: isFinal,
  };
}

export type DialogueEvent =
  | { type: 'START_SESSION'; topic?: string }
  | { type: 'LLM_RESPONSE_READY'; text: string }
  | { type: 'TTS_COMPLETE' }
  | { type: 'TRANSITION_COMPLETE' }
  | { type: 'USER_SPEECH_STOP' }
  | { type: 'EVALUATION_COMPLETE'; isFinal?: boolean }
  | { type: 'BARGE_IN' }
  | { type: 'END_SESSION' }
  | { type: 'RESET' };

/**
 * Deterministic finite state machine orchestrating dialogue turns,
 * guaranteeing acoustic interlock (no microphone while AI speaks) and
 * transition echo-guard deadband (250ms).
 */
export class DialogueStateMachine {
  private state: DialogueState = 'IDLE';
  private transitionTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly echoGuardMs: number;
  private onStateChange?: (newState: DialogueState, oldState: DialogueState) => void;

  constructor(options?: { echoGuardMs?: number; onStateChange?: (s: DialogueState, prev: DialogueState) => void }) {
    this.echoGuardMs = options?.echoGuardMs ?? 250;
    this.onStateChange = options?.onStateChange;
  }

  public getState(): DialogueState {
    return this.state;
  }

  public isMuted(): boolean {
    // Microphone must be muted during AI speech and echo transition guard
    return this.state === 'AI_SPEAKING' || this.state === 'USER_TRANSITION' || this.state === 'AI_THINKING';
  }

  public canRecord(): boolean {
    return this.state === 'USER_SPEAKING';
  }

  public canSpeak(): boolean {
    return this.state === 'AI_SPEAKING';
  }

  public transition(event: DialogueEvent): DialogueState {
    const prev = this.state;
    let next: DialogueState = this.state;

    switch (event.type) {
      case 'START_SESSION':
        if (this.state === 'IDLE' || this.state === 'SESSION_SUMMARY') {
          next = 'AI_THINKING';
        }
        break;

      case 'LLM_RESPONSE_READY':
        if (this.state === 'AI_THINKING' || this.state === 'TURN_PROCESSING') {
          next = 'AI_SPEAKING';
        }
        break;

      case 'TTS_COMPLETE':
        if (this.state === 'AI_SPEAKING') {
          next = 'USER_TRANSITION';
          this.scheduleEchoGuard();
        }
        break;

      case 'TRANSITION_COMPLETE':
        if (this.state === 'USER_TRANSITION') {
          this.clearEchoTimer();
          next = 'USER_SPEAKING';
        }
        break;

      case 'USER_SPEECH_STOP':
        if (this.state === 'USER_SPEAKING') {
          next = 'TURN_PROCESSING';
        }
        break;

      case 'EVALUATION_COMPLETE':
        if (this.state === 'TURN_PROCESSING') {
          if (event.isFinal) {
            next = 'SESSION_SUMMARY';
          } else {
            next = 'AI_SPEAKING';
          }
        }
        break;

      case 'BARGE_IN':
        if (this.state === 'AI_SPEAKING') {
          this.clearEchoTimer();
          next = 'USER_SPEAKING';
        }
        break;

      case 'END_SESSION':
        this.clearEchoTimer();
        next = 'SESSION_SUMMARY';
        break;

      case 'RESET':
        this.clearEchoTimer();
        next = 'IDLE';
        break;
    }

    if (next !== prev) {
      this.state = next;
      this.onStateChange?.(next, prev);
    }

    return this.state;
  }

  private scheduleEchoGuard(): void {
    this.clearEchoTimer();
    this.transitionTimer = setTimeout(() => {
      if (this.state === 'USER_TRANSITION') {
        this.transition({ type: 'TRANSITION_COMPLETE' });
      }
    }, this.echoGuardMs);
  }

  private clearEchoTimer(): void {
    if (this.transitionTimer) {
      clearTimeout(this.transitionTimer);
      this.transitionTimer = null;
    }
  }

  public dispose(): void {
    this.clearEchoTimer();
  }
}
