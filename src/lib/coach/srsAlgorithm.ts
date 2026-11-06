export interface SM2State {
  repetitionNumber: number; // n
  easinessFactor: number;   // EF (>= 1.3)
  intervalDays: number;     // I (days)
}

export interface SM2CalculationResult extends SM2State {
  dueDate: string;          // ISO string
  dueDateMs: number;
  quality: number;
  isLapse: boolean;
}

export interface CalculateSM2Options {
  repetitionNumber?: number;
  easinessFactor?: number;
  intervalDays?: number;
  quality?: number;
  nowMs?: number;
}

/**
 * Returns midnight timestamp (00:00:00.000) for a given epoch ms.
 */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Calculates next due date using calendar day arithmetic (setDate)
 * to prevent 23:00 / 01:00 boundary shifts on DST transition days.
 */
export function calculateNextDueDate(
  intervalDays: number,
  nowMs: number = Date.now()
): { dueDateMs: number; dueDate: string } {
  const d = new Date(startOfDay(nowMs));
  d.setDate(d.getDate() + intervalDays);
  return {
    dueDateMs: d.getTime(),
    dueDate: d.toISOString(),
  };
}

/**
 * Exact SuperMemo SM-2 algorithm:
 * EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
 * If q < 3: n' = 0, I' = 1
 * If q >= 3: n' = n + 1, I' = 1 (n=1), 6 (n=2), round(I * EF') (n>2)
 *
 * Supports both signatures:
 * 1. calculateSM2(item, quality, nowMs)
 * 2. calculateSM2({ repetitionNumber, easinessFactor, intervalDays, quality, nowMs })
 */
export function calculateSM2(
  item: SM2State | Record<string, unknown>,
  quality: number,
  nowMs?: number
): SM2CalculationResult;
export function calculateSM2(
  options: CalculateSM2Options
): SM2CalculationResult;
export function calculateSM2(
  itemOrOptions: CalculateSM2Options | SM2State | Record<string, unknown>,
  rawQuality?: number,
  nowMsOverride?: number
): SM2CalculationResult {
  let repetitionNumber = 0;
  let easinessFactor = 2.5;
  let intervalDays = 0;
  let quality = 0;
  let nowMs = Date.now();

  if (typeof rawQuality === 'number') {
    // Called as calculateSM2(item, quality, nowMs)
    const rec = (itemOrOptions ?? {}) as Record<string, unknown>;
    repetitionNumber = typeof rec.repetitionNumber === 'number' ? rec.repetitionNumber : 0;
    easinessFactor = typeof rec.easinessFactor === 'number' ? rec.easinessFactor : 2.5;
    intervalDays = typeof rec.intervalDays === 'number' ? rec.intervalDays : 0;
    quality = rawQuality;
    if (typeof nowMsOverride === 'number') nowMs = nowMsOverride;
  } else {
    // Called as calculateSM2({ repetitionNumber, easinessFactor, intervalDays, quality, nowMs })
    const opts = (itemOrOptions ?? {}) as CalculateSM2Options;
    repetitionNumber = typeof opts.repetitionNumber === 'number' ? opts.repetitionNumber : 0;
    easinessFactor = typeof opts.easinessFactor === 'number' ? opts.easinessFactor : 2.5;
    intervalDays = typeof opts.intervalDays === 'number' ? opts.intervalDays : 0;
    quality = typeof opts.quality === 'number' ? opts.quality : 0;
    if (typeof opts.nowMs === 'number') nowMs = opts.nowMs;
  }

  // Clamp quality between 0 and 5
  const q = Math.max(0, Math.min(5, Math.round(quality)));

  // Calculate new Easiness Factor
  const deltaEF = 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02);
  const rawEF = easinessFactor + deltaEF;
  // SM-2 lower bound constraint: EF >= 1.3
  const newEF = Math.max(1.3, Number(rawEF.toFixed(2)));

  let newRepetition = 0;
  let newInterval = 1;
  const isLapse = q < 3;

  if (isLapse) {
    // Memory lapse / recall failure
    newRepetition = 0;
    newInterval = 1;
  } else {
    // Successful recall
    newRepetition = repetitionNumber + 1;
    if (newRepetition === 1) {
      newInterval = 1;
    } else if (newRepetition === 2) {
      newInterval = 6;
    } else {
      newInterval = Math.max(1, Math.round(intervalDays * newEF));
    }
  }

  const { dueDateMs, dueDate } = calculateNextDueDate(newInterval, nowMs);

  return {
    repetitionNumber: newRepetition,
    easinessFactor: newEF,
    intervalDays: newInterval,
    dueDate,
    dueDateMs,
    quality: q,
    isLapse,
  };
}

export interface QualityDerivationOptions {
  accuracyPercent: number;
  latencyMs?: number;
  hintsUsed?: number;
  silenceTimeout?: boolean;
}

/**
 * Automatically maps Needleman-Wunsch accuracy % and acoustic latency to SM-2 quality (0 - 5).
 */
export function deriveSRSQuality(options: QualityDerivationOptions): number {
  const { accuracyPercent, latencyMs = 0, hintsUsed = 0, silenceTimeout = false } = options;

  if (silenceTimeout || accuracyPercent < 25) {
    return 0; // Blackout
  }
  if (accuracyPercent < 50) {
    return 1; // Again (Fail)
  }
  if (accuracyPercent < 70) {
    return 2; // Hard (Fail)
  }
  if (hintsUsed >= 1 || accuracyPercent < 80) {
    return 3; // Pass (Acceptable cognitive effort)
  }
  if (accuracyPercent < 90 || latencyMs > 2500) {
    return 4; // Good (Minor hesitation)
  }
  // Flawless recall: accuracy >= 90%, latency <= 2500ms, 0 hints
  return 5; // Perfect
}

/**
 * Generates a cloze sentence prompt highlighting target correction span.
 */
export function generateClozePrompt(
  targetText: string,
  errorSpan = '',
  correctedSpan = ''
): string {
  if (correctedSpan && targetText.toLowerCase().includes(correctedSpan.toLowerCase())) {
    const regex = new RegExp(correctedSpan.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i');
    return targetText.replace(regex, `[ ${correctedSpan} ]`);
  }
  if (errorSpan && targetText.toLowerCase().includes(errorSpan.toLowerCase())) {
    const regex = new RegExp(errorSpan.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i');
    return targetText.replace(regex, `[ ... ]`);
  }
  return targetText;
}
