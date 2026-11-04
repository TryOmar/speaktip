export interface CoachFeedback {
  has_error: boolean;
  original: string;
  corrected: string;
  error_span: string;
  corrected_span: string;
  category:
    | 'Grammar'
    | 'Verb Tense'
    | 'Preposition'
    | 'Word Choice'
    | 'Phrasing'
    | string;
  reason: string;
  better_native_alternative: string;
  utterance_id?: string;
  latency_ms?: number;
  backend_used?: string;
}

export type SentenceBlockStatus = 'evaluating' | 'ready' | 'error';

export interface SentenceBlock {
  /** Stable client-side id for optimistic rendering. */
  id: string;
  utteranceId?: string;
  original: string;
  feedback: CoachFeedback | null;
  status: SentenceBlockStatus;
  errorMessage?: string;
  audioStartMs: number;
  audioEndMs: number;
  /** Final uploaded recording URL (or the session URL while it is live). */
  audioUrl?: string | null;
  /** In-memory object URL that can be played before the upload completes. */
  liveAudioUrl?: string | null;
  timestamp: string;
  isStarred?: boolean;
}
