import { db, schema } from '@/db';
import { eq, and, gt, lte, asc, desc } from 'drizzle-orm';
import crypto from 'crypto';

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

export interface SRSQueueOptions {
  userId?: string;
  nowMs?: number;
  newCardsLimit?: number;
  reviewCardsLimit?: number;
}

/**
 * Retrieves the due SRS review queue for a user.
 */
export function getDueSRSItems(options: SRSQueueOptions = {}) {
  const {
    userId = 'local_user',
    nowMs = Date.now(),
    newCardsLimit = 20,
    reviewCardsLimit = 100,
  } = options;

  const endOfDayMs = new Date(nowMs).setHours(23, 59, 59, 999);
  const endOfDayDate = new Date(endOfDayMs);

  // 1. Due reviews: items with repetitionNumber > 0 and dueDate <= endOfDay
  const dueReviews = db
    .select()
    .from(schema.srsItems)
    .where(
      and(
        eq(schema.srsItems.userId, userId),
        gt(schema.srsItems.repetitionNumber, 0),
        lte(schema.srsItems.dueDate, endOfDayDate)
      )
    )
    .orderBy(desc(schema.srsItems.lapsesCount), asc(schema.srsItems.dueDate))
    .limit(reviewCardsLimit)
    .all();

  // 2. New unreviewed items: repetitionNumber = 0
  const newItems = db
    .select()
    .from(schema.srsItems)
    .where(
      and(
        eq(schema.srsItems.userId, userId),
        eq(schema.srsItems.repetitionNumber, 0)
      )
    )
    .orderBy(asc(schema.srsItems.createdAt))
    .limit(newCardsLimit)
    .all();

  return {
    dueReviews,
    newItems,
    totalDue: dueReviews.length + newItems.length,
  };
}

export interface RecordReviewSubmission {
  srsItemId: string;
  quality: number;
  accuracyPercent?: number;
  nowMs?: number;
}

/**
 * Records a review attempt, runs SM-2 calculation, updates the SRS item and appends a review log.
 */
export function recordSRSReview(submission: RecordReviewSubmission) {
  const { srsItemId, quality, accuracyPercent, nowMs = Date.now() } = submission;

  const item = db
    .select()
    .from(schema.srsItems)
    .where(eq(schema.srsItems.id, srsItemId))
    .get();

  if (!item) {
    throw new Error(`SRS item not found: ${srsItemId}`);
  }

  const prevEF = item.easinessFactor ?? 2.5;
  const prevInterval = item.intervalDays ?? 0;
  const prevReps = item.repetitionNumber ?? 0;

  const sm2 = calculateSM2({
    repetitionNumber: prevReps,
    easinessFactor: prevEF,
    intervalDays: prevInterval,
    quality,
    nowMs,
  });

  const reviewId = crypto.randomUUID();
  const reviewedAtDate = new Date(nowMs);
  const newDueDate = new Date(sm2.dueDateMs);

  const updatedLapses = (item.lapsesCount ?? 0) + (sm2.isLapse ? 1 : 0);
  const updatedTotal = (item.totalReviews ?? 0) + 1;

  db.transaction((tx) => {
    // 1. Update item state
    tx.update(schema.srsItems)
      .set({
        repetitionNumber: sm2.repetitionNumber,
        easinessFactor: sm2.easinessFactor,
        intervalDays: sm2.intervalDays,
        dueDate: newDueDate,
        lastReviewedAt: reviewedAtDate,
        lapsesCount: updatedLapses,
        totalReviews: updatedTotal,
      })
      .where(eq(schema.srsItems.id, srsItemId))
      .run();

    // 2. Insert review log
    tx.insert(schema.srsReviews)
      .values({
        id: reviewId,
        srsItemId,
        quality: sm2.quality,
        accuracyPercent: accuracyPercent ?? null,
        previousInterval: prevInterval,
        newInterval: sm2.intervalDays,
        previousEf: prevEF,
        newEf: sm2.easinessFactor,
        reviewedAt: reviewedAtDate,
      })
      .run();
  });

  return {
    id: srsItemId,
    previousInterval: prevInterval,
    newInterval: sm2.intervalDays,
    previousEf: prevEF,
    newEf: sm2.easinessFactor,
    repetitionNumber: sm2.repetitionNumber,
    dueDate: newDueDate,
    isLapse: sm2.isLapse,
  };
}

export interface CreateSRSItemInput {
  userId?: string;
  utteranceId?: string;
  feedbackId?: string;
  promptText: string;
  targetText: string;
  clozeText?: string;
}

export function ensureUser(userId: string): void {
  if (!userId) return;
  db.insert(schema.users)
    .values({
      id: userId,
      name: userId === 'local_user' ? 'Local User' : userId,
      createdAt: new Date(),
    })
    .onConflictDoNothing()
    .run();
}

/**
 * Creates a new SRS item card.
 */
export function createSRSItem(input: CreateSRSItemInput) {
  const {
    userId = 'local_user',
    utteranceId,
    feedbackId,
    promptText,
    targetText,
    clozeText,
  } = input;

  ensureUser(userId);

  const id = crypto.randomUUID();
  const now = new Date();

  db.insert(schema.srsItems)
    .values({
      id,
      userId,
      utteranceId: utteranceId || null,
      feedbackId: feedbackId || null,
      promptText,
      targetText,
      clozeText: clozeText || generateClozePrompt(targetText, '', ''),
      repetitionNumber: 0,
      easinessFactor: 2.5,
      intervalDays: 0,
      dueDate: now, // immediately due for initial learning
      lapsesCount: 0,
      totalReviews: 0,
      createdAt: now,
    })
    .run();

  return id;
}
