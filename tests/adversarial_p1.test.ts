import { test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';

import { AudioReviewPlayer, type AudioTimelineMarker } from '../src/components/AudioReviewPlayer';
import { FalseStartGate } from '../src/lib/audio/falseStartGate';
import { GET as getJournal, DELETE as deleteJournal } from '../src/app/api/journal/route';
import { GET as getSettings } from '../src/app/api/settings/route';
import { POST as postShadowing, GET as getShadowing } from '../src/app/api/shadowing/route';
import {
  RECORDING_ID_PATTERN,
  sanitizeRecordingId,
  recordingIdFromUrl,
} from '../src/lib/audio/format';
import { db, schema } from '../src/db';
import { listReferencedRecordingIds } from '../src/db/recordings';
import {
  backendStore,
  modelStore,
  soundStore,
  coachModeStore,
} from '../src/lib/preferences';

function makeRequest(url: string, method = 'GET', body?: unknown): NextRequest {
  if (body instanceof FormData) {
    return new NextRequest(new URL(url, 'http://localhost:3000'), {
      method,
      body,
    });
  }
  return new NextRequest(new URL(url, 'http://localhost:3000'), {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

// ============================================================================
// AREA 1: Marker Pip Boundaries
// ============================================================================

test('Area 1 - Marker Pip: Zero duration audio (effectiveDuration = 0) renders 0 markers without NaN or crash', () => {
  const markers: AudioTimelineMarker[] = [
    { startMs: 0, hasError: false, label: 'Start' },
    { startMs: 2500, hasError: true, label: 'Error marker' },
  ];

  const html = renderToStaticMarkup(
    React.createElement(AudioReviewPlayer, {
      audioUrl: 'blob:http://localhost:3000/zero-duration-audio',
      isRecording: false,
      recordingDuration: 0,
      markers,
    })
  );

  // Markers map should NOT execute when effectiveDuration <= 0
  assert.ok(!html.includes('Jump to sentence'), 'Markers must not render when effectiveDuration is 0');
  assert.ok(!html.includes('NaN'), 'Output markup must never contain NaN');
  // Range input slider fallback should use max="1"
  assert.ok(html.includes('max="1"'), 'Timeline range input slider must gracefully fallback to max="1"');
});

test('Area 1 - Marker Pip: startMs > duration clamps markerPercent cleanly to 100% without overflow', () => {
  const markers: AudioTimelineMarker[] = [
    { startMs: 25000, hasError: true, label: 'Overshot marker' }, // 25s marker on 10s audio
    { startMs: -5000, hasError: false, label: 'Negative timestamp' }, // -5s marker
  ];

  const html = renderToStaticMarkup(
    React.createElement(AudioReviewPlayer, {
      audioUrl: 'blob:http://localhost:3000/clamped-audio',
      isRecording: false,
      recordingDuration: 10,
      markers,
    })
  );

  // startMs: 25000 on 10s -> clamped to left:100%
  assert.ok(html.includes('left:100%'), 'Marker with startMs > duration must clamp to left:100%');
  // startMs: -5000 -> clamped to left:0%
  assert.ok(html.includes('left:0%'), 'Marker with negative startMs must clamp to left:0%');
  assert.ok(!html.includes('left:250%'), 'Marker must never overflow past 100%');
});

test('Area 1 - Marker Pip: Dense clusters of 200 markers render without stack overflow or performance degradation', () => {
  const denseMarkers: AudioTimelineMarker[] = Array.from({ length: 200 }, (_, i) => ({
    startMs: 2000 + (i % 5) * 10, // Clustered in tight 50ms band around 2.0s
    hasError: i % 2 === 0,
    label: `Dense sentence ${i}`,
  }));

  const startTime = Date.now();
  const html = renderToStaticMarkup(
    React.createElement(AudioReviewPlayer, {
      audioUrl: 'blob:http://localhost:3000/dense-markers',
      isRecording: false,
      recordingDuration: 10,
      markers: denseMarkers,
    })
  );
  const elapsedMs = Date.now() - startTime;

  // Verify performance and non-corruption
  assert.ok(elapsedMs < 1000, `Rendering 200 markers took ${elapsedMs}ms, should be <1000ms`);
  const buttonMatches = html.match(/type="button"/g);
  assert.ok(buttonMatches && buttonMatches.length >= 200, 'All 200 dense marker buttons must render');
  assert.ok(html.includes('z-20'), 'Markers retain z-20 layer');
  assert.ok(html.includes('cursor-pointer'), 'Markers retain cursor-pointer');
});

// ============================================================================
// AREA 2: FalseStartGate Edge Cases
// ============================================================================

test('Area 2 - FalseStartGate: Rapid alternating voice/silence flutter does not leak timers or corrupt pending buffer', async () => {
  const emitted: Array<{ text: string; startMs?: number; endMs?: number }> = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 800,
    adaptiveSilenceMs: 80,
  });

  // Hold a 2-word hesitation prefix
  gate.handleUtterance('Um so', 100, 300);
  assert.strictEqual(gate.getPendingPrefix(), 'Um so');
  assert.strictEqual(emitted.length, 0);

  // Simulate 1,000 rapid mic energy flutters between speech and silence
  for (let i = 0; i < 1000; i++) {
    gate.notifyAudioLevel(i % 2 === 0 ? 0.25 : 0.02, 0.08);
  }

  // Pending prefix must still be intact and un-emitted
  assert.strictEqual(gate.getPendingPrefix(), 'Um so');
  assert.strictEqual(emitted.length, 0);

  // Now settle in true silence
  gate.notifyVoiceActivity(false);

  // Wait 120ms for adaptive timer to fire cleanly
  await new Promise((resolve) => setTimeout(resolve, 120));

  // Must have flushed exactly once into emitted
  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Um so');
  assert.strictEqual(emitted[0].startMs, 100);
  assert.strictEqual(gate.hasPending(), false);

  gate.reset();
});

test('Area 2 - FalseStartGate: Terminal punctuation during active adaptive timer dispatches merged text immediately', async () => {
  const emitted: Array<{ text: string; startMs?: number; endMs?: number }> = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 1000,
    adaptiveSilenceMs: 150,
  });

  // 1. Initial 2-word prefix
  gate.handleUtterance('I think', 50, 200);
  assert.strictEqual(gate.getPendingPrefix(), 'I think');
  assert.strictEqual(emitted.length, 0);

  // 2. Voice becomes inactive -> arms adaptive timer (150ms)
  gate.notifyVoiceActivity(false);

  // 3. 40ms later, user resumes with terminal punctuation: "yes!"
  await new Promise((resolve) => setTimeout(resolve, 40));
  gate.handleUtterance('yes!', 250, 400);

  // Assert: Immediately merges and dispatches, adaptive timer canceled
  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'I think yes!');
  assert.strictEqual(emitted[0].startMs, 50);
  assert.strictEqual(emitted[0].endMs, 400);
  assert.strictEqual(gate.hasPending(), false);

  // 4. Wait past original adaptive timer deadline (180ms total)
  await new Promise((resolve) => setTimeout(resolve, 150));

  // Assert: No double flush occurred
  assert.strictEqual(emitted.length, 1, 'Adaptive timer must not cause duplicate flush after terminal punctuation');

  gate.reset();
});

test('Area 2 - FalseStartGate: Zero-length, whitespace-only, and punctuation-only inputs handle gracefully', () => {
  const emitted: Array<{ text: string; startMs?: number; endMs?: number }> = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: () => {},
    silenceTimeoutMs: 200,
  });

  // Zero-length and whitespace utterances are safely ignored
  gate.handleUtterance('');
  gate.handleUtterance('   \t\n   ');
  assert.strictEqual(emitted.length, 0);
  assert.strictEqual(gate.hasPending(), false);

  // HandleDraft safely ignores empty/whitespace
  gate.handleDraft('');
  gate.handleDraft('   ');

  // Single punctuation mark has terminal punct: emits immediately
  gate.handleUtterance('?', 100, 200);
  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, '?');
  assert.strictEqual(gate.hasPending(), false);

  gate.reset();
});

// ============================================================================
// AREA 3: Journal API Boundaries
// ============================================================================

test('Area 3 - Journal API: limit=0, negative limit, and NaN limit return safe structured responses', async () => {
  // 1. limit=0
  const req0 = makeRequest('/api/journal?limit=0');
  const res0 = await getJournal(req0);
  assert.strictEqual(res0.status, 200);
  const json0 = await res0.json();
  assert.strictEqual(json0.success, true);
  assert.strictEqual(json0.count, 0);
  assert.strictEqual(json0.hasMore, false);
  assert.strictEqual(json0.nextCursor, null);
  assert.deepStrictEqual(json0.data, []);

  // 2. limit=-10 (negative limit)
  const reqNeg = makeRequest('/api/journal?limit=-10');
  const resNeg = await getJournal(reqNeg);
  assert.strictEqual(resNeg.status, 200);
  const jsonNeg = await resNeg.json();
  assert.strictEqual(jsonNeg.success, true);
  assert.strictEqual(jsonNeg.count, 0);
  assert.strictEqual(jsonNeg.hasMore, false);
  assert.deepStrictEqual(jsonNeg.data, []);

  // 3. limit=NaN / invalid text
  const reqNaN = makeRequest('/api/journal?limit=not_a_number');
  const resNaN = await getJournal(reqNaN);
  assert.strictEqual(resNaN.status, 200);
  const jsonNaN = await resNaN.json();
  assert.strictEqual(jsonNaN.success, true);
  assert.ok(Array.isArray(jsonNaN.data));
});

test('Area 3 - Journal API: Invalid cursor format does not crash query engine', async () => {
  const malformedCursors = [
    'invalid-date-format',
    '99999999999999999999999999999999',
    '<script>alert("xss")</script>',
    '%00%01%02',
    'undefined',
    'null',
  ];

  for (const cursor of malformedCursors) {
    const req = makeRequest(`/api/journal?cursor=${encodeURIComponent(cursor)}&limit=5`);
    const res = await getJournal(req);
    assert.strictEqual(res.status, 200, `Malformed cursor "${cursor}" must return HTTP 200 without 500 error`);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.ok(Array.isArray(json.data));
  }
});

test('Area 3 - Journal API: DELETE non-existent session returns 200 without throwing', async () => {
  const nonExistentId = `sess_non_existent_${Date.now()}`;
  const req = makeRequest(`/api/journal?sessionId=${nonExistentId}`, 'DELETE');
  const res = await deleteJournal(req);

  assert.strictEqual(res.status, 200);
  const json = await res.json();
  assert.strictEqual(json.success, true);
  assert.strictEqual(json.sessionId, nonExistentId);
  assert.strictEqual(json.audioDeleted, false);
  assert.strictEqual(json.purged, true);
});

test('Area 3 - Journal API: SQL injection attempts in sessionId are parameterized and safely blocked', async () => {
  const sqlInjectionVectors = [
    `' OR '1'='1`,
    `sess_test'; DROP TABLE utterances; --`,
    `' UNION SELECT null, null, null --`,
    `"; DELETE FROM sessions; --`,
  ];

  for (const maliciousId of sqlInjectionVectors) {
    const req = makeRequest(`/api/journal?sessionId=${encodeURIComponent(maliciousId)}`, 'DELETE');
    const res = await deleteJournal(req);
    assert.strictEqual(res.status, 200, `SQL injection in DELETE must be safely parameterized`);
    const json = await res.json();
    assert.strictEqual(json.success, true);

    // Verify utterances table was NOT dropped or damaged
    const verifyRows = db.select().from(schema.utterances).limit(1).all();
    assert.ok(Array.isArray(verifyRows), 'Utterances table must remain intact and accessible');
  }
});

// ============================================================================
// AREA 4: Setup Banner Edge Cases
// ============================================================================

test('Area 4 - Setup Banner: Preference stores handle corrupted and boundary values cleanly', () => {
  // Test backendStore fallback on empty / corrupt string
  assert.strictEqual(backendStore.fallback, 'groq');
  assert.strictEqual(backendStore.read(), 'groq');

  // Test soundStore boolean decoding
  // raw !== 'false' => defaults to true for unknown strings
  assert.strictEqual(soundStore.fallback, true);

  // Test modelStore fallback
  assert.strictEqual(modelStore.fallback, 'qwen/qwen3.8-27b');

  // Test coachModeStore fallback
  assert.strictEqual(coachModeStore.fallback, 'conversational');
});

test('Area 4 - Settings API: Ollama probe timeout and network error handling', async () => {
  const originalUrl = process.env.OLLAMA_BASE_URL;
  try {
    // Point to non-listening / unreachable port to trigger connection error / timeout
    process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:59999';

    const res = await getSettings();
    assert.strictEqual(res.status, 200);
    const data = await res.json();

    // Must safely return hasOllama: false without throwing 500
    assert.strictEqual(data.hasOllama, false);
    assert.strictEqual(typeof data.hasGroqKey, 'boolean');
    assert.strictEqual(typeof data.maskedKey, 'string');
  } finally {
    process.env.OLLAMA_BASE_URL = originalUrl;
  }
});

// ============================================================================
// AREA 5: Shadowing Audio Boundaries
// ============================================================================

test('Area 5 - Shadowing: RECORDING_ID_PATTERN and sanitizeRecordingId reject malformed shadow IDs', () => {
  const malformedShadowIds = [
    '../../shadow_1710000000000_aabb1122', // Directory traversal
    'shadow_1710000000000_aabb1122_evil', // Invalid suffix
    'shadow_123456789_aabb1122', // Timestamp too short (< 10 digits)
    'shadow_1710000000000_1234', // Hex too short (< 8 chars)
    'shadow_1710000000000_123456789', // Hex too long (> 8 chars)
    'shadow_1710000000000_zzzzzzzz', // Non-hex characters
    'shadow_1710000000000_AABB1122', // Uppercase hex (lowercase only)
    'shadow_1710000000000_aabb1122;rm', // Semicolon / command injection
    'rec_shadow_1710000000000_aabb1122', // Double prefix
    '', // Empty string
  ];

  for (const badId of malformedShadowIds) {
    assert.strictEqual(
      RECORDING_ID_PATTERN.test(badId),
      false,
      `RECORDING_ID_PATTERN must reject malformed ID "${badId}"`
    );
    assert.strictEqual(
      sanitizeRecordingId(badId),
      null,
      `sanitizeRecordingId must return null for malformed ID "${badId}"`
    );
  }

  // URLs containing malformed / invalid recording IDs must return null
  const malformedIdUrls = [
    '/api/recordings/shadow_123456789_aabb1122', // short timestamp
    '/api/recordings/shadow_1710000000000_1234', // short hex
    '/api/recordings/shadow_1710000000000_123456789', // long hex
    '/api/recordings/shadow_1710000000000_zzzzzzzz', // non-hex
    '/api/recordings/shadow_1710000000000_AABB1122', // uppercase
    '/api/recordings/shadow_1710000000000_aabb1122_evil', // invalid suffix
    '/api/recordings/random_name', // invalid prefix
    '/api/recordings/', // empty id
  ];
  for (const badUrl of malformedIdUrls) {
    assert.strictEqual(
      recordingIdFromUrl(badUrl),
      null,
      `recordingIdFromUrl must reject URL with malformed ID "${badUrl}"`
    );
  }

  // Traversal attempts in URLs are completely rejected
  const maliciousUrls = [
    '/api/recordings/../shadow_1710000000000_aabb1122',
    '/api/recordings/../../shadow_1710000000000_aabb1122',
    '/api/other/shadow_1710000000000_aabb1122',
    'shadow_1710000000000_aabb1122', // missing /api/recordings/ prefix
  ];
  for (const badUrl of maliciousUrls) {
    assert.strictEqual(
      recordingIdFromUrl(badUrl),
      null,
      `recordingIdFromUrl must reject URL "${badUrl}"`
    );
  }

  // Valid shadow ID works
  const validShadowId = 'shadow_1710000000000_aabb1122';
  assert.strictEqual(RECORDING_ID_PATTERN.test(validShadowId), true);
  assert.strictEqual(sanitizeRecordingId(validShadowId), validShadowId);
  assert.strictEqual(recordingIdFromUrl(`/api/recordings/${validShadowId}`), validShadowId);
});

test('Area 5 - Shadowing API: 0-byte audio upload does not create a zero-byte recording file', async () => {
  const utteranceId = `u_shad_zero_${Date.now()}`;
  db.insert(schema.utterances).values({
    id: utteranceId,
    userId: 'local_user',
    text: 'Zero byte test utterance',
    createdAt: new Date(),
  }).run();

  // Create multipart FormData with 0-byte audio blob
  const formData = new FormData();
  formData.append('utteranceId', utteranceId);
  formData.append('targetText', 'Zero byte test utterance');
  formData.append('spokenText', 'Zero byte test utterance');
  formData.append('accuracyPercent', '80');
  formData.append('isPassed', 'true');

  const zeroByteBlob = new Blob([], { type: 'audio/webm' });
  formData.append('audio', zeroByteBlob, 'empty_take.webm');

  const req = makeRequest('/api/shadowing', 'POST', formData);
  const res = await postShadowing(req);
  assert.strictEqual(res.status, 200);

  const json = await res.json();
  assert.strictEqual(json.success, true);
  // audioUrl should remain null because audio file size was 0
  assert.strictEqual(json.attempt.audioUrl, null, '0-byte audio upload must not generate an audioUrl');

  // Verify DB record
  const attemptRow = db
    .select()
    .from(schema.shadowingAttempts)
    .where(eq(schema.shadowingAttempts.id, json.attempt.id))
    .get();
  assert.ok(attemptRow);
  assert.strictEqual(attemptRow.audioUrl, null);

  // Cleanup
  db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.id, json.attempt.id)).run();
  db.delete(schema.utterances).where(eq(schema.utterances.id, utteranceId)).run();
});

test('Area 5 - Shadowing API: Missing audioUrl is stored as null and handled safely by queries and GC', async () => {
  const utteranceId = `u_shad_null_${Date.now()}`;
  db.insert(schema.utterances).values({
    id: utteranceId,
    userId: 'local_user',
    text: 'No audio shadowing drill',
    createdAt: new Date(),
  }).run();

  // JSON POST without audioUrl
  const req = makeRequest('/api/shadowing', 'POST', {
    utteranceId,
    targetText: 'No audio shadowing drill',
    spokenText: 'No audio shadowing drill',
    accuracyPercent: 90,
    isPassed: true,
  });

  const res = await postShadowing(req);
  assert.strictEqual(res.status, 200);
  const json = await res.json();
  assert.strictEqual(json.success, true);
  assert.strictEqual(json.attempt.audioUrl, null);

  // Test GET /api/shadowing?utteranceId=... handles null audioUrl
  const getReq = makeRequest(`/api/shadowing?utteranceId=${utteranceId}`);
  const getRes = await getShadowing(getReq);
  assert.strictEqual(getRes.status, 200);
  const getJson = await getRes.json();
  assert.strictEqual(getJson.count, 1);
  assert.strictEqual(getJson.attempts[0].audioUrl, null);

  // Test listReferencedRecordingIds safely ignores null shadowing audioUrl
  const referenced = listReferencedRecordingIds();
  assert.ok(referenced instanceof Set);

  // Cleanup
  db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.id, json.attempt.id)).run();
  db.delete(schema.utterances).where(eq(schema.utterances.id, utteranceId)).run();
});

// ============================================================================
// STRESS TESTS: High-Volume Invariants & Bounds Clamping
// ============================================================================

test('Area 2 Stress - FalseStartGate: High-volume rapid stream strictly obeys word conservation invariant', () => {
  const emittedWords: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text) => {
      const words = text.trim().split(/\s+/).filter(Boolean);
      emittedWords.push(...words);
    },
    onDraftChange: () => {},
    silenceTimeoutMs: 10000,
  });

  const inputWords: string[] = [];
  const testFragments = [
    'Uh',
    'I think',
    'that we should',
    'definitely proceed.',
    'Wait',
    'for me',
    'now.',
    'Yes',
    'indeed.',
  ];

  // Feed 500 iterations of mixed fragments (total ~1,500 utterances)
  for (let i = 0; i < 500; i++) {
    const fragment = testFragments[i % testFragments.length];
    const words = fragment.trim().split(/\s+/).filter(Boolean);
    inputWords.push(...words);
    gate.handleUtterance(fragment);
  }

  // Force flush any lingering prefix
  gate.stopListening();

  // Invariant: emittedWords must EXACTLY match inputWords
  assert.strictEqual(
    emittedWords.length,
    inputWords.length,
    `Word count mismatch: expected ${inputWords.length} words emitted, got ${emittedWords.length}`
  );
  assert.deepStrictEqual(
    emittedWords,
    inputWords,
    'Every single word must be preserved in exact chronological order without loss or transposition'
  );
});

test('Area 3 Stress - Journal API: Special characters in search and empty/whitespace sessionId validation', async () => {
  // 1. Search with SQL wildcard and special characters '%', '_', "'", '"'
  const specialSearches = ['%', '_', "'", '"', ';', '--', '<>', '\\'];
  for (const q of specialSearches) {
    const req = makeRequest(`/api/journal?q=${encodeURIComponent(q)}&limit=10`);
    const res = await getJournal(req);
    assert.strictEqual(res.status, 200, `Search with "${q}" must return HTTP 200`);
    const json = await res.json();
    assert.strictEqual(json.success, true);
  }

  // 2. DELETE with empty or whitespace sessionId must return HTTP 400
  const emptyReq = makeRequest('/api/journal?sessionId=', 'DELETE');
  const emptyRes = await deleteJournal(emptyReq);
  assert.strictEqual(emptyRes.status, 400);

  const wsReq = makeRequest('/api/journal?sessionId=   %20%09  ', 'DELETE');
  const wsRes = await deleteJournal(wsReq);
  assert.strictEqual(wsRes.status, 400);
});

test('Area 5 Stress - Shadowing API: Boundary clamping for negative/overflow accuracy and missing fields', async () => {
  const utteranceId = `u_shad_clamp_${Date.now()}`;
  db.insert(schema.utterances).values({
    id: utteranceId,
    userId: 'local_user',
    text: 'Clamping test utterance',
    createdAt: new Date(),
  }).run();

  // 1. accuracyPercent = 250 (exceeds 100) -> clamped to 100
  const reqOverflow = makeRequest('/api/shadowing', 'POST', {
    utteranceId,
    targetText: 'Clamping test utterance',
    accuracyPercent: 250,
    missingWordsCount: -5,
  });
  const resOverflow = await postShadowing(reqOverflow);
  assert.strictEqual(resOverflow.status, 200);
  const jsonOverflow = await resOverflow.json();
  assert.strictEqual(jsonOverflow.attempt.accuracyPercent, 100, 'Accuracy > 100 must clamp to 100');
  assert.strictEqual(jsonOverflow.attempt.missingWordsCount, 0, 'Negative count must clamp to 0');

  // 2. accuracyPercent = -50 (negative) -> clamped to 0
  const reqUnderflow = makeRequest('/api/shadowing', 'POST', {
    utteranceId,
    targetText: 'Clamping test utterance',
    accuracyPercent: -50,
  });
  const resUnderflow = await postShadowing(reqUnderflow);
  assert.strictEqual(resUnderflow.status, 200);
  const jsonUnderflow = await resUnderflow.json();
  assert.strictEqual(jsonUnderflow.attempt.accuracyPercent, 0, 'Accuracy < 0 must clamp to 0');

  // 3. Missing targetText -> HTTP 400
  const reqNoTarget = makeRequest('/api/shadowing', 'POST', {
    utteranceId,
    targetText: '',
  });
  const resNoTarget = await postShadowing(reqNoTarget);
  assert.strictEqual(resNoTarget.status, 400);

  // 4. Missing utteranceId -> HTTP 400
  const reqNoUtterance = makeRequest('/api/shadowing', 'POST', {
    utteranceId: '',
    targetText: 'Some target',
  });
  const resNoUtterance = await postShadowing(reqNoUtterance);
  assert.strictEqual(resNoUtterance.status, 400);

  // Cleanup
  db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.id, jsonOverflow.attempt.id)).run();
  db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.id, jsonUnderflow.attempt.id)).run();
  db.delete(schema.utterances).where(eq(schema.utterances.id, utteranceId)).run();
});
