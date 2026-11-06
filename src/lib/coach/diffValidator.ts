/**
 * Returns true if the only difference between original and corrected is punctuation or casing.
 */
import type { CoachFeedback } from './types';
export function isPunctuationOnlyDiff(original: string, corrected: string): boolean {
  const cleanOrig = original.replace(/[^a-zA-Z0-9\s]/g, '').toLowerCase().trim().split(/\s+/).join(' ');
  const cleanCorr = corrected.replace(/[^a-zA-Z0-9\s]/g, '').toLowerCase().trim().split(/\s+/).join(' ');
  return cleanOrig === cleanCorr;
}

/**
 * Extract and isolate valid JSON content from markdown code fences or conversational text.
 */
export function cleanJsonStr(raw: string): string {
  let stripped = raw.trim();
  if (stripped.startsWith('```')) {
    stripped = stripped.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    return stripped.slice(start, end + 1);
  }
  return stripped;
}

const CONTRACTIONS_MAP: Record<string, string> = {
  "i'm": 'i am',
  "you're": 'you are',
  "he's": 'he is',
  "she's": 'she is',
  "it's": 'it is',
  "we're": 'we are',
  "they're": 'they are',
  "can't": 'cannot',
  "won't": 'will not',
  "don't": 'do not',
  "doesn't": 'does not',
  "didn't": 'did not',
  "isn't": 'is not',
  "aren't": 'are not',
  "wasn't": 'was not',
  "weren't": 'were not',
  "haven't": 'have not',
  "hasn't": 'has not',
  "hadn't": 'had not',
  "shouldn't": 'should not',
  "wouldn't": 'would not',
  "couldn't": 'could not',
};

function expandContractions(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b([a-z]+'[a-z]+)\b/gi, (match) => CONTRACTIONS_MAP[match.toLowerCase()] || match);
}

/**
 * Detects if an alternative is either identical (modulo punctuation/casing/contractions)
 * or merely a trivial synonym swap on an already accurate sentence.
 */
export function isSynonymOrIdentical(original: string, alternative: string): boolean {
  if (!alternative || !alternative.trim()) return true;
  if (isPunctuationOnlyDiff(original, alternative)) return true;

  const normalizeWord = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '').trim();
  const origExpanded = expandContractions(original);
  const altExpanded = expandContractions(alternative);

  const origWords = origExpanded.split(/\s+/).map(normalizeWord).filter(Boolean);
  const altWords = altExpanded.split(/\s+/).map(normalizeWord).filter(Boolean);

  if (origWords.length === 0 || altWords.length === 0) return true;
  if (origWords.join(' ') === altWords.join(' ')) return true;

  // Single-word synonym swap on equal-length clauses (e.g., "some new equipment" -> "some new gear")
  if (origWords.length === altWords.length) {
    let diffCount = 0;
    for (let i = 0; i < origWords.length; i++) {
      if (origWords[i] !== altWords[i]) {
        diffCount++;
      }
    }
    if (diffCount <= 1) {
      return true;
    }
  }

  return false;
}

export type CoachFeedbackLike = Partial<CoachFeedback> & {
  has_error: boolean;
  original: string;
  corrected: string;
  error_span: string;
  corrected_span: string;
  category: string;
  reason: string;
  better_native_alternative?: string;
};

/**
 * Enforces server-side deterministic safeguards on coach feedback:
 * 1. Punctuation/casing false positives are marked has_error = false.
 * 2. Short fragments (<= 3 words) are marked has_error = false and better_native_alternative = ''
 *    unless there is a severe grammatical error ('Grammar' or 'Verb Tense').
 * 3. Accurate sentences (has_error = false) have error spans reset, corrected normalized,
 *    and synonym or identical alternatives cleared to ''.
 */
export function sanitizeCoachFeedback<T extends CoachFeedbackLike>(
  feedback: T,
  clause: string
): T {
  if (
    feedback.has_error &&
    isPunctuationOnlyDiff(feedback.original || clause, feedback.corrected || clause)
  ) {
    feedback.has_error = false;
  }

  const words = clause.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 3) {
    const isSevereGrammar =
      feedback.has_error &&
      (feedback.category === 'Grammar' || feedback.category === 'Verb Tense');
    if (!isSevereGrammar) {
      feedback.has_error = false;
      feedback.better_native_alternative = '';
    }
  }

  if (!feedback.has_error) {
    feedback.error_span = '';
    feedback.corrected_span = '';
    feedback.reason = '';
    feedback.corrected = feedback.original || clause;

    const alt = feedback.better_native_alternative;
    if (
      !alt ||
      isSynonymOrIdentical(clause, alt) ||
      isSynonymOrIdentical(feedback.original || clause, alt) ||
      isSynonymOrIdentical(feedback.corrected || clause, alt)
    ) {
      feedback.better_native_alternative = '';
    }
  }

  return feedback;
}


