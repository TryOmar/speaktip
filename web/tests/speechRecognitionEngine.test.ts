import { test } from 'node:test';
import assert from 'node:assert';
import { MockSpeechRecognitionInstance } from './mockSpeechRecognition';
import {
  SpeechRecognitionEngine,
  findClauseBoundary,
  type SpeechRecognitionLike,
} from '../src/lib/audio/speechRecognitionEngine';

test('Clause Boundary Detection: does not chop continuous speech under 45 words', () => {
  const text = 'I went to the store and then I bought some fruit and we continued talking for a while';
  const boundary = findClauseBoundary(text);
  assert.strictEqual(boundary, null, 'Continuous speech under 45 words must not be chopped');
});

test('Clause Boundary Detection: finds clean conjunction marker on long run-on speech', () => {
  // 68 words with clean conjunction boundary at word 19 ('and then')
  const text =
    'I am speaking continuously about my favorite subjects in artificial intelligence and technology and speech recognition and modern audio engines and then we can explore how high performance neural language models provide instant accurate corrections on grammar vocabulary and natural English pronunciation without any annoying delay or false interruptions and we can observe how students steadily gain real speaking confidence';
  const boundary = findClauseBoundary(text);
  assert.ok(boundary !== null);
  assert.ok(boundary!.wordCount >= 15);
});

test('Clause Boundary Detection: avoids splitting on dangling tail phrases', () => {
  // Leading phrase ends with dangling preposition 'than'
  const text =
    'I am speaking continuously for more than and then we have to make sure that the sentence does not get cut off inappropriately while the user is actively talking';
  const boundary = findClauseBoundary(text, 20);
  if (boundary) {
    const leadingWords = text.trim().split(/\s+/).slice(0, boundary.wordCount).join(' ');
    assert.strictEqual(/than$/i.test(leadingWords), false);
  }
});

test('Multi-Session Cursor Reset: emits words across auto-restarts without data loss (Bug #1)', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    getRecordingOffsetMs: () => 1000,
    restartDebounceMs: 10,
  });

  // 1. User starts engine
  engine.start();
  mockInstance.simulateStart();
  assert.strictEqual(engine.getPhase(), 'live');

  // 2. User speaks 12 words in Session 1
  mockInstance.simulateResult([
    {
      transcript: 'One two three four five six seven eight nine ten eleven twelve.',
      isFinal: true,
    },
  ]);

  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(
    emittedUtterances[0],
    'One two three four five six seven eight nine ten eleven twelve.'
  );

  // 3. Session 1 ends (browser silence or timeout)
  mockInstance.simulateEnd();

  // Wait for auto-restart debounce (10ms in test)
  await new Promise((resolve) => setTimeout(resolve, 30));

  // 4. Session 2 starts (fresh browser results starting at index 0)
  mockInstance.simulateStart();
  assert.strictEqual(engine.getPhase(), 'live');

  // 5. User speaks 4 words in Session 2
  mockInstance.simulateResult([
    {
      transcript: 'This is session two.',
      isFinal: true,
    },
  ]);

  // Bug #1 check: In old code, 4 words would be sliced away because cursor was 12!
  // In fixed code, Session 2 emits all 4 words immediately!
  assert.strictEqual(emittedUtterances.length, 2);
  assert.strictEqual(emittedUtterances[1], 'This is session two.');

  engine.stop();
});

test('Long Silence Survival: never calls abort() during quiet pauses (Bug #2)', async () => {
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: () => {},
    restartDebounceMs: 10,
  });

  engine.start();
  mockInstance.simulateStart();
  assert.strictEqual(engine.getPhase(), 'live');

  // Simulate passing 20 seconds of silence without speech
  // Old code had a 15s watchdog that called recognition.abort()!
  engine.tickLivenessCheck(Date.now() + 20000);

  // Verify abort() was NEVER called
  assert.strictEqual(mockInstance.abortCallCount, 0);
  assert.strictEqual(engine.getPhase(), 'live');

  // If browser naturally fires onend after silence:
  mockInstance.simulateEnd();
  assert.strictEqual(engine.getPhase(), 'recovering');

  await new Promise((resolve) => setTimeout(resolve, 30));
  mockInstance.simulateStart();
  assert.strictEqual(engine.getPhase(), 'live');

  engine.stop();
});

test('850ms Pause Clause Flush: emits clause on silence without duplicate words on subsequent isFinal', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    getRecordingOffsetMs: () => 2000,
    silenceFlushMs: 50, // Shortened for test
    restartDebounceMs: 10,
  });

  engine.start();
  mockInstance.simulateStart();

  // User speaks 8 words as interim (non-final)
  mockInstance.simulateResult([
    {
      transcript: 'I was thinking about going to the market',
      isFinal: false,
    },
  ]);

  // Not emitted yet immediately
  assert.strictEqual(emittedUtterances.length, 0);
  assert.strictEqual(engine.getDraftText(), 'I was thinking about going to the market');

  // Wait for 50ms silence flush timer
  await new Promise((resolve) => setTimeout(resolve, 80));

  // Should now be emitted via silence flush!
  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(
    emittedUtterances[0],
    'I was thinking about going to the market'
  );

  // Browser later confirms same result as isFinal: true
  mockInstance.simulateResult([
    {
      transcript: 'I was thinking about going to the market',
      isFinal: true,
    },
  ]);

  // MUST NOT duplicate! emittedUtterances.length must still be 1!
  assert.strictEqual(emittedUtterances.length, 1);

  engine.stop();
});

test('Error Transitions & Graceful Degradation: handles not-allowed, network, and audio-capture', async () => {
  let fallbackInvoked = false;
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: () => {},
    onAudioCaptureContention: () => {
      fallbackInvoked = true;
    },
    restartDebounceMs: 10,
    maxConsecutiveErrors: 2,
  });

  // Test 1: not-allowed blocks immediately
  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateError('not-allowed');

  assert.strictEqual(engine.getPhase(), 'blocked');
  assert.ok(engine.getErrorMessage()?.includes('Microphone access was denied'));

  // Test 2: audio-capture invokes fallback callback and retries
  engine.reset();
  fallbackInvoked = false;
  engine.start();
  mockInstance.simulateStart();

  mockInstance.simulateError('audio-capture');
  assert.strictEqual(fallbackInvoked, true);
  assert.strictEqual(engine.getPhase(), 'recovering');

  // Test 3: network error retries with backoff up to limit, then blocks
  engine.reset();
  engine.start();
  mockInstance.simulateStart();

  mockInstance.simulateError('network');
  assert.strictEqual(engine.getPhase(), 'recovering');

  // Second failure hits limit (maxConsecutiveErrors = 2)
  mockInstance.simulateError('network');
  assert.strictEqual(engine.getPhase(), 'blocked');
  assert.ok(engine.getErrorMessage()?.includes('Network connection to speech service failed'));
});

test('Extended Multi-Hour Silence Survival: survives repeated natural browser onend restarts', async () => {
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: () => {},
    restartDebounceMs: 5,
  });

  engine.start();
  mockInstance.simulateStart();

  // Simulate 10 consecutive browser silence timeouts (e.g. over 1 hour)
  for (let i = 0; i < 10; i++) {
    mockInstance.simulateEnd();
    assert.strictEqual(engine.getPhase(), 'recovering');
    await new Promise((resolve) => setTimeout(resolve, 15));
    mockInstance.simulateStart();
    assert.strictEqual(engine.getPhase(), 'live');
  }

  // Engine must never have called abort()
  assert.strictEqual(mockInstance.abortCallCount, 0);
  assert.strictEqual(engine.getPhase(), 'live');

  engine.stop();
});

test('Incremental resultIndex & Long Session Performance: processes 500+ sequential results with O(new results) efficiency', () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    restartDebounceMs: 10,
  });

  engine.start();
  mockInstance.simulateStart();

  const startTime = Date.now();

  // Simulate 500 incremental recognition results
  for (let i = 0; i < 500; i++) {
    mockInstance.simulateResult(
      [
        {
          transcript: `Sentence number ${i} is now completed.`,
          isFinal: true,
        },
      ],
      i // resultIndex advancing incrementally
    );
  }

  const durationMs = Date.now() - startTime;

  assert.strictEqual(emittedUtterances.length, 500);
  assert.strictEqual(emittedUtterances[0], 'Sentence number 0 is now completed.');
  assert.strictEqual(emittedUtterances[499], 'Sentence number 499 is now completed.');

  // High performance: 500 events processed in under 500ms (<1ms per event)
  assert.ok(
    durationMs < 500,
    `Expected 500 results to process in <500ms, took ${durationMs}ms`
  );

  engine.stop();
});
