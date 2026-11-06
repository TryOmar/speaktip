import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import {
  calculateSM2,
  calculateNextDueDate,
  deriveSRSQuality,
  generateClozePrompt,
  startOfDay,
} from '../src/lib/coach/srs';
import { GET as getSRS, POST as postSRS } from '../src/app/api/srs/route';
import { SRSReviewModal } from '../src/components/SRSReviewModal';

function makeRequest(url: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(new URL(url, 'http://localhost:3000'), {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

// ============================================================================
// SRS SM-2 ALGORITHM MATHEMATICAL FORMULATION TESTS
// ============================================================================

test('SM-2: Initial card (n=0, EF=2.5, I=0) with Perfect recall (q=5) advances to n=1, I=1, EF=2.6', () => {
  const result = calculateSM2({
    repetitionNumber: 0,
    easinessFactor: 2.5,
    intervalDays: 0,
    quality: 5,
  });

  assert.strictEqual(result.repetitionNumber, 1);
  assert.strictEqual(result.intervalDays, 1);
  // deltaEF = 0.1 - (5-5)*(0.08 + (5-5)*0.02) = +0.10 => 2.5 + 0.1 = 2.6
  assert.strictEqual(result.easinessFactor, 2.6);
  assert.strictEqual(result.isLapse, false);
});

test('SM-2: Second successful review (n=1, EF=2.6, I=1, q=4) advances to n=2, I=6, EF=2.6', () => {
  const result = calculateSM2({
    repetitionNumber: 1,
    easinessFactor: 2.6,
    intervalDays: 1,
    quality: 4,
  });

  assert.strictEqual(result.repetitionNumber, 2);
  assert.strictEqual(result.intervalDays, 6);
  // deltaEF for q=4 is 0.1 - (1)*(0.08 + 0.02) = 0.1 - 0.1 = 0 => EF unchanged at 2.6
  assert.strictEqual(result.easinessFactor, 2.6);
});

test('SM-2: Third successful review (n=2, EF=2.6, I=6, q=4) multiplies interval: I = round(6 * 2.6) = 16', () => {
  const result = calculateSM2({
    repetitionNumber: 2,
    easinessFactor: 2.6,
    intervalDays: 6,
    quality: 4,
  });

  assert.strictEqual(result.repetitionNumber, 3);
  assert.strictEqual(result.intervalDays, 16);
  assert.strictEqual(result.easinessFactor, 2.6);
});

test('SM-2: Review failure (q < 3) resets repetition to n=0 and interval to I=1', () => {
  const result = calculateSM2({
    repetitionNumber: 5,
    easinessFactor: 2.5,
    intervalDays: 30,
    quality: 2,
  });

  assert.strictEqual(result.repetitionNumber, 0, 'Repetition must reset to 0 on failure');
  assert.strictEqual(result.intervalDays, 1, 'Interval must reset to 1 day on failure');
  assert.strictEqual(result.isLapse, true);
  // For q=2: deltaEF = 0.1 - (3)*(0.08 + 3*0.02) = 0.1 - 3*(0.14) = 0.1 - 0.42 = -0.32 => 2.5 - 0.32 = 2.18
  assert.strictEqual(result.easinessFactor, 2.18);
});

test('SM-2 Invariant: Repeated failures strictly clamp Easiness Factor at EF >= 1.3', () => {
  let ef = 1.4;
  for (let i = 0; i < 5; i++) {
    const result = calculateSM2({
      repetitionNumber: 0,
      easinessFactor: ef,
      intervalDays: 1,
      quality: 0, // severe blackout (-0.8 delta)
    });
    ef = result.easinessFactor;
  }

  assert.strictEqual(ef, 1.3, 'Easiness factor must never drop below 1.3 lower bound');
});

test('SM-2 Invariant: Overdue card (30 days late) calculates interval from scheduled I, not elapsed days', () => {
  const nowMs = Date.now();
  const scheduledInterval = 6;
  // User reviews after 30 days have elapsed, but scheduled interval was 6 days
  const result = calculateSM2({
    repetitionNumber: 2,
    easinessFactor: 2.5,
    intervalDays: scheduledInterval,
    quality: 4,
    nowMs,
  });

  // Scheduled interval should be round(6 * 2.5) = 15, NOT based on 30 days
  assert.strictEqual(result.intervalDays, 15);
  const expectedDueDate = startOfDay(nowMs) + 15 * 86_400_000;
  assert.strictEqual(result.dueDateMs, expectedDueDate);
});

// ============================================================================
// AUTOMATED SPEECH QUALITY MAPPING TESTS
// ============================================================================

test('SRS Quality Derivation: maps Needleman-Wunsch accuracy & latency to SM-2 quality', () => {
  // 95% accuracy, 1000ms latency, 0 hints -> 5
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 95, latencyMs: 1000, hintsUsed: 0 }), 5);

  // 85% accuracy, 2000ms latency, 0 hints -> 4
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 85, latencyMs: 2000, hintsUsed: 0 }), 4);

  // 75% accuracy, or audio hint used -> 3
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 75, hintsUsed: 0 }), 3);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 95, hintsUsed: 1 }), 3);

  // 60% accuracy -> 2
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 60 }), 2);

  // 35% accuracy -> 1
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 35 }), 1);

  // Silence timeout or <25% accuracy -> 0
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 15 }), 0);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 90, silenceTimeout: true }), 0);
});

test('SRS Cloze: generateClozePrompt generates cloze blanks correctly', () => {
  const cloze1 = generateClozePrompt('Yesterday I went to the store', 'went', 'went');
  assert.ok(cloze1.includes('[ went ]'));

  const cloze2 = generateClozePrompt('I agree with you completely', 'am agree', '');
  assert.strictEqual(cloze2, 'I agree with you completely');
});

// ============================================================================
// DATABASE & API ROUTE INTEGRATION TESTS
// ============================================================================

test('SRS API: POST create adds item, GET retrieves due cards, POST review schedules card', async () => {
  const testUserId = `srs_test_user_${Date.now()}`;

  // 1. Create SRS Card via API
  const createReq = makeRequest('/api/srs', 'POST', {
    action: 'create',
    userId: testUserId,
    promptText: 'I am agree with your proposal.',
    targetText: 'I agree with your proposal.',
    clozeText: 'I [agree] with your proposal.',
  });
  const createRes = await postSRS(createReq);
  assert.strictEqual(createRes.status, 200);
  const createJson = await createRes.json();
  assert.strictEqual(createJson.success, true);
  const srsItemId = createJson.id;
  assert.ok(srsItemId);

  // 2. Query due queue via GET
  const getReq = makeRequest(`/api/srs?userId=${testUserId}`, 'GET');
  const getRes = await getSRS(getReq);
  assert.strictEqual(getRes.status, 200);
  const getJson = await getRes.json();
  assert.strictEqual(getJson.success, true);
  // Repetition 0 items must only appear in newItems and not in dueReviews
  assert.strictEqual(getJson.newItems.length, 1);
  assert.strictEqual(getJson.newItems[0].id, srsItemId);
  assert.strictEqual(getJson.dueReviews.length, 0, 'New unreviewed items must not be counted in dueReviews');
  assert.strictEqual(getJson.totalDue, 1, 'Total due must count new card exactly once');

  // 3. Submit Review via POST
  const reviewReq = makeRequest('/api/srs', 'POST', {
    action: 'review',
    srsItemId,
    accuracyPercent: 95, // Derives quality 5
  });
  const reviewRes = await postSRS(reviewReq);
  assert.strictEqual(reviewRes.status, 200);
  const reviewJson = await reviewRes.json();
  assert.strictEqual(reviewJson.success, true);
  assert.strictEqual(reviewJson.newInterval, 1);
  assert.strictEqual(reviewJson.repetitionNumber, 1);
});

test('SM-2 Calendar Math: calculateNextDueDate uses calendar day addition to prevent DST boundary shifts', () => {
  const baseMs = new Date('2026-11-01T00:00:00Z').getTime();
  const next1 = calculateNextDueDate(1, baseMs);
  const next6 = calculateNextDueDate(6, baseMs);

  const d1 = new Date(next1.dueDateMs);
  const d6 = new Date(next6.dueDateMs);

  // Verifies that hour is maintained at local start of day (midnight) across intervals
  assert.strictEqual(d1.getHours(), 0);
  assert.strictEqual(d1.getMinutes(), 0);
  assert.strictEqual(d6.getHours(), 0);
  assert.strictEqual(d6.getMinutes(), 0);
  assert.strictEqual(typeof next1.dueDate, 'string');
});

// ============================================================================
// UI COMPONENT SSR VERIFICATION
// ============================================================================

test('SRS Modal Component: renders closed cleanly and opens with SuperMemo title', () => {
  const closedHtml = renderToStaticMarkup(
    React.createElement(SRSReviewModal, { isOpen: false, onClose: () => {} })
  );
  assert.strictEqual(closedHtml, '');

  const openHtml = renderToStaticMarkup(
    React.createElement(SRSReviewModal, { isOpen: true, onClose: () => {} })
  );
  assert.ok(openHtml.includes('Spaced Repetition Drills'));
  assert.ok(openHtml.includes('SuperMemo SM-2'));
});
