import { db, schema } from '@/db';
import { eq, and, gt, lte, asc, desc } from 'drizzle-orm';
import crypto from 'crypto';
import { calculateSM2, generateClozePrompt } from './srsAlgorithm';

export * from './srsAlgorithm';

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
