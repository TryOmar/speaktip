import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DialogueStateMachine,
  DialogueState,
  DialogueEvent,
  cleanPartnerJsonResponse,
} from '../src/lib/coach/partner';
import {
  downsampleTo16kMono,
  VadAudioChunker,
} from '../src/lib/audio/whisperFallback';
import {
  getServiceContainer,
  setServiceContainer,
  createServiceContainer,
  LocalStorageService,
  S3StorageService,
  SQLiteDatabaseAdapter,
  PostgresDatabaseAdapter,
  LocalAuthService,
  SupabaseAuthService,
  ClerkAuthService,
  IStorageService,
  IAuthService,
  ServiceContainer,
} from '../src/lib/saas';

// ============================================================================
// SUITE 1: CONVERSATIONAL PARTNER MODE STATE TRANSITIONS & ACOUSTIC INTERLOCK
// ============================================================================

test('Partner SM Stress: Illegal sequence matrix preserves state without throwing or corrupting interlock', () => {
  const sm = new DialogueStateMachine();

  // Initial State: IDLE
  assert.strictEqual(sm.getState(), 'IDLE');
  assert.strictEqual(sm.isMuted(), false);
  assert.strictEqual(sm.canRecord(), false);
  assert.strictEqual(sm.canSpeak(), false);

  // Feeding illegal events to IDLE
  const illegalEventsForIdle: DialogueEvent[] = [
    { type: 'TTS_COMPLETE' },
    { type: 'TRANSITION_COMPLETE' },
    { type: 'USER_SPEECH_STOP' },
    { type: 'EVALUATION_COMPLETE', isFinal: false },
    { type: 'BARGE_IN' },
    { type: 'LLM_RESPONSE_READY', text: 'Spurious' },
  ];

  for (const ev of illegalEventsForIdle) {
    sm.transition(ev);
    assert.strictEqual(sm.getState(), 'IDLE', `State must remain IDLE after illegal event ${ev.type}`);
    assert.strictEqual(sm.isMuted(), false);
    assert.strictEqual(sm.canRecord(), false);
  }

  // Legally transition IDLE -> AI_THINKING
  sm.transition({ type: 'START_SESSION' });
  assert.strictEqual(sm.getState(), 'AI_THINKING');
  assert.strictEqual(sm.isMuted(), true, 'Microphone must be muted while AI is thinking');

  // Feeding illegal events to AI_THINKING
  const illegalEventsForThinking: DialogueEvent[] = [
    { type: 'START_SESSION' },
    { type: 'TTS_COMPLETE' },
    { type: 'TRANSITION_COMPLETE' },
    { type: 'USER_SPEECH_STOP' },
    { type: 'EVALUATION_COMPLETE', isFinal: false },
    { type: 'BARGE_IN' },
  ];

  for (const ev of illegalEventsForThinking) {
    sm.transition(ev);
    assert.strictEqual(sm.getState(), 'AI_THINKING', `State must remain AI_THINKING after illegal event ${ev.type}`);
    assert.strictEqual(sm.isMuted(), true);
    assert.strictEqual(sm.canRecord(), false);
  }

  // Legally transition AI_THINKING -> AI_SPEAKING
  sm.transition({ type: 'LLM_RESPONSE_READY', text: 'Hello candidate' });
  assert.strictEqual(sm.getState(), 'AI_SPEAKING');
  assert.strictEqual(sm.isMuted(), true, 'Acoustic interlock: Microphone must be muted while AI is speaking');
  assert.strictEqual(sm.canRecord(), false);
  assert.strictEqual(sm.canSpeak(), true);

  // Feeding illegal events while AI is speaking (e.g. USER_SPEECH_STOP without barge-in)
  const illegalEventsForAiSpeaking: DialogueEvent[] = [
    { type: 'START_SESSION' },
    { type: 'TRANSITION_COMPLETE' },
    { type: 'USER_SPEECH_STOP' }, // User audio packet arrived or stop fired while AI speaking
    { type: 'EVALUATION_COMPLETE', isFinal: false },
    { type: 'LLM_RESPONSE_READY', text: 'Duplicate LLM' },
  ];

  for (const ev of illegalEventsForAiSpeaking) {
    sm.transition(ev);
    assert.strictEqual(
      sm.getState(),
      'AI_SPEAKING',
      `State must remain AI_SPEAKING after illegal event ${ev.type}`
    );
    assert.strictEqual(sm.isMuted(), true, 'Mic must remain muted against acoustic feedback');
    assert.strictEqual(sm.canRecord(), false);
    assert.strictEqual(sm.canSpeak(), true);
  }

  // Legally transition AI_SPEAKING -> USER_TRANSITION (TTS complete)
  sm.transition({ type: 'TTS_COMPLETE' });
  assert.strictEqual(sm.getState(), 'USER_TRANSITION');
  assert.strictEqual(sm.isMuted(), true, 'Mic must remain muted during deadband');
  assert.strictEqual(sm.canRecord(), false);

  // Illegal events during deadband
  const illegalEventsForTransition: DialogueEvent[] = [
    { type: 'START_SESSION' },
    { type: 'TTS_COMPLETE' },
    { type: 'USER_SPEECH_STOP' },
    { type: 'LLM_RESPONSE_READY', text: 'Too early' },
    { type: 'EVALUATION_COMPLETE' },
    { type: 'BARGE_IN' },
  ];

  for (const ev of illegalEventsForTransition) {
    sm.transition(ev);
    assert.strictEqual(
      sm.getState(),
      'USER_TRANSITION',
      `State must remain USER_TRANSITION during deadband after ${ev.type}`
    );
    assert.strictEqual(sm.isMuted(), true);
    assert.strictEqual(sm.canRecord(), false);
  }

  sm.dispose();
});

test('Partner SM Stress: Acoustic interlock deadband timing (250ms) and timer preemption', async () => {
  // Test Case A: Default timing (250ms)
  const sm250 = new DialogueStateMachine(); // default 250ms
  sm250.transition({ type: 'START_SESSION' });
  sm250.transition({ type: 'LLM_RESPONSE_READY', text: 'Testing timing' });
  sm250.transition({ type: 'TTS_COMPLETE' });

  // Right after TTS_COMPLETE
  assert.strictEqual(sm250.getState(), 'USER_TRANSITION');
  assert.strictEqual(sm250.isMuted(), true);
  assert.strictEqual(sm250.canRecord(), false);

  // At 100ms (< 250ms deadband), state MUST still be USER_TRANSITION
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(sm250.getState(), 'USER_TRANSITION', 'Deadband must hold at 100ms');
  assert.strictEqual(sm250.isMuted(), true);
  assert.strictEqual(sm250.canRecord(), false);

  // At 270ms (> 250ms deadband), state MUST have transitioned to USER_SPEAKING
  await new Promise((r) => setTimeout(r, 170));
  assert.strictEqual(sm250.getState(), 'USER_SPEAKING', 'Deadband must expire after 250ms');
  assert.strictEqual(sm250.isMuted(), false);
  assert.strictEqual(sm250.canRecord(), true);
  sm250.dispose();

  // Test Case B: Deadband preemption by RESET or END_SESSION before timer fires
  const smPreempt = new DialogueStateMachine({ echoGuardMs: 250 });
  smPreempt.transition({ type: 'START_SESSION' });
  smPreempt.transition({ type: 'LLM_RESPONSE_READY', text: 'Testing preemption' });
  smPreempt.transition({ type: 'TTS_COMPLETE' });
  assert.strictEqual(smPreempt.getState(), 'USER_TRANSITION');

  // Reset after 50ms (before 250ms fires)
  await new Promise((r) => setTimeout(r, 50));
  smPreempt.transition({ type: 'RESET' });
  assert.strictEqual(smPreempt.getState(), 'IDLE');

  // Wait past original 250ms to ensure stale timer did not flip state to USER_SPEAKING
  await new Promise((r) => setTimeout(r, 250));
  assert.strictEqual(smPreempt.getState(), 'IDLE', 'Timer must be cleared; cannot transition after RESET');
  smPreempt.dispose();
});

test('Partner SM Stress: Fuzz test random event sequence ensures invariant stability', () => {
  const sm = new DialogueStateMachine({ echoGuardMs: 10 });
  const possibleEvents: DialogueEvent[] = [
    { type: 'START_SESSION' },
    { type: 'LLM_RESPONSE_READY', text: 'Fuzz text' },
    { type: 'TTS_COMPLETE' },
    { type: 'TRANSITION_COMPLETE' },
    { type: 'USER_SPEECH_STOP' },
    { type: 'EVALUATION_COMPLETE', isFinal: false },
    { type: 'EVALUATION_COMPLETE', isFinal: true },
    { type: 'BARGE_IN' },
    { type: 'END_SESSION' },
    { type: 'RESET' },
  ];

  const validStates: DialogueState[] = [
    'IDLE',
    'AI_THINKING',
    'AI_SPEAKING',
    'USER_TRANSITION',
    'USER_SPEAKING',
    'TURN_PROCESSING',
    'SESSION_SUMMARY',
  ];

  // 1,000 random transitions
  for (let i = 0; i < 1000; i++) {
    const randomEvent = possibleEvents[Math.floor(Math.random() * possibleEvents.length)];
    const state = sm.transition(randomEvent);
    assert.ok(validStates.includes(state), `State ${state} must be a recognized DialogueState`);

    // Invariant: canRecord is TRUE only in USER_SPEAKING
    if (state === 'USER_SPEAKING') {
      assert.strictEqual(sm.canRecord(), true);
    } else {
      assert.strictEqual(sm.canRecord(), false);
    }

    // Invariant: isMuted is TRUE during AI_SPEAKING, USER_TRANSITION, and AI_THINKING
    if (state === 'AI_SPEAKING' || state === 'USER_TRANSITION' || state === 'AI_THINKING') {
      assert.strictEqual(sm.isMuted(), true);
    }

    // Invariant: canSpeak is TRUE only in AI_SPEAKING
    if (state === 'AI_SPEAKING') {
      assert.strictEqual(sm.canSpeak(), true);
    } else {
      assert.strictEqual(sm.canSpeak(), false);
    }
  }

  sm.dispose();
});

test('Partner JSON Parser Stress: Highly malformed LLM responses gracefully fall back', () => {
  const userText = 'I think about this every day.';

  const adversarialInputs: string[] = [
    '', // Empty
    '   \n\r\t   ', // Whitespace
    '{', // Unfinished
    '{"ai_speech_text": "Missing closing quote', // Unclosed quote
    'Random LLM hallucinated thoughts without JSON',
    '```json\n{"ai_speech_text": "Good day"}\n', // Missing closing fence
    '```\nJust code fence\n```',
    'null', // Primitive null
    '42', // Primitive number
    'true', // Primitive boolean
    '"just a string"', // Primitive string
    '[]', // Empty array
    '[{"ai_speech_text": "nested in array"}]', // Array of objects
    '{"unexpected_key": 999}', // Empty schema
    '{"ai_speech_text": null, "stage": null, "coaching_feedback": null}', // Null values
    '{"ai_speech_text": 12345, "stage": {}, "is_final_turn": "not-boolean"}', // Wrong types
    '{"coaching_feedback": "malformed string feedback"}', // Feedback as string
    '{"coaching_feedback": {"has_error": "yes", "turn_pacing_wpm": "invalid_number"}}', // Nested wrong types
    '<script>alert("xss")</script>', // Injection attempt
    '{"ai_speech_text": "<script>alert(1)</script>", "stage": "casual"}', // XSS in valid JSON
  ];

  for (const raw of adversarialInputs) {
    const res = cleanPartnerJsonResponse(raw, userText);

    // Verify structural contracts
    assert.ok(typeof res.ai_speech_text === 'string' && res.ai_speech_text.length > 0);
    assert.ok(typeof res.stage === 'string' && res.stage.length > 0);
    assert.strictEqual(typeof res.is_final_turn, 'boolean');
    assert.ok(res.coaching_feedback && typeof res.coaching_feedback === 'object');
    assert.strictEqual(typeof res.coaching_feedback.has_error, 'boolean');
    assert.strictEqual(typeof res.coaching_feedback.original, 'string');
    assert.strictEqual(typeof res.coaching_feedback.corrected, 'string');
    assert.strictEqual(typeof res.coaching_feedback.category, 'string');
  }
});

// ============================================================================
// SUITE 2: WHISPER WASM FALLBACK MECHANICS
// ============================================================================

test('Whisper Downsample Math: Output buffer length matches L_out = floor(L_in * 16000 / fs) +/- 1 across sample rates', () => {
  const sampleRates = [22050, 44100, 48000, 88200, 96000, 192000];
  const testLengths = [
    0, // 0-length boundary
    1,
    2,
    5,
    10,
    100,
    441,
    480,
    1000,
    1024,
    2048,
    4096,
    8000,
    16000,
    44100,
    48000,
    96000,
    123457, // Arbitrary prime length
  ];

  for (const fs of sampleRates) {
    for (const lin of testLengths) {
      const inputBuffer = new Float32Array(lin).fill(0.25);
      const outputBuffer = downsampleTo16kMono(inputBuffer, fs, 16000);

      if (lin === 0) {
        assert.strictEqual(outputBuffer.length, 0, `0 input samples at ${fs}Hz must yield 0 output samples`);
        continue;
      }

      const expectedExact = (lin * 16000) / fs;
      const expectedFloor = Math.floor(expectedExact);
      const diff = Math.abs(outputBuffer.length - expectedFloor);

      assert.ok(
        diff <= 1,
        `For fs=${fs}, Lin=${lin}: Lout=${outputBuffer.length} must match floor(${expectedFloor}) +/- 1 (diff: ${diff})`
      );

      // Verify no NaN or infinite values
      for (let i = 0; i < outputBuffer.length; i++) {
        assert.ok(!Number.isNaN(outputBuffer[i]), `Output sample ${i} must not be NaN`);
        assert.ok(Number.isFinite(outputBuffer[i]), `Output sample ${i} must be finite`);
      }

      // Verify DC signal preservation: 0.25 in -> ~0.25 out
      if (outputBuffer.length > 0) {
        assert.ok(
          Math.abs(outputBuffer[0] - 0.25) < 1e-4,
          `DC value should be preserved (got ${outputBuffer[0]})`
        );
      }
    }
  }
});

test('Whisper VAD Chunker Stress: Rapid speech bursts with short silences do not prematurely flush', () => {
  const chunks: Array<{ chunk: Float32Array; isFinal: boolean }> = [];
  const chunker = new VadAudioChunker({
    sampleRate: 16000,
    silenceRmsThreshold: 0.02,
    silenceDurationMs: 800,
    maxSpeechDurationMs: 3000,
    onChunkReady: (chunk, isFinal) => chunks.push({ chunk, isFinal }),
  });

  // 1. Burst 1: 200ms speech (3200 samples)
  chunker.feedSamples(new Float32Array(3200).fill(0.15));
  assert.strictEqual(chunks.length, 0);

  // 2. Short silence: 300ms (< 800ms threshold) (4800 samples)
  chunker.feedSamples(new Float32Array(4800).fill(0.001));
  assert.strictEqual(chunks.length, 0, 'Silence under 800ms must not trigger flush');

  // 3. Burst 2: 250ms speech (4000 samples) -> resets silence counter
  chunker.feedSamples(new Float32Array(4000).fill(0.18));
  assert.strictEqual(chunks.length, 0);

  // 4. Another short silence: 500ms (< 800ms) (8000 samples)
  chunker.feedSamples(new Float32Array(8000).fill(0.001));
  assert.strictEqual(chunks.length, 0, 'Cumulative non-consecutive silence must not trigger flush');

  // 5. Burst 3: 150ms speech (2400 samples) -> resets silence counter
  chunker.feedSamples(new Float32Array(2400).fill(0.12));
  assert.strictEqual(chunks.length, 0);

  // 6. Prolonged silence: 850ms (> 800ms threshold) (13600 samples)
  chunker.feedSamples(new Float32Array(13600).fill(0.001));

  // Now it must flush exactly once with isFinal=true
  assert.strictEqual(chunks.length, 1, 'Should flush exactly 1 chunk after 850ms silence');
  assert.strictEqual(chunks[0].isFinal, true);

  // Expected samples = 3200 + 4800 + 4000 + 8000 + 2400 + 13600 = 36000
  assert.strictEqual(chunks[0].chunk.length, 36000);
});

test('Whisper VAD Chunker Stress: Continuous speech flushes at exactly 3.0s threshold with isFinal=false', () => {
  const chunks: Array<{ chunk: Float32Array; isFinal: boolean }> = [];
  const chunker = new VadAudioChunker({
    sampleRate: 16000,
    maxSpeechDurationMs: 3000,
    onChunkReady: (chunk, isFinal) => chunks.push({ chunk, isFinal }),
  });

  // Feed 2.9 seconds of speech (46,400 samples) in 100ms blocks (1600 samples each)
  for (let i = 0; i < 29; i++) {
    chunker.feedSamples(new Float32Array(1600).fill(0.2));
  }
  assert.strictEqual(chunks.length, 0, 'Must not flush prior to 3.0s of continuous speech');

  // Feed 1 more block: reaching 3.0s (48,000 samples)
  chunker.feedSamples(new Float32Array(1600).fill(0.2));
  assert.strictEqual(chunks.length, 1, 'Must flush at exactly 3.0s');
  assert.strictEqual(chunks[0].isFinal, false, 'Interim chunk must have isFinal=false');
  assert.strictEqual(chunks[0].chunk.length, 48000);

  // Continue speaking for another 3.0s
  for (let i = 0; i < 30; i++) {
    chunker.feedSamples(new Float32Array(1600).fill(0.2));
  }
  assert.strictEqual(chunks.length, 2, 'Must flush second interim chunk at 6.0s');
  assert.strictEqual(chunks[1].isFinal, false);

  // Clear resets buffer cleanly
  chunker.clear();
  assert.strictEqual(chunker.getBufferedSampleCount(), 0);
});

test('Whisper VAD Chunker Stress: Prolonged silence without speech never triggers chunks', () => {
  const chunks: Array<{ chunk: Float32Array; isFinal: boolean }> = [];
  const chunker = new VadAudioChunker({
    sampleRate: 16000,
    silenceRmsThreshold: 0.02,
    onChunkReady: (chunk, isFinal) => chunks.push({ chunk, isFinal }),
  });

  // Feed 10 seconds of ambient silence
  for (let i = 0; i < 100; i++) {
    chunker.feedSamples(new Float32Array(1600).fill(0.005));
  }
  assert.strictEqual(chunks.length, 0, 'Ambient silence must not emit transcription chunks');
});

// ============================================================================
// SUITE 3: SAAS CONTAINER DEPENDENCY INJECTION & DYNAMIC OVERRIDES
// ============================================================================

test('SaaS DI Container: getServiceContainer() guarantees singleton instance and identity', () => {
  setServiceContainer(null); // Ensure fresh state

  const c1 = getServiceContainer();
  const c2 = getServiceContainer();

  assert.strictEqual(c1, c2, 'getServiceContainer() must return identical container singleton instance');
  assert.strictEqual(c1.storage, c2.storage, 'Storage service must be singleton identical');
  assert.strictEqual(c1.database, c2.database, 'Database adapter must be singleton identical');
  assert.strictEqual(c1.auth, c2.auth, 'Auth service must be singleton identical');
  assert.strictEqual(c1.utterances, c2.utterances, 'Utterance repo must be singleton identical');
  assert.strictEqual(c1.sessions, c2.sessions, 'Session repo must be singleton identical');
  assert.strictEqual(c1.srs, c2.srs, 'SRS repo must be singleton identical');

  // Verify zero-cloud default classes
  assert.ok(c1.storage instanceof LocalStorageService);
  assert.ok(c1.database instanceof SQLiteDatabaseAdapter);
  assert.ok(c1.auth instanceof LocalAuthService);
});

test('SaaS DI Container: Dynamic overrides of storage and auth services via setServiceContainer', async () => {
  setServiceContainer(null);
  const base = getServiceContainer();

  // 1. Create a custom mock storage service
  const uploadedKeys: string[] = [];
  const mockStorage: IStorageService = {
    async upload(data, options) {
      uploadedKeys.push(options.key);
      return { key: options.key, url: `/custom-storage/${options.key}`, size: data.length };
    },
    async getUrl(key) {
      return `/custom-storage/${key}`;
    },
    async getStream() {
      return null;
    },
    async delete() {
      return true;
    },
    async sweepOrphans() {
      return [];
    },
  };

  // 2. Create a custom mock auth service
  const mockAuth: IAuthService = {
    driver: 'local',
    async getSession() {
      return {
        userId: 'custom_mock_user_1',
        tenantId: 'custom_mock_tenant_1',
        role: 'admin',
      };
    },
    async requireSession() {
      return {
        userId: 'custom_mock_user_1',
        tenantId: 'custom_mock_tenant_1',
        role: 'admin',
      };
    },
  };

  // 3. Inject overridden container
  const overriddenContainer: ServiceContainer = {
    ...base,
    storage: mockStorage,
    auth: mockAuth,
  };

  setServiceContainer(overriddenContainer);

  const active = getServiceContainer();
  assert.strictEqual(active.storage, mockStorage, 'Active storage service must be the overridden instance');
  assert.strictEqual(active.auth, mockAuth, 'Active auth service must be the overridden instance');
  assert.strictEqual(active.database, base.database, 'Database adapter should remain untouched');

  // Test custom storage behavior
  const uploadRes = await active.storage.upload(Buffer.from('hello test'), { key: 'test_key_123' });
  assert.strictEqual(uploadRes.url, '/custom-storage/test_key_123');
  assert.strictEqual(uploadedKeys[0], 'test_key_123');

  // Test custom auth behavior
  const session = await active.auth.getSession();
  assert.strictEqual(session?.userId, 'custom_mock_user_1');
  assert.strictEqual(session?.role, 'admin');

  // Clean up
  setServiceContainer(null);
});

test('SaaS DI Container: createServiceContainer and env variables support all driver matrices', () => {
  // Test explicit config matrices
  const s3PostgresClerk = createServiceContainer({
    storageDriver: 's3',
    databaseDriver: 'postgres',
    authDriver: 'clerk',
  });
  assert.ok(s3PostgresClerk.storage instanceof S3StorageService);
  assert.ok(s3PostgresClerk.database instanceof PostgresDatabaseAdapter);
  assert.ok(s3PostgresClerk.auth instanceof ClerkAuthService);

  const localSqliteSupabase = createServiceContainer({
    storageDriver: 'local',
    databaseDriver: 'sqlite',
    authDriver: 'supabase',
  });
  assert.ok(localSqliteSupabase.storage instanceof LocalStorageService);
  assert.ok(localSqliteSupabase.database instanceof SQLiteDatabaseAdapter);
  assert.ok(localSqliteSupabase.auth instanceof SupabaseAuthService);

  // Test environment variable driven initialization
  const origStorage = process.env.STORAGE_DRIVER;
  const origDb = process.env.DATABASE_DRIVER;
  const origAuth = process.env.AUTH_DRIVER;

  try {
    process.env.STORAGE_DRIVER = 'r2'; // should map to S3StorageService
    process.env.DATABASE_DRIVER = 'postgres';
    process.env.AUTH_DRIVER = 'supabase';

    setServiceContainer(null);
    const envContainer = getServiceContainer();
    assert.ok(envContainer.storage instanceof S3StorageService);
    assert.ok(envContainer.database instanceof PostgresDatabaseAdapter);
    assert.ok(envContainer.auth instanceof SupabaseAuthService);
  } finally {
    if (origStorage) process.env.STORAGE_DRIVER = origStorage; else delete process.env.STORAGE_DRIVER;
    if (origDb) process.env.DATABASE_DRIVER = origDb; else delete process.env.DATABASE_DRIVER;
    if (origAuth) process.env.AUTH_DRIVER = origAuth; else delete process.env.AUTH_DRIVER;
    setServiceContainer(null);
  }
});
