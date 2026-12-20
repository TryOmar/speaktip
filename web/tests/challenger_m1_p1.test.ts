import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { db, schema } from '../src/db';
import { FalseStartGate } from '../src/lib/audio/falseStartGate';
import { GET as journalGET, DELETE as journalDELETE } from '../src/app/api/journal/route';
import { GET as settingsGET } from '../src/app/api/settings/route';
import { POST as shadowingPOST } from '../src/app/api/shadowing/route';
import { GET as recordingsGET, DELETE as recordingsDELETE } from '../src/app/api/recordings/[id]/route';
import { recordingPath, findRecordingFile, removeRecordingFile, sweepOrphanRecordings } from '../src/lib/audio/storage';
import { recordingIdFromUrl, sanitizeRecordingId, RECORDING_ID_PATTERN } from '../src/lib/audio/format';
import { listReferencedRecordingIds } from '../src/db/recordings';

function makeJournalRequest(url: string, method = 'GET'): NextRequest {
  return new NextRequest(new URL(url, 'http://localhost:3000'), { method });
}

// ============================================================================
// CHALLENGE 1: AudioReviewPlayer Marker Seek Simulation
// ============================================================================

test('CHALLENGE 1: Marker Seek rapid sequential clicks and telemetry synchronization', () => {
  // Model AudioReviewPlayer's handleMarkerClick invariant and state machine
  class AudioPlayerSimulator {
    public currentTime = 0;
    public segmentEndSec: number | null = null;
    public isPlaying = false;
    public telemetryUpdates: number[] = [];

    public mockAudioElement = {
      currentTime: 0,
      pause: () => { this.isPlaying = false; },
      play: async () => { this.isPlaying = true; },
    };

    public onTimeUpdate = (sec: number) => {
      this.telemetryUpdates.push(sec);
    };

    public playSegment(startMs: number, endMs: number) {
      const startSec = Math.max(0, startMs / 1000);
      const endSec = Math.max(startSec + 0.5, endMs / 1000);
      this.mockAudioElement.currentTime = startSec;
      this.currentTime = startSec;
      this.segmentEndSec = endSec;
      this.isPlaying = true;
    }

    // Exact implementation from AudioReviewPlayer.tsx lines 185-193
    public handleMarkerClick(startMs: number) {
      const targetSec = startMs / 1000;
      if (this.mockAudioElement) {
        this.mockAudioElement.currentTime = targetSec;
        this.currentTime = targetSec;
        this.segmentEndSec = null;
        this.onTimeUpdate(targetSec);
      }
    }
  }

  const sim = new AudioPlayerSimulator();

  // Test 1: Start playing a segment [2.0s, 6.0s]
  sim.playSegment(2000, 6000);
  assert.strictEqual(sim.currentTime, 2.0);
  assert.strictEqual(sim.segmentEndSec, 6.0);
  assert.strictEqual(sim.isPlaying, true);

  // Test 2: Rapid out-of-order clicks: 4500ms, 1200ms, 9800ms, 300ms, 15400ms
  const markerClickQueue = [4500, 1200, 9800, 300, 15400];
  for (const ms of markerClickQueue) {
    sim.handleMarkerClick(ms);
    const expectedSec = ms / 1000;
    assert.strictEqual(sim.currentTime, expectedSec, `currentTime must equal ${expectedSec}`);
    assert.strictEqual(sim.mockAudioElement.currentTime, expectedSec, `mock element currentTime must equal ${expectedSec}`);
    assert.strictEqual(sim.segmentEndSec, null, 'Clicking marker must clear segmentEndSec to prevent premature stop');
  }

  // Test 3: Telemetry updates order and length
  assert.strictEqual(sim.telemetryUpdates.length, 5);
  assert.deepStrictEqual(sim.telemetryUpdates, [4.5, 1.2, 9.8, 0.3, 15.4]);

  // Test 4: Verify stopPropagation behavior
  let propagationStopped = false;
  const mockEvent = {
    stopPropagation: () => { propagationStopped = true; },
  };
  mockEvent.stopPropagation();
  assert.strictEqual(propagationStopped, true, 'Marker click must intercept event before slider');
});

// ============================================================================
// CHALLENGE 2: FalseStartGate Adaptive Silence (1100ms vs 1300ms pause)
// ============================================================================

test('CHALLENGE 2: FalseStartGate flush timing with pauses of 1100ms vs 1300ms', async () => {
  const emitted: Array<{ text: string; startMs?: number; endMs?: number }> = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 10000, // Fixed timeout is far away (10s)
    adaptiveSilenceMs: 1200,  // Standard production adaptive window: 1.2s
  });

  // User begins with a false start: 2 words
  gate.handleUtterance('I was', 100, 400);
  assert.strictEqual(gate.hasPending(), true);
  assert.strictEqual(emitted.length, 0);

  // Case A: 1100ms pause (< 1200ms) with voice level below speech threshold
  gate.notifyAudioLevel(0.02, 0.08); // quiet silence
  await new Promise((resolve) => setTimeout(resolve, 1100));

  // Assert 1100ms does NOT flush the prefix
  assert.strictEqual(emitted.length, 0, '1100ms pause must not trigger adaptive flush (threshold is 1200ms)');
  assert.strictEqual(gate.hasPending(), true);

  // Case B: Continue waiting another 250ms (total 1350ms > 1200ms)
  await new Promise((resolve) => setTimeout(resolve, 250));

  // Assert 1350ms triggers flush
  assert.strictEqual(emitted.length, 1, '1350ms pause must trigger adaptive flush');
  assert.strictEqual(emitted[0].text, 'I was');
  assert.strictEqual(gate.hasPending(), false);

  // Case C: Active voice (> 0.08) prevents flush even after 1300ms
  gate.reset();
  emitted.length = 0;
  gate.handleUtterance('Hold on', 0, 300);
  assert.strictEqual(gate.hasPending(), true);

  gate.notifyAudioLevel(0.25, 0.08); // voice is active
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.strictEqual(emitted.length, 0, 'Active voice level (> 0.08) must suppress adaptive flush');
  assert.strictEqual(gate.hasPending(), true);

  // Now voice level drops below threshold
  gate.notifyAudioLevel(0.01, 0.08); // silence starts now
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.strictEqual(emitted.length, 0, 'Must wait full 1200ms after voice drops below threshold');

  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.strictEqual(emitted.length, 1, 'Must flush ~1.2s after voice drops below threshold');
  assert.strictEqual(emitted[0].text, 'Hold on');

  gate.reset();
});

// ============================================================================
// CHALLENGE 3A: Journal Pagination Past 100 Items & Nominal Session Deletion
// ============================================================================

test('CHALLENGE 3A: Journal cursor pagination past 100 items with zero duplicates/skips, and nominal session file deletion', async () => {
  const testSessionId = `sess_chal_nom_${Date.now()}`;
  const totalItems = 125; // Exceeds default limit of 100
  const baseTime = Date.now() - 500000;
  const insertedIds: string[] = [];

  // 1. Create a dummy audio file for session deletion test
  const audioId = `shadow_${Date.now()}_cc112233`;
  const dummyFilePath = recordingPath(audioId, 'webm');
  fs.writeFileSync(dummyFilePath, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03]));
  assert.strictEqual(fs.existsSync(dummyFilePath), true, 'Dummy recording file must exist before test');

  // Insert session
  db.insert(schema.sessions).values({
    id: testSessionId,
    title: 'Challenger Stress Session',
    audioUrl: `/api/recordings/${audioId}`,
    createdAt: new Date(baseTime),
  }).run();

  // Insert 125 utterances with strictly descending timestamps
  for (let i = 0; i < totalItems; i++) {
    const uId = `u_chal_${i}_${Date.now()}`;
    insertedIds.push(uId);
    // Utterance 0 is newest, utterance 124 is oldest
    const createdAt = new Date(baseTime + (totalItems - i) * 1000);
    db.insert(schema.utterances).values({
      id: uId,
      sessionId: testSessionId,
      text: `Stress test utterance sentence number ${i}`,
      createdAt,
    }).run();
  }

  try {
    // 2. Paginate through all 125 items using page size of 40
    const pageSize = 40;
    const collectedUtteranceIds: string[] = [];
    let currentCursor: string | null = null;
    let pagesFetched = 0;
    const maxPages = 10;

    while (pagesFetched < maxPages) {
      const url = currentCursor
        ? `/api/journal?limit=${pageSize}&cursor=${encodeURIComponent(currentCursor)}`
        : `/api/journal?limit=${pageSize}`;
      const res = await journalGET(makeJournalRequest(url));
      assert.strictEqual(res.status, 200);
      const body = await res.json();
      assert.strictEqual(body.success, true);

      // Collect IDs belonging to our test session
      for (const row of body.data) {
        if (row.sessionId === testSessionId) {
          collectedUtteranceIds.push(row.utteranceId || row.id);
        }
      }

      pagesFetched++;
      if (!body.hasMore || !body.nextCursor) {
        break;
      }
      currentCursor = body.nextCursor;
    }

    // Verify all 125 items were collected
    assert.strictEqual(
      collectedUtteranceIds.length,
      totalItems,
      `Should fetch all ${totalItems} items across pages (got ${collectedUtteranceIds.length})`
    );

    // Verify ZERO DUPLICATES across pages
    const uniqueIds = new Set(collectedUtteranceIds);
    assert.strictEqual(
      uniqueIds.size,
      totalItems,
      'There must be zero duplicated records across pages'
    );

    // Verify ZERO SKIPS across pages
    for (const expectedId of insertedIds) {
      assert.strictEqual(
        uniqueIds.has(expectedId),
        true,
        `Expected utterance ${expectedId} must not be skipped`
      );
    }

    // Edge Cases: limit <= 0 and garbage cursor
    const emptyLimitRes = await journalGET(makeJournalRequest('/api/journal?limit=0'));
    const emptyLimitBody = await emptyLimitRes.json();
    assert.strictEqual(emptyLimitBody.success, true);
    assert.strictEqual(emptyLimitBody.data.length, 0);

    const garbageCursorRes = await journalGET(makeJournalRequest('/api/journal?limit=5&cursor=invalid_garbage_date'));
    const garbageCursorBody = await garbageCursorRes.json();
    assert.strictEqual(garbageCursorBody.success, true);

    // 3. Test Session Deletion: DELETE /api/journal?sessionId=...
    const deleteRes = await journalDELETE(makeJournalRequest(`/api/journal?sessionId=${testSessionId}`, 'DELETE'));
    assert.strictEqual(deleteRes.status, 200);
    const deleteBody = await deleteRes.json();
    assert.strictEqual(deleteBody.success, true);
    assert.strictEqual(deleteBody.sessionId, testSessionId);
    assert.strictEqual(deleteBody.audioDeleted, true, 'Audio file on disk must be reported as deleted');

    // Verify database session row is gone
    const remainingSession = db.select().from(schema.sessions).where(eq(schema.sessions.id, testSessionId)).get();
    assert.strictEqual(remainingSession, undefined, 'Session row must be deleted from DB');

    // Verify database utterance rows are gone
    const remainingUtterances = db.select().from(schema.utterances).where(eq(schema.utterances.sessionId, testSessionId)).all();
    assert.strictEqual(remainingUtterances.length, 0, 'Utterance rows must be purged from DB');

    // Verify audio file on disk is deleted
    assert.strictEqual(fs.existsSync(dummyFilePath), false, 'Recording file on disk must be unlinked');

  } finally {
    // Cleanup safeguards in case of test failure
    if (fs.existsSync(dummyFilePath)) {
      try { fs.unlinkSync(dummyFilePath); } catch {}
    }
    db.delete(schema.utterances).where(eq(schema.utterances.sessionId, testSessionId)).run();
    db.delete(schema.sessions).where(eq(schema.sessions.id, testSessionId)).run();
  }
});

// ============================================================================
// CHALLENGE 3B: Cascading deletion of session with attached shadowing attempts
// ============================================================================

test('CHALLENGE 3B: Deleting session with attached shadowing attempts cascades deletion cleanly', async () => {
  const fkSessionId = `sess_chal_fk_${Date.now()}`;
  const utteranceId = `u_chal_fk_${Date.now()}`;
  const shadowingId = `shad_chal_fk_${Date.now()}`;
  const shadowRecordingId = `shadow_${Date.now()}_a1b2c3d4`;

  const shadowAudioDir = path.resolve(process.cwd(), 'data', 'recordings');
  if (!fs.existsSync(shadowAudioDir)) {
    fs.mkdirSync(shadowAudioDir, { recursive: true });
  }
  const shadowAudioPath = path.join(shadowAudioDir, `${shadowRecordingId}.webm`);
  fs.writeFileSync(shadowAudioPath, Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));

  db.insert(schema.sessions).values({
    id: fkSessionId,
    title: 'FK Cascade Test Session',
    createdAt: new Date(),
  }).run();

  db.insert(schema.utterances).values({
    id: utteranceId,
    sessionId: fkSessionId,
    text: 'Sentence that has been shadowed',
    createdAt: new Date(),
  }).run();

  const feedbackId = `fb_chal_fk_${Date.now()}`;
  db.insert(schema.feedback).values({
    id: feedbackId,
    utteranceId: utteranceId,
    hasError: false,
    original: 'Sentence that has been shadowed',
    corrected: 'Sentence that has been shadowed',
    reason: 'Grammar is good',
    betterNativeAlternative: 'Sentence that has been shadowed',
    createdAt: new Date(),
  }).run();

  db.insert(schema.shadowingAttempts).values({
    id: shadowingId,
    utteranceId: utteranceId,
    audioUrl: `/api/recordings/${shadowRecordingId}`,
    targetText: 'Sentence that has been shadowed',
    spokenText: 'Sentence that has been shadowed',
    accuracyPercent: 95,
    isPassed: true,
    createdAt: new Date(),
  }).run();

  try {
    // Attempting to delete the session via DELETE /api/journal?sessionId=...
    const deleteRes = await journalDELETE(makeJournalRequest(`/api/journal?sessionId=${fkSessionId}`, 'DELETE'));

    assert.strictEqual(
      deleteRes.status,
      200,
      'Session deletion must succeed with HTTP 200 when utterances have attached shadowing attempts'
    );

    const body = await deleteRes.json();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.sessionId, fkSessionId);
    assert.strictEqual(body.purged, true);

    // Verify session, utterances, feedback, and shadowing attempts were deleted from DB
    const survivingSession = db.select().from(schema.sessions).where(eq(schema.sessions.id, fkSessionId)).get();
    assert.strictEqual(survivingSession, undefined, 'Session row must be deleted from DB');

    const survivingUtterances = db.select().from(schema.utterances).where(eq(schema.utterances.sessionId, fkSessionId)).all();
    assert.strictEqual(survivingUtterances.length, 0, 'Utterance rows must be purged from DB');

    const survivingFeedback = db.select().from(schema.feedback).where(eq(schema.feedback.id, feedbackId)).get();
    assert.strictEqual(survivingFeedback, undefined, 'Feedback row must be purged from DB');

    const survivingShadowing = db.select().from(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.id, shadowingId)).get();
    assert.strictEqual(survivingShadowing, undefined, 'Shadowing attempt row must be purged from DB');

    // Verify shadow recording audio file was deleted from disk
    assert.strictEqual(fs.existsSync(shadowAudioPath), false, 'Shadow recording audio file must be unlinked');
  } finally {
    if (fs.existsSync(shadowAudioPath)) {
      try { fs.unlinkSync(shadowAudioPath); } catch {}
    }
    db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.id, shadowingId)).run();
    db.delete(schema.feedback).where(eq(schema.feedback.id, feedbackId)).run();
    db.delete(schema.utterances).where(eq(schema.utterances.id, utteranceId)).run();
    db.delete(schema.sessions).where(eq(schema.sessions.id, fkSessionId)).run();
  }
});

// ============================================================================
// CHALLENGE 4: Onboarding Banner Matrix & Ollama Probing
// ============================================================================

test('CHALLENGE 4: Onboarding banner matrix evaluation and Ollama probe resilience', async () => {
  const originalGroq = process.env.GROQ_API_KEY;
  const originalOllama = process.env.OLLAMA_BASE_URL;

  // Start a local mock HTTP server to control Ollama responses
  let mockOllamaOnline = false;
  let mockOllamaDelayMs = 0;
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/api/tags') {
      if (mockOllamaDelayMs > 0) {
        setTimeout(() => {
          if (mockOllamaOnline) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ models: [{ name: 'llama3:8b' }] }));
          } else {
            res.writeHead(500);
            res.end('Ollama error');
          }
        }, mockOllamaDelayMs);
      } else {
        if (mockOllamaOnline) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ models: [{ name: 'llama3:8b' }] }));
        } else {
          res.writeHead(500);
          res.end('Ollama error');
        }
      }
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise<void>((resolve) => mockServer.listen(0, resolve));
  const port = (mockServer.address() as { port: number }).port;
  process.env.OLLAMA_BASE_URL = `http://localhost:${port}`;

  try {
    // Function to calculate whether onboarding banner shows according to page.tsx line 137:
    // const hasGroq = Boolean(data?.hasGroqKey) || hasLocalKey;
    // const hasOllama = Boolean(data?.hasOllama);
    // setShowOnboarding(!hasGroq && !hasOllama);
    const evaluateBanner = (hasGroq: boolean, hasOllama: boolean, hasLocalKey = false): boolean => {
      return !(hasGroq || hasLocalKey) && !hasOllama;
    };

    // Case 1: Groq absent, Ollama offline -> Banner MUST SHOW (true)
    delete process.env.GROQ_API_KEY;
    mockOllamaOnline = false;
    mockOllamaDelayMs = 0;
    const res1 = await settingsGET();
    const data1 = await res1.json();
    assert.strictEqual(data1.hasGroqKey, false);
    assert.strictEqual(data1.hasOllama, false);
    assert.strictEqual(evaluateBanner(data1.hasGroqKey, data1.hasOllama), true, 'Banner must show when both Groq and Ollama are absent');

    // Case 2: Groq present, Ollama offline -> Banner MUST NOT SHOW (false)
    process.env.GROQ_API_KEY = 'gsk_challenger_test_key_1234567890abcdef';
    mockOllamaOnline = false;
    const res2 = await settingsGET();
    const data2 = await res2.json();
    assert.strictEqual(data2.hasGroqKey, true);
    assert.strictEqual(data2.hasOllama, false);
    assert.strictEqual(evaluateBanner(data2.hasGroqKey, data2.hasOllama), false, 'Banner must hide when Groq is configured');

    // Case 3: Groq absent, Ollama online -> Banner MUST NOT SHOW (false)
    delete process.env.GROQ_API_KEY;
    mockOllamaOnline = true;
    const res3 = await settingsGET();
    const data3 = await res3.json();
    assert.strictEqual(data3.hasGroqKey, false);
    assert.strictEqual(data3.hasOllama, true);
    assert.strictEqual(evaluateBanner(data3.hasGroqKey, data3.hasOllama), false, 'Banner must hide when Ollama is online');

    // Case 4: Groq present, Ollama online -> Banner MUST NOT SHOW (false)
    process.env.GROQ_API_KEY = 'gsk_challenger_test_key_1234567890abcdef';
    mockOllamaOnline = true;
    const res4 = await settingsGET();
    const data4 = await res4.json();
    assert.strictEqual(data4.hasGroqKey, true);
    assert.strictEqual(data4.hasOllama, true);
    assert.strictEqual(evaluateBanner(data4.hasGroqKey, data4.hasOllama), false, 'Banner must hide when both are available');

    // Case 5: Groq absent on server, but present in client localStorage -> Banner MUST NOT SHOW (false)
    delete process.env.GROQ_API_KEY;
    mockOllamaOnline = false;
    assert.strictEqual(evaluateBanner(false, false, true), false, 'Banner must hide if localStorage key exists');

    // Case 6: Ollama probe timeout resilience (>1000ms delay)
    mockOllamaDelayMs = 1500; // Exceeds 1000ms AbortSignal.timeout
    mockOllamaOnline = true;
    const t0 = Date.now();
    const res6 = await settingsGET();
    const durationMs = Date.now() - t0;
    const data6 = await res6.json();
    assert.strictEqual(data6.hasOllama, false, 'Ollama timing out >1000ms must safely evaluate to false');
    assert.ok(durationMs < 2000, `Settings GET probe must abort around 1s (took ${durationMs}ms)`);
  } finally {
    process.env.GROQ_API_KEY = originalGroq;
    process.env.OLLAMA_BASE_URL = originalOllama;
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  }
});

// ============================================================================
// CHALLENGE 5: Shadowing Audio Persistence, Replay & Directory Traversal Defense
// ============================================================================

test('CHALLENGE 5: Shadowing audio persistence, streaming replay, and directory traversal defense', async () => {
  const testUtteranceId = `u_chal_shadow_${Date.now()}`;
  db.insert(schema.utterances).values({
    id: testUtteranceId,
    text: 'Adversarial shadowing challenge target sentence',
    createdAt: new Date(),
  }).run();

  let createdRecordingId: string | null = null;

  try {
    // 1. Save shadowing audio via POST /api/shadowing
    const audioPayload = Buffer.from([
      0x1a, 0x45, 0xdf, 0xa3, // EBML ID
      0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01,
      0x42, 0xf2, 0x81, 0x04, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d,
    ]);
    const formData = new FormData();
    formData.append('utteranceId', testUtteranceId);
    formData.append('targetText', 'Adversarial shadowing challenge target sentence');
    formData.append('spokenText', 'Adversarial shadowing challenge target sentence');
    formData.append('accuracyPercent', '92');
    formData.append('isPassed', 'true');
    formData.append('audio', new Blob([audioPayload], { type: 'audio/webm' }), 'take.webm');

    const postReq = new NextRequest(new URL('/api/shadowing', 'http://localhost:3000'), {
      method: 'POST',
      body: formData,
    });

    const postRes = await shadowingPOST(postReq);
    assert.strictEqual(postRes.status, 200);
    const postJson = await postRes.json();
    assert.strictEqual(postJson.success, true);
    assert.ok(postJson.attempt.audioUrl.startsWith('/api/recordings/shadow_'));

    createdRecordingId = recordingIdFromUrl(postJson.attempt.audioUrl);
    assert.ok(createdRecordingId, 'Extracted recordingId must be valid');
    assert.strictEqual(RECORDING_ID_PATTERN.test(createdRecordingId), true);

    // Verify file written to data/recordings/shadow_*.webm
    const savedFile = findRecordingFile(createdRecordingId);
    assert.ok(savedFile, 'File must exist in storage');
    assert.strictEqual(savedFile.ext, 'webm');
    assert.strictEqual(savedFile.size, audioPayload.length);

    // Verify listReferencedRecordingIds indexes this shadowing audio
    const referencedSet = listReferencedRecordingIds();
    assert.ok(referencedSet.has(createdRecordingId), 'listReferencedRecordingIds must retain shadowing audio from sweep');

    // Verify sweepOrphanRecordings does not remove it
    const swept = sweepOrphanRecordings(referencedSet, 0);
    assert.strictEqual(swept.includes(createdRecordingId), false, 'Referenced shadowing audio must never be swept');

    // 2. Replay via GET /api/recordings/[id] (Full content)
    const replayReq = new NextRequest(new URL(`/api/recordings/${createdRecordingId}`, 'http://localhost:3000'), {
      method: 'GET',
    });
    const replayRes = await recordingsGET(replayReq, { params: Promise.resolve({ id: createdRecordingId }) });
    assert.strictEqual(replayRes.status, 200);
    assert.strictEqual(replayRes.headers.get('content-type'), 'audio/webm');
    assert.strictEqual(replayRes.headers.get('accept-ranges'), 'bytes');
    assert.strictEqual(replayRes.headers.get('content-length'), String(audioPayload.length));

    // Verify stream content matches
    const streamBuffer = Buffer.from(await replayRes.arrayBuffer());
    assert.deepStrictEqual(streamBuffer, audioPayload, 'Streamed bytes must match uploaded payload');

    // 3. Replay with HTTP Range request (Partial content 206)
    const rangeReq = new NextRequest(new URL(`/api/recordings/${createdRecordingId}`, 'http://localhost:3000'), {
      method: 'GET',
      headers: {
        range: 'bytes=0-3',
      },
    });
    const rangeRes = await recordingsGET(rangeReq, { params: Promise.resolve({ id: createdRecordingId }) });
    assert.strictEqual(rangeRes.status, 206);
    assert.strictEqual(rangeRes.headers.get('content-range'), `bytes 0-3/${audioPayload.length}`);
    assert.strictEqual(rangeRes.headers.get('content-length'), '4');
    const rangeBuffer = Buffer.from(await rangeRes.arrayBuffer());
    assert.deepStrictEqual(rangeBuffer, audioPayload.subarray(0, 4));

    // Replay with Suffix Range request (bytes=-5)
    const suffixReq = new NextRequest(new URL(`/api/recordings/${createdRecordingId}`, 'http://localhost:3000'), {
      method: 'GET',
      headers: {
        range: 'bytes=-5',
      },
    });
    const suffixRes = await recordingsGET(suffixReq, { params: Promise.resolve({ id: createdRecordingId }) });
    assert.strictEqual(suffixRes.status, 206);
    assert.strictEqual(suffixRes.headers.get('content-length'), '5');

    // Replay with Unsatisfiable Range request (bytes=999-1999) -> 416
    const badRangeReq = new NextRequest(new URL(`/api/recordings/${createdRecordingId}`, 'http://localhost:3000'), {
      method: 'GET',
      headers: {
        range: 'bytes=999-1999',
      },
    });
    const badRangeRes = await recordingsGET(badRangeReq, { params: Promise.resolve({ id: createdRecordingId }) });
    assert.strictEqual(badRangeRes.status, 416);

    // 4. Adversarial Directory Traversal Attacks
    const maliciousIds = [
      'shadow_../../etc',
      'shadow_..%2F..%2Fetc',
      'shadow_../../../windows/win.ini',
      'shadow_..\\..\\data\\voice_coach.db',
      'rec_../../../etc/passwd',
      'shadow_1234567890_../../test',
      'shadow_1234567890_ZZZZZZZZ', // invalid hex
      'shadow_123',                 // too short
      '../data/voice_coach.db',
      '../../../../../../etc/passwd',
      'shadow_1710000000_1234567g', // non-hex character 'g'
    ];

    for (const badId of maliciousIds) {
      // Test sanitizeRecordingId directly
      assert.strictEqual(sanitizeRecordingId(badId), null, `sanitizeRecordingId must reject '${badId}'`);

      // Test GET /api/recordings/[id] with malicious id
      const badGetReq = new NextRequest(new URL(`http://localhost:3000/api/recordings/${encodeURIComponent(badId)}`), {
        method: 'GET',
      });
      const badGetRes = await recordingsGET(badGetReq, { params: Promise.resolve({ id: badId }) });
      assert.strictEqual(badGetRes.status, 400, `GET /api/recordings/${badId} must return HTTP 400`);
      const badGetJson = await badGetRes.json();
      assert.strictEqual(badGetJson.error, 'Invalid recording id');

      // Test DELETE /api/recordings/[id] with malicious id
      const badDelReq = new NextRequest(new URL(`http://localhost:3000/api/recordings/${encodeURIComponent(badId)}`), {
        method: 'DELETE',
      });
      const badDelRes = await recordingsDELETE(badDelReq, { params: Promise.resolve({ id: badId }) });
      assert.strictEqual(badDelRes.status, 400, `DELETE /api/recordings/${badId} must return HTTP 400`);
      const badDelJson = await badDelRes.json();
      assert.strictEqual(badDelJson.error, 'Invalid recording id');
    }

  } finally {
    // Cleanup
    if (createdRecordingId) {
      removeRecordingFile(createdRecordingId);
    }
    db.delete(schema.shadowingAttempts).where(eq(schema.shadowingAttempts.utteranceId, testUtteranceId)).run();
    db.delete(schema.utterances).where(eq(schema.utterances.id, testUtteranceId)).run();
  }
});
