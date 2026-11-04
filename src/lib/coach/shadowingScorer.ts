/**
 * Word-level shadowing evaluation.
 *
 * The evaluator aligns the words the learner was asked to say (the target
 * sentence) against the words the browser speech recognizer heard. It is a
 * zero-dependency Needleman-Wunsch implementation with a small phonetic-ish
 * near-match allowance for STT spelling variants.
 */

export type ShadowWordStatus = 'correct' | 'wrong' | 'missing' | 'pending';

export interface ShadowWordToken {
  /** Word exactly as it appears in the target sentence. */
  word: string;
  status: ShadowWordStatus;
  /** What the learner said instead, when this word was substituted. */
  spokenInstead?: string;
  /** True when the word was accepted despite a one-character STT variance. */
  nearMatch?: boolean;
}

export interface ShadowingResult {
  tokens: ShadowWordToken[];
  extraWords: string[];
  accuracyPercent: number;
  /** A shadow attempt passes at 85% or better. */
  isPassed: boolean;
  correctCount: number;
  wrongCount: number;
  missingCount: number;
  extraCount: number;
  targetWordCount: number;
  spokenWordCount: number;
  mode: 'final' | 'interim';
}

const CONTRACTIONS: Record<string, string> = {
  "i'm": 'i am',
  "i've": 'i have',
  "i'll": 'i will',
  "i'd": 'i would',
  "you're": 'you are',
  "you've": 'you have',
  "you'll": 'you will',
  "you'd": 'you would',
  "he's": 'he is',
  "he'll": 'he will',
  "he'd": 'he would',
  "she's": 'she is',
  "she'll": 'she will',
  "she'd": 'she would',
  "it's": 'it is',
  "it'll": 'it will',
  "it'd": 'it would',
  "we're": 'we are',
  "we've": 'we have',
  "we'll": 'we will',
  "we'd": 'we would',
  "they're": 'they are',
  "they've": 'they have',
  "they'll": 'they will',
  "they'd": 'they would',
  "that's": 'that is',
  "there's": 'there is',
  "what's": 'what is',
  "who's": 'who is',
  "where's": 'where is',
  "when's": 'when is',
  "why's": 'why is',
  "how's": 'how is',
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
  "won't": 'will not',
  "wouldn't": 'would not',
  "can't": 'cannot',
  "couldn't": 'could not',
  "shouldn't": 'should not',
  "mustn't": 'must not',
  "needn't": 'need not',
  "let's": 'let us',
  "gonna": 'going to',
  "wanna": 'want to',
  "gotta": 'got to',
  "kinda": 'kind of',
  "sorta": 'sort of',
  "lemme": 'let me',
  "gimme": 'give me',
};

function stripEdgePunctuation(value: string): string {
  return value.replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, '');
}

/**
 * Normalizes one display word into one or more comparison words. Contractions
 * expand so "I'm" can match either "I'm" or "I am" from the recognizer.
 */
export function normalizeWord(raw: string): string[] {
  let value = raw.toLowerCase().replace(/[‘’]/g, "'").trim();
  value = stripEdgePunctuation(value);
  if (!value) return [];

  const contraction = CONTRACTIONS[value];
  if (contraction) return contraction.split(/\s+/);

  // Unknown possessives/contractions: compare the lexical letters only.
  value = value.replace(/'/g, '').replace(/-/g, ' ');
  value = value.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return value ? value.split(' ') : [];
}

export function normalizeText(text: string): string[] {
  return splitDisplayWords(text).flatMap((word) => normalizeWord(word));
}

function splitDisplayWords(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const previous = new Array<number>(b.length + 1);
  const current = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) previous[j] = j;

  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost
      );
    }
    for (let j = 0; j <= b.length; j++) previous[j] = current[j];
  }

  return previous[b.length];
}

/** Accept a single-character spelling variance for reasonably long words. */
export function isNearMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5) return false;
  return levenshtein(a, b) <= 1;
}

interface DisplayToken {
  word: string;
  normalized: string[];
}

interface FlatTargetWord {
  normalized: string;
  tokenIndex: number;
}

interface FlatSpokenWord {
  normalized: string;
  display: string;
}

type AlignmentOp =
  | { type: 'match' | 'near' | 'sub'; target: number; spoken: number }
  | { type: 'target-gap'; target: number }
  | { type: 'spoken-gap'; spoken: number };

function alignWords(
  target: FlatTargetWord[],
  spoken: FlatSpokenWord[]
): AlignmentOp[] {
  const n = target.length;
  const m = spoken.length;
  const gap = -2;

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0)
  );

  for (let i = 1; i <= n; i++) dp[i][0] = i * gap;
  for (let j = 1; j <= m; j++) dp[0][j] = j * gap;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const a = target[i - 1].normalized;
      const b = spoken[j - 1].normalized;
      const diagScore =
        a === b ? 3 : isNearMatch(a, b) ? 2 : -1;

      dp[i][j] = Math.max(
        dp[i - 1][j - 1] + diagScore,
        dp[i - 1][j] + gap,
        dp[i][j - 1] + gap
      );
    }
  }

  const ops: AlignmentOp[] = [];
  let i = n;
  let j = m;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const a = target[i - 1].normalized;
      const b = spoken[j - 1].normalized;
      const diagScore = a === b ? 3 : isNearMatch(a, b) ? 2 : -1;

      if (dp[i][j] === dp[i - 1][j - 1] + diagScore) {
        ops.unshift({
          type: a === b ? 'match' : isNearMatch(a, b) ? 'near' : 'sub',
          target: i - 1,
          spoken: j - 1,
        });
        i -= 1;
        j -= 1;
        continue;
      }
    }

    if (i > 0 && dp[i][j] === dp[i - 1][j] + gap) {
      ops.unshift({ type: 'target-gap', target: i - 1 });
      i -= 1;
      continue;
    }

    // The remaining case must be an extra spoken word.
    ops.unshift({ type: 'spoken-gap', spoken: j - 1 });
    j -= 1;
  }

  return ops;
}

function buildDisplayTokens(targetText: string): DisplayToken[] {
  return splitDisplayWords(targetText)
    .map((word) => ({ word, normalized: normalizeWord(word) }))
    .filter((token) => token.normalized.length > 0);
}

function countWords(text: string): number {
  return normalizeText(text).length;
}

function buildResult(
  targetText: string,
  spokenText: string,
  mode: 'final' | 'interim'
): ShadowingResult {
  const displayTokens = buildDisplayTokens(targetText);
  const flatTarget: FlatTargetWord[] = displayTokens.flatMap((token, tokenIndex) =>
    token.normalized.map((normalized) => ({ normalized, tokenIndex }))
  );

  const spokenDisplay = splitDisplayWords(spokenText);
  const flatSpoken: FlatSpokenWord[] = spokenDisplay.flatMap((display) =>
    normalizeWord(display).map((normalized) => ({ normalized, display }))
  );

  const flatStatuses: Array<{
    status: ShadowWordStatus;
    spokenInstead?: string;
    nearMatch?: boolean;
  }> = flatTarget.map(() => ({ status: 'pending' }));

  const extraWords: string[] = [];
  let lastReachedTargetIndex = -1;

  if (flatTarget.length === 0) {
    return {
      tokens: [],
      extraWords: flatSpoken.map((word) => word.display),
      accuracyPercent: 0,
      isPassed: false,
      correctCount: 0,
      wrongCount: 0,
      missingCount: 0,
      extraCount: flatSpoken.length,
      targetWordCount: 0,
      spokenWordCount: flatSpoken.length,
      mode,
    };
  }

  if (flatSpoken.length > 0) {
    const ops = alignWords(flatTarget, flatSpoken);

    for (const op of ops) {
      if (op.type === 'match' || op.type === 'near') {
        flatStatuses[op.target] = {
          status: 'correct',
          nearMatch: op.type === 'near',
        };
        lastReachedTargetIndex = Math.max(lastReachedTargetIndex, op.target);
      } else if (op.type === 'sub') {
        flatStatuses[op.target] = {
          status: 'wrong',
          spokenInstead: flatSpoken[op.spoken].display,
        };
        lastReachedTargetIndex = Math.max(lastReachedTargetIndex, op.target);
      } else if (op.type === 'target-gap') {
        flatStatuses[op.target] = { status: 'missing' };
      } else {
        extraWords.push(flatSpoken[op.spoken].display);
      }
    }
  } else {
    for (const status of flatStatuses) status.status = 'missing';
  }

  // In interim mode words after the last heard word have not been attempted
  // yet, so keep them neutral instead of flashing red.
  if (mode === 'interim') {
    for (let index = lastReachedTargetIndex + 1; index < flatStatuses.length; index++) {
      if (flatStatuses[index].status === 'missing') {
        flatStatuses[index].status = 'pending';
      }
    }
  }

  const tokenStatuses: ShadowWordToken[] = displayTokens.map((token, tokenIndex) => {
    const statuses = flatTarget
      .map((word, index) => ({ word, status: flatStatuses[index], index }))
      .filter((entry) => entry.word.tokenIndex === tokenIndex);

    if (statuses.some((entry) => entry.status.status === 'wrong')) {
      const wrong = statuses.find((entry) => entry.status.status === 'wrong');
      return {
        word: token.word,
        status: 'wrong',
        spokenInstead: wrong?.status.spokenInstead,
      };
    }

    if (statuses.some((entry) => entry.status.status === 'missing')) {
      return { word: token.word, status: 'missing' };
    }

    if (statuses.some((entry) => entry.status.status === 'pending')) {
      return { word: token.word, status: 'pending' };
    }

    return {
      word: token.word,
      status: 'correct',
      nearMatch: statuses.some((entry) => entry.status.nearMatch),
    };
  });

  let correctCount = 0;
  let wrongCount = 0;
  let missingCount = 0;
  for (const status of flatStatuses) {
    if (status.status === 'correct') correctCount += 1;
    else if (status.status === 'wrong') wrongCount += 1;
    else if (status.status === 'missing') missingCount += 1;
  }

  // A final attempt is scored against every target word plus any extra words.
  // Interim attempts use the same denominator so the live score is comparable.
  const denominator = Math.max(1, flatTarget.length + extraWords.length);
  const accuracyPercent = Math.round((correctCount / denominator) * 100);

  return {
    tokens: tokenStatuses,
    extraWords,
    accuracyPercent: Math.min(100, Math.max(0, accuracyPercent)),
    isPassed: accuracyPercent >= 85,
    correctCount,
    wrongCount,
    missingCount,
    extraCount: extraWords.length,
    targetWordCount: flatTarget.length,
    spokenWordCount: flatSpoken.length,
    mode,
  };
}

/** Score a completed shadowing attempt. */
export function evaluateShadowing(
  targetText: string,
  spokenText: string
): ShadowingResult {
  return buildResult(targetText, spokenText, 'final');
}

/**
 * Align an in-progress transcript. Words already heard turn green/red while
 * words the learner has not reached yet stay pending.
 */
export function evaluateShadowingInterim(
  targetText: string,
  interimSpokenText: string
): ShadowingResult {
  return buildResult(targetText, interimSpokenText, 'interim');
}

/** Small helper used by tests and the UI summary. */
export function shadowingMatches(
  first: string,
  second: string
): boolean {
  const a = normalizeText(first);
  const b = normalizeText(second);
  if (a.length !== b.length) return false;
  return a.every((word, index) => word === b[index]);
}
