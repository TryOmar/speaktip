import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  calculateSM2,
  deriveSRSQuality,
  generateClozePrompt,
} from '../src/lib/coach/srs';
import {
  detectPitchInFrame,
  extractPitchAutocorrelation,
  applyRunningMedianFilter,
  normalizeToSemitones,
  PitchFrame,
} from '../src/lib/audio/pitchTracker';
import {
  LocalStorageService,
  sanitizeStorageKey,
} from '../src/lib/saas/storage';
import {
  DrizzleUtteranceRepository,
} from '../src/lib/saas/database';
import { db, schema } from '../src/db';
import { inArray, eq } from 'drizzle-orm';

// ============================================================================
// AREA 1: SM-2 SPACED REPETITION ALGORITHM EMPIRICAL STRESS TESTS
// ============================================================================

/**
 * Independent mathematical oracle for SuperMemo SM-2 recurrence relation.
 */
function sm2MathematicalOracle(
  repetitionNumber: number,
  easinessFactor: number,
  intervalDays: number,
  quality: number
) {
  const q = Math.max(0, Math.min(5, Math.round(quality)));
  const deltaEF = 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02);
  const rawEF = easinessFactor + deltaEF;
  const expectedEF = Math.max(1.3, Number(rawEF.toFixed(2)));

  let expectedReps = 0;
  let expectedInterval = 1;
  const isLapse = q < 3;

  if (isLapse) {
    expectedReps = 0;
    expectedInterval = 1;
  } else {
    expectedReps = repetitionNumber + 1;
    if (expectedReps === 1) {
      expectedInterval = 1;
    } else if (expectedReps === 2) {
      expectedInterval = 6;
    } else {
      expectedInterval = Math.max(1, Math.round(intervalDays * expectedEF));
    }
  }

  return {
    repetitionNumber: expectedReps,
    easinessFactor: expectedEF,
    intervalDays: expectedInterval,
    isLapse,
    quality: q,
  };
}

test('SM-2 Recurrence: Verifies against independent mathematical oracle for 150+ sequence variations', () => {
  // Deterministic PRNG seed for reproducible test sequences
  let seed = 42;
  function pseudoRandom(): number {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  }

  const NUM_SEQUENCES = 150;
  let totalTransitionsVerified = 0;

  for (let seqIdx = 0; seqIdx < NUM_SEQUENCES; seqIdx++) {
    const seqLength = 3 + Math.floor(pseudoRandom() * 15); // Length 3 to 17 reviews
    let state = {
      repetitionNumber: 0,
      easinessFactor: 2.5,
      intervalDays: 0,
    };

    for (let step = 0; step < seqLength; step++) {
      const q = Math.floor(pseudoRandom() * 6); // quality 0 to 5
      const expected = sm2MathematicalOracle(
        state.repetitionNumber,
        state.easinessFactor,
        state.intervalDays,
        q
      );

      const actual = calculateSM2({
        repetitionNumber: state.repetitionNumber,
        easinessFactor: state.easinessFactor,
        intervalDays: state.intervalDays,
        quality: q,
      });

      assert.strictEqual(
        actual.repetitionNumber,
        expected.repetitionNumber,
        `Seq ${seqIdx} step ${step}: repetitionNumber mismatch (got ${actual.repetitionNumber}, expected ${expected.repetitionNumber})`
      );
      assert.strictEqual(
        actual.easinessFactor,
        expected.easinessFactor,
        `Seq ${seqIdx} step ${step}: easinessFactor mismatch (got ${actual.easinessFactor}, expected ${expected.easinessFactor})`
      );
      assert.strictEqual(
        actual.intervalDays,
        expected.intervalDays,
        `Seq ${seqIdx} step ${step}: intervalDays mismatch (got ${actual.intervalDays}, expected ${expected.intervalDays})`
      );
      assert.strictEqual(
        actual.isLapse,
        expected.isLapse,
        `Seq ${seqIdx} step ${step}: isLapse mismatch`
      );

      state = {
        repetitionNumber: actual.repetitionNumber,
        easinessFactor: actual.easinessFactor,
        intervalDays: actual.intervalDays,
      };
      totalTransitionsVerified++;
    }
  }

  assert.ok(
    totalTransitionsVerified >= 1000,
    `Must verify at least 1000 transitions, verified ${totalTransitionsVerified}`
  );
});

test('SM-2 Lower Bound Invariant: EF never drops below 1.3 even after 50 consecutive failing reviews (q=0)', () => {
  // Test starting from default EF = 2.50
  let state = {
    repetitionNumber: 10,
    easinessFactor: 2.5,
    intervalDays: 120,
  };

  for (let review = 1; review <= 50; review++) {
    const res = calculateSM2({
      repetitionNumber: state.repetitionNumber,
      easinessFactor: state.easinessFactor,
      intervalDays: state.intervalDays,
      quality: 0, // Maximum failure penalty: deltaEF = -0.8
    });

    assert.ok(
      res.easinessFactor >= 1.3,
      `Review ${review}: EF dropped below 1.3 to ${res.easinessFactor}`
    );
    assert.strictEqual(res.repetitionNumber, 0, `Review ${review}: Repetition must be 0 after failure`);
    assert.strictEqual(res.intervalDays, 1, `Review ${review}: Interval must be 1 day after failure`);
    assert.strictEqual(res.isLapse, true, `Review ${review}: Must register as lapse`);

    state = {
      repetitionNumber: res.repetitionNumber,
      easinessFactor: res.easinessFactor,
      intervalDays: res.intervalDays,
    };
  }

  assert.strictEqual(
    state.easinessFactor,
    1.3,
    'After 50 consecutive failures, EF must clamp exactly at 1.3'
  );

  // Test starting already at exact boundary EF = 1.30
  const boundaryRes = calculateSM2({
    repetitionNumber: 0,
    easinessFactor: 1.3,
    intervalDays: 1,
    quality: 0,
  });
  assert.strictEqual(boundaryRes.easinessFactor, 1.3);

  // Test starting just above boundary EF = 1.35 with -0.8 delta
  const nearBoundaryRes = calculateSM2({
    repetitionNumber: 0,
    easinessFactor: 1.35,
    intervalDays: 1,
    quality: 0,
  });
  assert.strictEqual(nearBoundaryRes.easinessFactor, 1.3);
});

test('SM-2 Quality Derivation: Needleman-Wunsch accuracy-to-quality mapping is strictly monotonic', () => {
  // Test accuracy monotonic progression from 0% to 100%
  let prevQuality = -1;
  for (let acc = 0; acc <= 100; acc++) {
    const q = deriveSRSQuality({ accuracyPercent: acc, latencyMs: 1000, hintsUsed: 0 });
    assert.ok(
      q >= prevQuality,
      `Monotonicity violated at accuracy ${acc}%: got ${q}, previous was ${prevQuality}`
    );
    prevQuality = q;
  }

  // Exact threshold transition verification
  // 0-24% -> 0
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 0 }), 0);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 24 }), 0);
  // 25-49% -> 1
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 25 }), 1);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 49 }), 1);
  // 50-69% -> 2
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 50 }), 2);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 69 }), 2);
  // 70-79% -> 3
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 70 }), 3);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 79 }), 3);
  // 80-89% -> 4
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 80 }), 4);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 89 }), 4);
  // 90-100% -> 5
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 90, latencyMs: 1500 }), 5);
  assert.strictEqual(deriveSRSQuality({ accuracyPercent: 100, latencyMs: 500 }), 5);

  // Silence timeout override must force quality 0 regardless of high accuracy
  for (const acc of [30, 60, 85, 95, 100]) {
    assert.strictEqual(
      deriveSRSQuality({ accuracyPercent: acc, silenceTimeout: true }),
      0,
      `Silence timeout must force quality 0 for accuracy ${acc}%`
    );
  }

  // Latency penalty: > 2500ms drops quality 5 to 4 even with 100% accuracy
  assert.strictEqual(
    deriveSRSQuality({ accuracyPercent: 95, latencyMs: 2500 }),
    5,
    '2500ms latency should allow quality 5'
  );
  assert.strictEqual(
    deriveSRSQuality({ accuracyPercent: 95, latencyMs: 2501 }),
    4,
    '2501ms latency should cap quality at 4'
  );

  // Hints penalty: hintsUsed >= 1 caps quality at 3
  assert.strictEqual(
    deriveSRSQuality({ accuracyPercent: 98, hintsUsed: 1 }),
    3,
    'Using hints must cap quality at 3'
  );
});

test('SM-2 Edge Cases: handles extreme qualities and regex metacharacters in cloze spans', () => {
  // 1. Extreme quality clamping
  const qOver = calculateSM2({ repetitionNumber: 0, easinessFactor: 2.5, intervalDays: 0, quality: 999 });
  assert.strictEqual(qOver.quality, 5);
  assert.strictEqual(qOver.easinessFactor, 2.6);

  const qUnder = calculateSM2({ repetitionNumber: 2, easinessFactor: 2.5, intervalDays: 6, quality: -999 });
  assert.strictEqual(qUnder.quality, 0);
  assert.strictEqual(qUnder.repetitionNumber, 0);
  assert.strictEqual(qUnder.intervalDays, 1);

  // 2. Fractional quality rounding
  const qRoundDown = calculateSM2({ repetitionNumber: 0, easinessFactor: 2.5, intervalDays: 0, quality: 3.4 });
  assert.strictEqual(qRoundDown.quality, 3);
  const qRoundUp = calculateSM2({ repetitionNumber: 0, easinessFactor: 2.5, intervalDays: 0, quality: 3.6 });
  assert.strictEqual(qRoundUp.quality, 4);

  // 3. Cloze prompt with special regex characters
  const complexSentence = 'She said: "Wait, is this $100 (per person)? [Yes] + definitely!"';
  const errorSpan = '$100 (per person)? [Yes] +';
  const correctedSpan = '$120 (per person)? [Yes] +';

  // Should safely escape regex metacharacters and replace
  const cloze = generateClozePrompt(complexSentence, errorSpan, correctedSpan);
  assert.ok(cloze.includes('She said: "Wait, is this'));
  assert.strictEqual(typeof cloze, 'string');
});

// ============================================================================
// AREA 2: PITCH TRACKER F0 AUTOCORRELATION EMPIRICAL STRESS TESTS
// ============================================================================

function generateSyntheticBuffer(
  sampleRate: number,
  durationSamples: number,
  components: Array<{ freqHz: number; amp: number }>
): Float32Array {
  const buf = new Float32Array(durationSamples);
  for (const comp of components) {
    const omega = (2 * Math.PI * comp.freqHz) / sampleRate;
    for (let i = 0; i < durationSamples; i++) {
      buf[i] += comp.amp * Math.sin(omega * i);
    }
  }
  return buf;
}

test('Pitch Tracker: Synthetic sine wave buffers at 100Hz, 150Hz, 220Hz, 330Hz, 400Hz within 1% error', () => {
  const sampleRate = 48000;
  const bufferSize = 2048;
  const testFrequencies = [100, 150, 220, 330, 400];

  for (const targetHz of testFrequencies) {
    const buffer = generateSyntheticBuffer(sampleRate, bufferSize, [{ freqHz: targetHz, amp: 0.5 }]);
    const result = extractPitchAutocorrelation(buffer, sampleRate, 80, 400);

    assert.ok(
      result.pitchHz !== null,
      `Failed to detect pitch for ${targetHz}Hz sine wave (got null)`
    );

    const relativeError = Math.abs(result.pitchHz - targetHz) / targetHz;
    assert.ok(
      relativeError < 0.01,
      `Detected frequency ${result.pitchHz}Hz exceeds 1% error from target ${targetHz}Hz (rel error: ${(relativeError * 100).toFixed(2)}%)`
    );
    assert.ok(
      result.confidence > 0.85,
      `Confidence ${result.confidence} for ${targetHz}Hz should be > 0.85`
    );
  }
});

test('Pitch Tracker: Silence, below-threshold energy, and white-noise buffers yield null pitchHz', () => {
  const sampleRate = 48000;
  const bufferSize = 2048;

  // 1. Digital zero silence
  const zeroSilence = new Float32Array(bufferSize);
  const zeroRes = extractPitchAutocorrelation(zeroSilence, sampleRate);
  assert.strictEqual(zeroRes.pitchHz, null, 'Digital zero buffer must return null pitch');

  // 2. Low-energy silence (below rmsThreshold 0.015)
  const lowEnergy = generateSyntheticBuffer(sampleRate, bufferSize, [{ freqHz: 150, amp: 0.005 }]);
  const lowRes = extractPitchAutocorrelation(lowEnergy, sampleRate);
  assert.strictEqual(lowRes.pitchHz, null, 'Sub-threshold energy must return null pitch');

  // 3. DC bias / constant offset
  const dcBuffer = new Float32Array(bufferSize);
  dcBuffer.fill(0.3);
  const dcRes = extractPitchAutocorrelation(dcBuffer, sampleRate);
  assert.strictEqual(dcRes.pitchHz, null, 'DC bias buffer must return null pitch');

  // 4. White noise (high RMS, zero periodicity)
  // Run across 5 distinct noise seeds to ensure consistent rejection
  for (let trial = 0; trial < 5; trial++) {
    const noiseBuffer = new Float32Array(bufferSize);
    for (let i = 0; i < bufferSize; i++) {
      noiseBuffer[i] = (Math.random() * 2 - 1) * 0.4;
    }
    const noiseRes = extractPitchAutocorrelation(noiseBuffer, sampleRate);
    assert.strictEqual(
      noiseRes.pitchHz,
      null,
      `White noise buffer trial ${trial} must return null pitch (confidence: ${noiseRes.confidence})`
    );
    assert.ok(
      noiseRes.confidence < 0.70,
      `White noise clarity must be below clarityThreshold (0.70)`
    );
  }
});

test('Pitch Tracker: McLeod peak picking prevents subharmonic octave drop on harmonic signals', () => {
  const sampleRate = 48000;
  const bufferSize = 2048;

  // Harmonic Signal 1: Male voice fundamental F0 = 130Hz with strong 2nd (260Hz) and 3rd (390Hz) harmonics
  // Without McLeod peak picking, lag 2T (65Hz) or 3T (43.3Hz) could be picked.
  const maleVoice = generateSyntheticBuffer(sampleRate, bufferSize, [
    { freqHz: 130, amp: 0.45 },
    { freqHz: 260, amp: 0.35 },
    { freqHz: 390, amp: 0.20 },
  ]);

  const maleRes = extractPitchAutocorrelation(maleVoice, sampleRate, 80, 400);
  assert.ok(maleRes.pitchHz !== null, 'Male harmonic signal must yield non-null pitch');
  const maleError = Math.abs(maleRes.pitchHz - 130) / 130;
  assert.ok(
    maleError < 0.015,
    `Detected ${maleRes.pitchHz}Hz must be fundamental 130Hz, NOT subharmonic (error: ${(maleError * 100).toFixed(2)}%)`
  );
  assert.ok(
    maleRes.pitchHz > 120 && maleRes.pitchHz < 140,
    `Detected ${maleRes.pitchHz}Hz must not drop to subharmonic 65Hz`
  );

  // Harmonic Signal 2: Female voice fundamental F0 = 200Hz with 2nd (400Hz) harmonic
  const femaleVoice = generateSyntheticBuffer(sampleRate, bufferSize, [
    { freqHz: 200, amp: 0.40 },
    { freqHz: 400, amp: 0.30 },
  ]);

  const femaleRes = extractPitchAutocorrelation(femaleVoice, sampleRate, 80, 400);
  assert.ok(femaleRes.pitchHz !== null, 'Female harmonic signal must yield non-null pitch');
  const femaleError = Math.abs(femaleRes.pitchHz - 200) / 200;
  assert.ok(
    femaleError < 0.015,
    `Detected ${femaleRes.pitchHz}Hz must be fundamental 200Hz (error: ${(femaleError * 100).toFixed(2)}%)`
  );
  assert.ok(
    femaleRes.pitchHz > 190 && femaleRes.pitchHz < 210,
    `Detected ${femaleRes.pitchHz}Hz must not drop to subharmonic 100Hz`
  );
});

test('Pitch Tracker: Handles non-standard sample rates, buffer sizes, and unvoiced median frames', () => {
  // 1. 16kHz audio sample rate with 150Hz sine wave
  const buf16k = generateSyntheticBuffer(16000, 1024, [{ freqHz: 150, amp: 0.5 }]);
  const res16k = detectPitchInFrame(buf16k, 16000);
  assert.ok(res16k.f0Hz !== null);
  assert.ok(Math.abs(res16k.f0Hz - 150) / 150 < 0.015);

  // 2. Micro buffer length (< 64 samples)
  const tinyBuffer = new Float32Array(32);
  const tinyRes = detectPitchInFrame(tinyBuffer, 48000);
  assert.strictEqual(tinyRes.f0Hz, null);
  assert.strictEqual(tinyRes.clarity, 0);

  // 3. Median filter with all unvoiced null frames
  const allNull = [null, null, null, null, null];
  const smoothedNull = applyRunningMedianFilter(allNull);
  assert.deepStrictEqual(smoothedNull, allNull);

  // 4. Semitone normalization with all unvoiced frames
  const unvoicedFrames: PitchFrame[] = [
    { timeMs: 0, f0Hz: null, clarity: 0, rms: 0, semitones: null },
    { timeMs: 10, f0Hz: null, clarity: 0, rms: 0, semitones: null },
  ];
  const contour = normalizeToSemitones(unvoicedFrames);
  assert.strictEqual(contour.baselineHz, null);
  assert.strictEqual(contour.minSemitones, 0);
  assert.strictEqual(contour.maxSemitones, 0);
  assert.strictEqual(contour.frames[0].semitones, null);
});

// ============================================================================
// AREA 3: MULTI-TENANT SAAS ISOLATION EMPIRICAL STRESS TESTS
// ============================================================================

test('LocalStorageService Isolation: completely rejects directory traversal payloads and invalid keys', async () => {
  const tmpDir = path.resolve(process.cwd(), 'data', 'challenger_test_storage');
  const storage = new LocalStorageService(tmpDir);

  const maliciousTraversalKeys = [
    '../../etc/passwd',
    '..\\..\\secret.key',
    '../../../boot.ini',
    '..\\..\\windows\\system32\\calc.exe',
    'valid_prefix/../../secret',
    'valid_prefix\\..\\..\\secret',
    '%2e%2e%2fpasswd',
    'null_byte_attack\0secret',
    'semi;rm -rf /',
    'pipe|cat /etc/passwd',
    '   ',
    '',
    'key with spaces in middle',
    'key\nnewline',
    'key\r\ntraversal',
    '..',
    '.',
  ];

  for (const badKey of maliciousTraversalKeys) {
    // 1. sanitizeStorageKey must return null
    const sanitized = sanitizeStorageKey(badKey);
    assert.strictEqual(
      sanitized,
      null,
      `sanitizeStorageKey must return null for traversal candidate: ${badKey}`
    );

    // 2. upload must reject
    await assert.rejects(
      async () => {
        await storage.upload(Buffer.from('malicious payload'), { key: badKey });
      },
      /Invalid storage key/i,
      `upload must reject traversal key: ${badKey}`
    );

    // 3. getUrl must reject
    await assert.rejects(
      async () => {
        await storage.getUrl(badKey);
      },
      /Invalid storage key/i,
      `getUrl must reject traversal key: ${badKey}`
    );

    // 4. getStream must reject
    await assert.rejects(
      async () => {
        await storage.getStream(badKey);
      },
      /Invalid storage key/i,
      `getStream must reject traversal key: ${badKey}`
    );

    // 5. delete must reject
    await assert.rejects(
      async () => {
        await storage.delete(badKey);
      },
      /Invalid storage key/i,
      `delete must reject traversal key: ${badKey}`
    );
  }

  // Verify valid alphanumeric keys work safely
  const validKey = 'safe_recording_valid-123_ABC';
  const uploadRes = await storage.upload(Buffer.from('safe audio data for range test 1234567890'), { key: validKey });
  assert.strictEqual(uploadRes.key, validKey);

  // Byte range handling: out of bounds start
  const rangeOverflow = await storage.getStream(validKey, { start: 9999, end: 19999 });
  assert.ok(rangeOverflow !== null);
  // Should reset to full file
  assert.strictEqual(rangeOverflow.contentLength, uploadRes.size);

  // Drain stream to close file handle
  for await (const chunk of rangeOverflow.stream as AsyncIterable<Buffer>) {
    assert.ok(chunk.length > 0);
  }

  const deleted = await storage.delete(validKey);
  assert.strictEqual(deleted, true);

  // Cleanup test directory
  if (fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DrizzleUtteranceRepository Isolation: strictly isolates queries and mutations across distinct user IDs', async () => {
  const repo = new DrizzleUtteranceRepository();

  const userAlpha = `challenger_tenant_alpha_${Date.now()}`;
  const userBeta = `challenger_tenant_beta_${Date.now()}`;
  const userGamma = `challenger_tenant_gamma_${Date.now()}`;

  const betaSessionId = `session_beta_${Date.now()}`;
  try {
    // Seed 3 utterances for User Alpha
    const alphaIds: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const id = `utt_alpha_${i}_${Date.now()}`;
      alphaIds.push(id);
      await repo.createUtterance({
        id,
        userId: userAlpha,
        text: `User Alpha confidential text clause ${i}`,
        createdAt: new Date(Date.now() - i * 1000),
      });
    }

    // Seed 2 utterances for User Beta
    const betaIds: string[] = [];
    for (let i = 1; i <= 2; i++) {
      const id = `utt_beta_${i}_${Date.now()}`;
      betaIds.push(id);
      await repo.createUtterance({
        id,
        userId: userBeta,
        text: `User Beta private financial clause ${i}`,
        createdAt: new Date(Date.now() - i * 1000),
      });
    }

    // 1. Query Isolation: Alpha cannot see Beta's records
    const alphaList = await repo.listByUser(userAlpha);
    assert.strictEqual(alphaList.items.length, 3, 'Alpha should only see 3 items');
    for (const item of alphaList.items) {
      assert.strictEqual(item.userId, userAlpha, 'Alpha list must only contain Alpha items');
      assert.ok(!betaIds.includes(item.id), 'Alpha must not see any Beta items');
    }

    // 2. Query Isolation: Beta cannot see Alpha's records
    const betaList = await repo.listByUser(userBeta);
    assert.strictEqual(betaList.items.length, 2, 'Beta should only see 2 items');
    for (const item of betaList.items) {
      assert.strictEqual(item.userId, userBeta, 'Beta list must only contain Beta items');
      assert.ok(!alphaIds.includes(item.id), 'Beta must not see any Alpha items');
    }

    // 3. Query Isolation: Gamma (empty tenant) sees 0 items
    const gammaList = await repo.listByUser(userGamma);
    assert.strictEqual(gammaList.items.length, 0, 'Gamma should see 0 items');

    // 4. Mutation Cross-Tenant Attack: Alpha tries to star Beta's utterance
    const targetBetaUtt = betaIds[0];
    const unauthorizedStarResult = await repo.setStarred(targetBetaUtt, userAlpha, true);
    assert.strictEqual(
      unauthorizedStarResult,
      false,
      'Cross-tenant setStarred must return false and fail to modify'
    );

    // Verify Beta's record remained unstarred
    const betaCheck = await repo.listByUser(userBeta);
    const targetItem = betaCheck.items.find((it) => it.id === targetBetaUtt);
    assert.strictEqual(targetItem?.isStarred, false, 'Beta record must remain unstarred');

    // 5. Authorized Mutation: Beta stars own utterance
    const authorizedStarResult = await repo.setStarred(targetBetaUtt, userBeta, true);
    assert.strictEqual(authorizedStarResult, true, 'Authorized setStarred must succeed');
    const betaCheck2 = await repo.listByUser(userBeta);
    const updatedItem = betaCheck2.items.find((it) => it.id === targetBetaUtt);
    assert.strictEqual(updatedItem?.isStarred, true, 'Beta record must now be starred');

    // 6. Cross-Tenant Deletion Attack: Alpha tries to delete Beta's session
    const betaSessionUttId = `utt_beta_session_${Date.now()}`;
    await repo.createUtterance({
      id: betaSessionUttId,
      userId: userBeta,
      sessionId: betaSessionId,
      text: 'Beta session critical clause',
      createdAt: new Date(),
    });

    const attackDeleteCount = await repo.deleteBySession(betaSessionId, userAlpha);
    assert.strictEqual(
      attackDeleteCount,
      0,
      'Cross-tenant deleteBySession must delete 0 rows'
    );

    // Verify Beta utterance still exists
    const betaCheck3 = await repo.listByUser(userBeta);
    assert.ok(
      betaCheck3.items.some((it) => it.id === betaSessionUttId),
      'Beta utterance must still exist after unauthorized delete attempt'
    );

    // Authorized deletion by Beta
    const legitDeleteCount = await repo.deleteBySession(betaSessionId, userBeta);
    assert.strictEqual(legitDeleteCount, 1, 'Authorized deleteBySession must delete 1 row');

    // 7. SQL Injection resilience in search filter and userId
    const sqlInjectionSearch = "test' OR '1'='1";
    const searchResult = await repo.listByUser(userAlpha, { search: sqlInjectionSearch });
    assert.strictEqual(searchResult.items.length, 0, 'SQL injection in search must be safely parameterized');
  } finally {
    db.delete(schema.utterances).where(inArray(schema.utterances.userId, [userAlpha, userBeta, userGamma])).run();
    db.delete(schema.users).where(inArray(schema.users.id, [userAlpha, userBeta, userGamma])).run();
    db.delete(schema.sessions).where(eq(schema.sessions.id, betaSessionId)).run();
  }
});
