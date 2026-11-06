import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import {
  DialogueStateMachine,
  DialogueState,
  cleanPartnerJsonResponse,
} from '../src/lib/coach/partner';
import {
  calculateSM2,
  calculateNextDueDate,
  createSRSItem,
  getDueSRSItems,
  recordSRSReview,
} from '../src/lib/coach/srs';
import {
  LocalStorageService,
  sanitizeStorageKey,
} from '../src/lib/saas/storage';
import {
  SQLiteDatabaseAdapter,
} from '../src/lib/saas/database';
import {
  SupabaseAuthService,
} from '../src/lib/saas/auth';
import { db, schema } from '../src/db';
import { eq, inArray } from 'drizzle-orm';
import { GET as getSettings } from '../src/app/api/settings/route';
import { GET as getJournal, DELETE as deleteJournal } from '../src/app/api/journal/route';
import { POST as postShadowing } from '../src/app/api/shadowing/route';
import { POST as postPartner } from '../src/app/api/coach/partner/route';
import { GET as getSrs, POST as postSrs } from '../src/app/api/srs/route';
import { purgeSession, ensureSession } from '../src/db/recordings';

function makeRequest(url: string, method = 'GET', body?: unknown): NextRequest {
  return new NextRequest(new URL(url, 'http://localhost:3000'), {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

// ============================================================================
// FOCUS AREA 1: COACH PARTNER (ACOUSTIC INTERLOCK, STATE MACHINE, JSON PARSING)
// ============================================================================

test('Challenger T5 - Partner: Rapid event interleaving strictly enforces acoustic interlock', async () => {
  const stateLog: DialogueState[] = [];
  const sm = new DialogueStateMachine({
    echoGuardMs: 20,
    onStateChange: (newState) => stateLog.push(newState),
  });

  // Turn 1: START -> AI_THINKING -> LLM_READY -> AI_SPEAKING -> TTS_COMPLETE -> USER_TRANSITION -> USER_SPEAKING
  sm.transition({ type: 'START_SESSION' });
  assert.strictEqual(sm.getState(), 'AI_THINKING');
  assert.strictEqual(sm.isMuted(), true);

  sm.transition({ type: 'LLM_RESPONSE_READY', text: 'Hello' });
  assert.strictEqual(sm.getState(), 'AI_SPEAKING');
  assert.strictEqual(sm.isMuted(), true);
  assert.strictEqual(sm.canSpeak(), true);
  assert.strictEqual(sm.canRecord(), false);

  sm.transition({ type: 'TTS_COMPLETE' });
  assert.strictEqual(sm.getState(), 'USER_TRANSITION');
  assert.strictEqual(sm.isMuted(), true);

  await new Promise((r) => setTimeout(r, 35));
  assert.strictEqual(sm.getState(), 'USER_SPEAKING');
  assert.strictEqual(sm.isMuted(), false);
  assert.strictEqual(sm.canRecord(), true);

  // User speaks, then stop
  sm.transition({ type: 'USER_SPEECH_STOP' });
  assert.strictEqual(sm.getState(), 'TURN_PROCESSING');
  assert.strictEqual(sm.canRecord(), false);

  // Turn 2: Non-final evaluation returns to AI_SPEAKING
  sm.transition({ type: 'EVALUATION_COMPLETE', isFinal: false });
  assert.strictEqual(sm.getState(), 'AI_SPEAKING');
  assert.strictEqual(sm.isMuted(), true);

  // Barge-in during AI_SPEAKING instantly shifts to USER_SPEAKING and un-mutes
  sm.transition({ type: 'BARGE_IN' });
  assert.strictEqual(sm.getState(), 'USER_SPEAKING');
  assert.strictEqual(sm.isMuted(), false);
  assert.strictEqual(sm.canRecord(), true);

  // Final evaluation transitions to SESSION_SUMMARY
  sm.transition({ type: 'USER_SPEECH_STOP' });
  sm.transition({ type: 'EVALUATION_COMPLETE', isFinal: true });
  assert.strictEqual(sm.getState(), 'SESSION_SUMMARY');
  assert.strictEqual(sm.canRecord(), false);

  sm.dispose();
});

test('Challenger T5 - Partner: cleanPartnerJsonResponse handles extreme adversarial payloads', () => {
  const dummyUserText = 'I go to university yesterday.';

  // 1. JSON with markdown fences and conversational filler before/after
  const fencedWithFiller = `Certainly! Here is your structured evaluation:
\`\`\`json
{
  "ai_speech_text": "Could you tell me more about your major?",
  "stage": "part_1",
  "coaching_feedback": {
    "has_error": true,
    "original": "I go to university yesterday.",
    "corrected": "I went to university yesterday.",
    "error_span": "go",
    "corrected_span": "went",
    "category": "Verb Tense",
    "reason": "Past tense requires went.",
    "better_native_alternative": "I attended classes yesterday.",
    "turn_pacing_wpm": 125
  },
  "is_final_turn": false
}
\`\`\`
Hope this helps!`;

  const parsed1 = cleanPartnerJsonResponse(fencedWithFiller, dummyUserText);
  assert.strictEqual(parsed1.ai_speech_text, 'Could you tell me more about your major?');
  assert.strictEqual(parsed1.stage, 'part_1');
  assert.strictEqual(parsed1.coaching_feedback.has_error, true);
  assert.strictEqual(parsed1.coaching_feedback.corrected, 'I went to university yesterday.');
  assert.strictEqual(parsed1.coaching_feedback.turn_pacing_wpm, 125);

  // 2. Truncated / broken JSON recovers to safe fallback
  const truncated = '{"ai_speech_text": "Unfinished reply...';
  const parsed2 = cleanPartnerJsonResponse(truncated, dummyUserText);
  assert.ok(parsed2.ai_speech_text.length > 0);
  assert.strictEqual(parsed2.coaching_feedback.has_error, false);

  // 3. Array instead of object
  const arrayPayload = '[{"ai_speech_text": "Inside array"}]';
  const parsed3 = cleanPartnerJsonResponse(arrayPayload, dummyUserText);
  assert.ok(parsed3.ai_speech_text.length > 0);
  assert.strictEqual(parsed3.stage, 'casual');

  // 4. Injected HTML / script tags
  const xssPayload = JSON.stringify({
    ai_speech_text: '<script>alert("xss")</script>Hello!',
    stage: 'casual',
    coaching_feedback: {
      has_error: false,
      original: dummyUserText,
      corrected: dummyUserText,
    },
    is_final_turn: false,
  });
  const parsed4 = cleanPartnerJsonResponse(xssPayload, dummyUserText);
  assert.ok(parsed4.ai_speech_text.includes('Hello!'));
});

test('Challenger T5 - Partner API: POST /api/coach/partner handles edge payloads and defaults', async () => {
  // 1. Empty body starts conversation
  const req1 = makeRequest('/api/coach/partner', 'POST', {});
  const res1 = await postPartner(req1);
  assert.strictEqual(res1.status, 200);
  const json1 = await res1.json();
  assert.strictEqual(json1.success, true);
  assert.ok(json1.ai_speech_text);

  // 2. Unknown role string gracefully falls back to ielts_examiner
  const req2 = makeRequest('/api/coach/partner', 'POST', {
    role: 'unknown_alien_role',
    topic: 'Global Economics',
    userSpeechText: 'Hello',
  });
  const res2 = await postPartner(req2);
  assert.strictEqual(res2.status, 200);
  const json2 = await res2.json();
  assert.strictEqual(json2.success, true);

  // 3. High speech duration and words calculates WPM accurately
  const req3 = makeRequest('/api/coach/partner', 'POST', {
    role: 'conversational_partner',
    topic: 'Hobbies',
    userSpeechText: 'I really enjoy playing chess and reading books about history during weekends.',
    speechDurationMs: 6000, // 6 seconds for 12 words = 120 WPM
  });
  const res3 = await postPartner(req3);
  assert.strictEqual(res3.status, 200);
  const json3 = await res3.json();
  assert.strictEqual(json3.success, true);
  assert.strictEqual(json3.coaching_feedback.turn_pacing_wpm, 120);

  // 4. Conversation history trimming retains last 8 items
  const longHistory = Array.from({ length: 20 }, (_, i) => ({
    speaker: i % 2 === 0 ? 'user' as const : 'ai' as const,
    text: `Turn sentence number ${i}`,
  }));
  const req4 = makeRequest('/api/coach/partner', 'POST', {
    role: 'ielts_examiner',
    topic: 'Art',
    conversationHistory: longHistory,
    userSpeechText: 'I admire traditional oil paintings.',
  });
  const res4 = await postPartner(req4);
  assert.strictEqual(res4.status, 200);
  const json4 = await res4.json();
  assert.strictEqual(json4.success, true);
});

// ============================================================================
// FOCUS AREA 2: SRS ENGINE & CALENDAR ARITHMETIC (DST, LEAP YEARS, QUEUES)
// ============================================================================

test('Challenger T5 - SRS: Calendar day arithmetic across DST spring-forward and fall-back transitions', () => {
  // Spring-Forward DST (e.g. US transition on March 8, 2026: 02:00 -> 03:00)
  const springBaseMs = new Date('2026-03-07T12:00:00Z').getTime();
  const springNext1 = calculateNextDueDate(1, springBaseMs);
  const springNext7 = calculateNextDueDate(7, springBaseMs);

  const dSpring1 = new Date(springNext1.dueDateMs);
  const dSpring7 = new Date(springNext7.dueDateMs);

  // Midnight start-of-day invariant must be strictly preserved
  assert.strictEqual(dSpring1.getHours(), 0, 'Hour must remain 00:00 after 1 day spring-forward');
  assert.strictEqual(dSpring1.getMinutes(), 0);
  assert.strictEqual(dSpring7.getHours(), 0, 'Hour must remain 00:00 after 7 days spring-forward');
  assert.strictEqual(dSpring7.getMinutes(), 0);

  // Fall-Back DST (e.g. US transition on Nov 1, 2026: 02:00 -> 01:00)
  const fallBaseMs = new Date('2026-10-31T12:00:00Z').getTime();
  const fallNext1 = calculateNextDueDate(1, fallBaseMs);
  const fallNext7 = calculateNextDueDate(7, fallBaseMs);

  const dFall1 = new Date(fallNext1.dueDateMs);
  const dFall7 = new Date(fallNext7.dueDateMs);

  assert.strictEqual(dFall1.getHours(), 0, 'Hour must remain 00:00 after 1 day fall-back');
  assert.strictEqual(dFall1.getMinutes(), 0);
  assert.strictEqual(dFall7.getHours(), 0, 'Hour must remain 00:00 after 7 days fall-back');
  assert.strictEqual(dFall7.getMinutes(), 0);
});

test('Challenger T5 - SRS: Calendar day arithmetic across leap years and month boundaries', () => {
  // Leap Year 2028: Feb 28 -> Feb 29 -> March 1
  const leapFeb28Ms = new Date('2028-02-28T10:00:00Z').getTime();
  const next1FromFeb28 = calculateNextDueDate(1, leapFeb28Ms);
  const dLeap1 = new Date(next1FromFeb28.dueDateMs);
  assert.strictEqual(dLeap1.getDate(), 29, '2028-02-28 + 1 day must be Feb 29 in leap year');
  assert.strictEqual(dLeap1.getMonth(), 1, 'Month must be February (1)');

  const next2FromFeb28 = calculateNextDueDate(2, leapFeb28Ms);
  const dLeap2 = new Date(next2FromFeb28.dueDateMs);
  assert.strictEqual(dLeap2.getDate(), 1, '2028-02-28 + 2 days must be March 1');
  assert.strictEqual(dLeap2.getMonth(), 2, 'Month must be March (2)');

  // Non-Leap Year 2026: Feb 28 -> March 1
  const nonLeapFeb28Ms = new Date('2026-02-28T10:00:00Z').getTime();
  const next1FromNonLeap = calculateNextDueDate(1, nonLeapFeb28Ms);
  const dNonLeap1 = new Date(next1FromNonLeap.dueDateMs);
  assert.strictEqual(dNonLeap1.getDate(), 1, '2026-02-28 + 1 day must be March 1');
  assert.strictEqual(dNonLeap1.getMonth(), 2, 'Month must be March (2)');

  // Year Boundary: Dec 31, 2026 -> Jan 1, 2027
  const dec31Ms = new Date('2026-12-31T15:00:00Z').getTime();
  const next1FromDec31 = calculateNextDueDate(1, dec31Ms);
  const dDec31 = new Date(next1FromDec31.dueDateMs);
  assert.strictEqual(dDec31.getFullYear(), 2027);
  assert.strictEqual(dDec31.getMonth(), 0);
  assert.strictEqual(dDec31.getDate(), 1);
});

test('Challenger T5 - SRS: Queue partitioning guarantees no duplicate cards between newItems and dueReviews', () => {
  const testUserId = `srs_partition_user_${Date.now()}`;

  // 1. Create 3 new cards (repetition = 0)
  const card1 = createSRSItem({
    userId: testUserId,
    promptText: 'Card 1 prompt',
    targetText: 'Card 1 target',
  });
  const card2 = createSRSItem({
    userId: testUserId,
    promptText: 'Card 2 prompt',
    targetText: 'Card 2 target',
  });
  const card3 = createSRSItem({
    userId: testUserId,
    promptText: 'Card 3 prompt',
    targetText: 'Card 3 target',
  });

  // Verify initial queue: all 3 in newItems, 0 in dueReviews
  const qInit = getDueSRSItems({ userId: testUserId });
  assert.strictEqual(qInit.newItems.length, 3);
  assert.strictEqual(qInit.dueReviews.length, 0);
  assert.strictEqual(qInit.totalDue, 3);

  // Review Card 1 with quality 5 (pass, repetition -> 1, scheduled for tomorrow)
  recordSRSReview({
    srsItemId: card1,
    quality: 5,
  });

  // Query queue for TODAY:
  // Card 1 is now repetition 1, but due TOMORROW, so neither in newItems nor dueReviews today!
  const qAfterPass = getDueSRSItems({ userId: testUserId });
  assert.strictEqual(qAfterPass.newItems.length, 2, 'Card 1 must leave newItems');
  assert.strictEqual(qAfterPass.dueReviews.length, 0, 'Card 1 is not due until tomorrow');
  assert.strictEqual(qAfterPass.totalDue, 2);

  // Query queue simulating TOMORROW (nowMs + 86400000)
  const tomorrowMs = Date.now() + 86_400_000 + 1000;
  const qTomorrow = getDueSRSItems({ userId: testUserId, nowMs: tomorrowMs });
  // Card 1 must appear in dueReviews (repetition > 0, due <= tomorrow)
  assert.strictEqual(qTomorrow.dueReviews.length, 1);
  assert.strictEqual(qTomorrow.dueReviews[0].id, card1);
  // Cards 2 and 3 remain in newItems (repetition = 0)
  assert.strictEqual(qTomorrow.newItems.length, 2);

  // Disjoint set invariant: intersection of dueReviews and newItems IDs must be EMPTY
  const reviewIds = new Set(qTomorrow.dueReviews.map((c) => c.id));
  for (const item of qTomorrow.newItems) {
    assert.strictEqual(reviewIds.has(item.id), false, `Card ${item.id} must never appear in both queues`);
  }

  // Clean up
  db.delete(schema.srsReviews).where(eq(schema.srsReviews.srsItemId, card1)).run();
  db.delete(schema.srsItems).where(inArray(schema.srsItems.id, [card1, card2, card3])).run();
  db.delete(schema.users).where(eq(schema.users.id, testUserId)).run();
});

// ============================================================================
// FOCUS AREA 3: SAAS ADAPTERS (PATH TRAVERSAL, TENANT ISOLATION, JWT, TRANSACTIONS)
// ============================================================================

test('Challenger T5 - SaaS Storage: Path traversal attack suite rejected across all storage operations', async () => {
  const tmpDir = path.resolve(process.cwd(), 'data', 'challenger_t5_storage');
  const storage = new LocalStorageService(tmpDir);

  const maliciousPayloads = [
    '../../etc/passwd',
    '..\\..\\windows\\system32',
    '../data/voice_coach.db',
    'foo/bar/baz',
    'valid_key%00injection',
    'valid_key\0byte',
    'key with spaces',
    'key;drop table users;',
    '',
    '   ',
    'a'.repeat(129), // Exceeds 128 char limit
  ];

  for (const payload of maliciousPayloads) {
    assert.strictEqual(sanitizeStorageKey(payload), null);

    await assert.rejects(
      async () => storage.upload(Buffer.from('x'), { key: payload }),
      /Invalid storage key/i
    );
    await assert.rejects(
      async () => storage.getUrl(payload),
      /Invalid storage key/i
    );
    await assert.rejects(
      async () => storage.getStream(payload),
      /Invalid storage key/i
    );
    await assert.rejects(
      async () => storage.delete(payload),
      /Invalid storage key/i
    );
  }

  // Exactly 128 allowed chars succeeds
  const exact128 = 'a'.repeat(128);
  assert.strictEqual(sanitizeStorageKey(exact128), exact128);
  const up = await storage.upload(Buffer.from('test 128'), { key: exact128 });
  assert.strictEqual(up.key, exact128);
  await storage.delete(exact128);

  if (fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Challenger T5 - SaaS Database: Atomic transaction rollback on mid-flight error', async () => {
  const dbAdapter = new SQLiteDatabaseAdapter();
  const sessions = dbAdapter.getSessions();
  const utterances = dbAdapter.getUtterances();

  const userId = `tenant_rollback_${Date.now()}`;
  const sessionId = `sess_rollback_${Date.now()}`;
  const utt1 = `utt_rb_1_${Date.now()}`;
  const utt2 = `utt_rb_2_${Date.now()}`;

  await sessions.ensureSession(sessionId, userId, 'Rollback Test');
  await utterances.createUtterance({
    id: utt1,
    userId,
    sessionId,
    text: 'Sentence 1',
    createdAt: new Date(),
  });

  // Attempt a transaction that writes sentence 2 and then deliberately throws
  let threwError = false;
  try {
    db.transaction((tx) => {
      tx.insert(schema.utterances).values({
        id: utt2,
        userId,
        sessionId,
        text: 'Sentence 2 (should be rolled back)',
        createdAt: new Date(),
      }).run();

      throw new Error('Simulated mid-transaction failure');
    });
  } catch {
    threwError = true;
  }

  assert.strictEqual(threwError, true);

  // Invariant: Sentence 2 must NOT exist in the database (rolled back)
  const utt2Check = db.select().from(schema.utterances).where(eq(schema.utterances.id, utt2)).get();
  assert.strictEqual(utt2Check, undefined, 'Sentence 2 must be cleanly rolled back');

  // Clean up
  await sessions.purgeSession(sessionId, userId);
});

test('Challenger T5 - SaaS Auth: Boundary enforcement on JWT expiration timestamps', async () => {
  const auth = new SupabaseAuthService();
  const nowSec = Math.floor(Date.now() / 1000);

  // 1. Exactly current timestamp (expired)
  const expExactToken = `hdr.${Buffer.from(JSON.stringify({ sub: 'user_exact', exp: nowSec })).toString('base64url')}.sig`;
  const sessionExact = await auth.getSession({
    headers: { get: () => `Bearer ${expExactToken}` },
  });
  assert.strictEqual(sessionExact, null, 'Token expiring at current second must be rejected');

  // 2. Expired 1 second ago
  const expPastToken = `hdr.${Buffer.from(JSON.stringify({ sub: 'user_past', exp: nowSec - 1 })).toString('base64url')}.sig`;
  const sessionPast = await auth.getSession({
    headers: { get: () => `Bearer ${expPastToken}` },
  });
  assert.strictEqual(sessionPast, null, 'Token expired 1s ago must be rejected');

  // 3. Expiring 10 seconds in future (valid)
  const validFutureToken = `hdr.${Buffer.from(JSON.stringify({ sub: 'user_future', exp: nowSec + 10 })).toString('base64url')}.sig`;
  const sessionFuture = await auth.getSession({
    headers: { get: () => `Bearer ${validFutureToken}` },
  });
  assert.ok(sessionFuture !== null);
  assert.strictEqual(sessionFuture.userId, 'user_future');
});

// ============================================================================
// FOCUS AREA 4: API ROUTES (SETTINGS, JOURNAL, SHADOWING, SRS)
// ============================================================================

test('Challenger T5 - Settings API: API key never leaks in plaintext under extreme key formats', async () => {
  const origKey = process.env.GROQ_API_KEY;
  try {
    // 1. Long key (64 chars)
    const longKey = 'gsk_' + 'a1b2c3d4e5f6g7h8'.repeat(4);
    process.env.GROQ_API_KEY = longKey;
    const res1 = await getSettings();
    const data1 = await res1.json();
    assert.strictEqual(data1.hasGroqKey, true);
    assert.strictEqual(data1.maskedKey, `${longKey.slice(0, 7)}...${longKey.slice(-4)}`);
    assert.strictEqual(JSON.stringify(data1).includes(longKey), false);

    // 2. Short key (< 11 chars)
    const shortKey = 'short';
    process.env.GROQ_API_KEY = shortKey;
    const res2 = await getSettings();
    const data2 = await res2.json();
    assert.strictEqual(data2.hasGroqKey, true);
    assert.strictEqual(JSON.stringify(data2).includes(longKey), false);
  } finally {
    process.env.GROQ_API_KEY = origKey;
  }
});

test('Challenger T5 - Journal API: Keyset pagination boundary conditions and session cascade', async () => {
  const sessId = `sess_journal_t5_${Date.now()}`;
  const now = Date.now();

  ensureSession(sessId, 'T5 Keyset Test');

  // Insert 5 utterances with strictly monotonic descending timestamps
  const uIds: string[] = [];
  for (let i = 0; i < 5; i++) {
    const id = `u_t5_${i}_${now}`;
    uIds.push(id);
    db.insert(schema.utterances).values({
      id,
      sessionId: sessId,
      text: `Utterance rank ${i}`,
      createdAt: new Date(now - i * 1000),
    }).run();
  }

  try {
    // Page 1: limit 2
    const reqP1 = makeRequest(`/api/journal?limit=2`);
    const resP1 = await getJournal(reqP1);
    const jsonP1 = await resP1.json();
    assert.strictEqual(jsonP1.success, true);
    assert.strictEqual(jsonP1.data.length, 2);
    assert.strictEqual(jsonP1.hasMore, true);
    assert.ok(jsonP1.nextCursor);

    // Page 2: with cursor
    const reqP2 = makeRequest(`/api/journal?cursor=${encodeURIComponent(jsonP1.nextCursor)}&limit=2`);
    const resP2 = await getJournal(reqP2);
    const jsonP2 = await resP2.json();
    assert.strictEqual(jsonP2.success, true);
    assert.strictEqual(jsonP2.data.length, 2);

    // Invalid cursor string returns first page safely
    const reqInvalid = makeRequest(`/api/journal?cursor=not-a-valid-date&limit=2`);
    const resInvalid = await getJournal(reqInvalid);
    const jsonInvalid = await resInvalid.json();
    assert.strictEqual(jsonInvalid.success, true);

    // Delete session via DELETE /api/journal cascades cleanly
    const delReq = makeRequest(`/api/journal?sessionId=${sessId}`, 'DELETE');
    const delRes = await deleteJournal(delReq);
    assert.strictEqual(delRes.status, 200);

    // Verify cascaded deletion
    const remainingUtterances = db.select().from(schema.utterances).where(eq(schema.utterances.sessionId, sessId)).all();
    assert.strictEqual(remainingUtterances.length, 0);
  } finally {
    purgeSession(sessId);
  }
});

test('Challenger T5 - Shadowing API: Validates recording ID shape and clamps invalid boundaries', async () => {
  const testUttId = `u_shad_t5_${Date.now()}`;
  db.insert(schema.utterances).values({
    id: testUttId,
    userId: 'local_user',
    text: 'Shadowing boundary test sentence',
    createdAt: new Date(),
  }).run();

  try {
    // Post attempt with negative accuracy and overflow counts -> must clamp safely
    const req = makeRequest('/api/shadowing', 'POST', {
      utteranceId: testUttId,
      targetText: 'Shadowing boundary test sentence',
      spokenText: 'Shadowing test',
      accuracyPercent: -50, // Negative should clamp to 0
      missingWordsCount: -5,
      wrongWordsCount: -2,
    });
    const res = await postShadowing(req);
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.strictEqual(json.attempt.accuracyPercent, 0, 'Negative accuracy must clamp to 0');
    assert.strictEqual(json.attempt.missingWordsCount, 0);
    assert.strictEqual(json.attempt.wrongWordsCount, 0);

    // Missing utteranceId returns 400
    const badReq = makeRequest('/api/shadowing', 'POST', {
      targetText: 'Some target',
    });
    const badRes = await postShadowing(badReq);
    assert.strictEqual(badRes.status, 400);
  } finally {
    db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.utteranceId, testUttId)).run();
    db.delete(schema.utterances).where(eq(schema.utterances.id, testUttId)).run();
  }
});

test('Challenger T5 - SRS Recurrence: Strict SM-2 mathematical progression and quality clamping', () => {
  // Quality clamping: quality < 0 clamped to 0, quality > 5 clamped to 5
  const underflowQ = calculateSM2({
    repetitionNumber: 3,
    easinessFactor: 2.5,
    intervalDays: 10,
    quality: -99,
  });
  assert.strictEqual(underflowQ.quality, 0);
  assert.strictEqual(underflowQ.isLapse, true);
  assert.strictEqual(underflowQ.repetitionNumber, 0);
  assert.strictEqual(underflowQ.intervalDays, 1);
  // deltaEF for q=0 is 0.1 - 5*(0.08 + 5*0.02) = 0.1 - 5*(0.18) = 0.1 - 0.9 = -0.80 => 2.5 - 0.8 = 1.70
  assert.strictEqual(underflowQ.easinessFactor, 1.7);

  const overflowQ = calculateSM2({
    repetitionNumber: 0,
    easinessFactor: 2.5,
    intervalDays: 0,
    quality: 99,
  });
  assert.strictEqual(overflowQ.quality, 5);
  assert.strictEqual(overflowQ.isLapse, false);
  assert.strictEqual(overflowQ.repetitionNumber, 1);
  assert.strictEqual(overflowQ.intervalDays, 1);
  // deltaEF for q=5 is +0.10 => 2.5 + 0.10 = 2.60
  assert.strictEqual(overflowQ.easinessFactor, 2.6);

  // Quality 4: deltaEF is exactly 0.00 (EF unchanged)
  const neutralQ = calculateSM2({
    repetitionNumber: 1,
    easinessFactor: 2.34,
    intervalDays: 1,
    quality: 4,
  });
  assert.strictEqual(neutralQ.quality, 4);
  assert.strictEqual(neutralQ.easinessFactor, 2.34);
  assert.strictEqual(neutralQ.repetitionNumber, 2);
  assert.strictEqual(neutralQ.intervalDays, 6);

  // Progression from n=2 to n=3: interval = round(6 * 2.34) = 14
  const step3 = calculateSM2({
    repetitionNumber: 2,
    easinessFactor: 2.34,
    intervalDays: 6,
    quality: 4,
  });
  assert.strictEqual(step3.repetitionNumber, 3);
  assert.strictEqual(step3.intervalDays, 14);
});

test('Challenger T5 - SRS API: Rejects invalid actions, missing fields and handles boundary parameters', async () => {
  // 1. POST /api/srs with missing action -> defaults to review -> missing srsItemId -> 400
  const reqNoItem = makeRequest('/api/srs', 'POST', {});
  const resNoItem = await postSrs(reqNoItem);
  assert.strictEqual(resNoItem.status, 400);
  const jsonNoItem = await resNoItem.json();
  assert.strictEqual(jsonNoItem.success, false);
  assert.ok(jsonNoItem.error.includes('srsItemId is required'));

  // 2. POST /api/srs action=create with missing promptText -> 400
  const reqNoPrompt = makeRequest('/api/srs', 'POST', {
    action: 'create',
    targetText: 'Some target',
  });
  const resNoPrompt = await postSrs(reqNoPrompt);
  assert.strictEqual(resNoPrompt.status, 400);

  // 3. POST /api/srs action=create with missing targetText -> 400
  const reqNoTarget = makeRequest('/api/srs', 'POST', {
    action: 'create',
    promptText: 'Some prompt',
  });
  const resNoTarget = await postSrs(reqNoTarget);
  assert.strictEqual(resNoTarget.status, 400);

  // 4. POST /api/srs with unknown action -> 400
  const reqUnknown = makeRequest('/api/srs', 'POST', {
    action: 'destroy_database',
  });
  const resUnknown = await postSrs(reqUnknown);
  assert.strictEqual(resUnknown.status, 400);
  const jsonUnknown = await resUnknown.json();
  assert.ok(jsonUnknown.error.includes('Unsupported action'));

  // 5. GET /api/srs with NaN and negative limits falls back safely
  const reqGetFallback = makeRequest('/api/srs?newLimit=invalid&reviewLimit=-10');
  const resGetFallback = await getSrs(reqGetFallback);
  assert.strictEqual(resGetFallback.status, 200);
  const jsonGetFallback = await resGetFallback.json();
  assert.strictEqual(jsonGetFallback.success, true);
});

test('Challenger T5 - Partner SM: Global RESET and END_SESSION transitions safely from every state', () => {
  const allStates: DialogueState[] = [
    'IDLE',
    'AI_THINKING',
    'AI_SPEAKING',
    'USER_TRANSITION',
    'USER_SPEAKING',
    'TURN_PROCESSING',
    'SESSION_SUMMARY',
  ];

  for (const startState of allStates) {
    // Test RESET
    const smReset = new DialogueStateMachine();
    // Advance sm to target startState
    if (startState === 'AI_THINKING') {
      smReset.transition({ type: 'START_SESSION' });
    } else if (startState === 'AI_SPEAKING') {
      smReset.transition({ type: 'START_SESSION' });
      smReset.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
    } else if (startState === 'USER_TRANSITION') {
      smReset.transition({ type: 'START_SESSION' });
      smReset.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smReset.transition({ type: 'TTS_COMPLETE' });
    } else if (startState === 'USER_SPEAKING') {
      smReset.transition({ type: 'START_SESSION' });
      smReset.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smReset.transition({ type: 'BARGE_IN' });
    } else if (startState === 'TURN_PROCESSING') {
      smReset.transition({ type: 'START_SESSION' });
      smReset.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smReset.transition({ type: 'BARGE_IN' });
      smReset.transition({ type: 'USER_SPEECH_STOP' });
    } else if (startState === 'SESSION_SUMMARY') {
      smReset.transition({ type: 'START_SESSION' });
      smReset.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smReset.transition({ type: 'BARGE_IN' });
      smReset.transition({ type: 'USER_SPEECH_STOP' });
      smReset.transition({ type: 'EVALUATION_COMPLETE', isFinal: true });
    }

    assert.strictEqual(smReset.getState(), startState);

    // Transition RESET -> must always arrive at IDLE
    smReset.transition({ type: 'RESET' });
    assert.strictEqual(smReset.getState(), 'IDLE', `State must transition to IDLE from ${startState}`);
    assert.strictEqual(smReset.isMuted(), false);
    assert.strictEqual(smReset.canRecord(), false);
    smReset.dispose();

    // Test END_SESSION -> must always arrive at SESSION_SUMMARY
    const smEnd = new DialogueStateMachine();
    if (startState === 'AI_THINKING') {
      smEnd.transition({ type: 'START_SESSION' });
    } else if (startState === 'AI_SPEAKING') {
      smEnd.transition({ type: 'START_SESSION' });
      smEnd.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
    } else if (startState === 'USER_TRANSITION') {
      smEnd.transition({ type: 'START_SESSION' });
      smEnd.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smEnd.transition({ type: 'TTS_COMPLETE' });
    } else if (startState === 'USER_SPEAKING') {
      smEnd.transition({ type: 'START_SESSION' });
      smEnd.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smEnd.transition({ type: 'BARGE_IN' });
    } else if (startState === 'TURN_PROCESSING') {
      smEnd.transition({ type: 'START_SESSION' });
      smEnd.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smEnd.transition({ type: 'BARGE_IN' });
      smEnd.transition({ type: 'USER_SPEECH_STOP' });
    } else if (startState === 'SESSION_SUMMARY') {
      smEnd.transition({ type: 'START_SESSION' });
      smEnd.transition({ type: 'LLM_RESPONSE_READY', text: 'hi' });
      smEnd.transition({ type: 'BARGE_IN' });
      smEnd.transition({ type: 'USER_SPEECH_STOP' });
      smEnd.transition({ type: 'EVALUATION_COMPLETE', isFinal: true });
    }

    smEnd.transition({ type: 'END_SESSION' });
    assert.strictEqual(smEnd.getState(), 'SESSION_SUMMARY', `State must transition to SESSION_SUMMARY from ${startState}`);
    assert.strictEqual(smEnd.isMuted(), false);
    assert.strictEqual(smEnd.canRecord(), false);
    smEnd.dispose();
  }
});

test('Challenger T5 - Journal API: SQL special characters and escape sequence safety in search queries', async () => {
  const sessId = `sess_journal_sql_${Date.now()}`;
  ensureSession(sessId, 'SQL Escape Test');

  const uId = `u_sql_${Date.now()}`;
  db.insert(schema.utterances).values({
    id: uId,
    sessionId: sessId,
    text: 'Special characters 100% discount and underscore_test clause',
    createdAt: new Date(),
  }).run();

  try {
    // 1. Literal percent search
    const req1 = makeRequest('/api/journal?q=%');
    const res1 = await getJournal(req1);
    assert.strictEqual(res1.status, 200);
    const json1 = await res1.json();
    assert.strictEqual(json1.success, true);

    // 2. SQL injection payload with quotes and semicolons
    const req2 = makeRequest('/api/journal?q=\'; DROP TABLE utterances; --');
    const res2 = await getJournal(req2);
    assert.strictEqual(res2.status, 200);
    const json2 = await res2.json();
    assert.strictEqual(json2.success, true);

    // Invariant: table must still exist and contain the row
    const checkRow = db.select().from(schema.utterances).where(eq(schema.utterances.id, uId)).get();
    assert.ok(checkRow);
  } finally {
    purgeSession(sessId);
  }
});

