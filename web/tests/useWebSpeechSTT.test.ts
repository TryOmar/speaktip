import { test } from 'node:test';
import assert from 'node:assert';
import { MockSpeechRecognitionInstance } from './mockSpeechRecognition';
import {
  SpeechRecognitionEngine,
  wordsOf,
  isDanglingTail,
  DANGLING_TAIL_WORDS,
  type SpeechRecognitionLike,
} from '../src/lib/audio/speechRecognitionEngine';

/**
 * Tests for Smart Sentence Segmentation and Cold-Start Watchdog
 * Covering Live QA failure scenarios:
 * - Test A: Continuous 43-word sentence with zero pauses stays in draft until finalized (no chopping)
 * - Test B: Short 2-3 word opening fragments ('every single' / 'even if we') merge with continuation
 * - Test C: Incomplete clause ending on dangling tail word ('more than') does NOT flush at Tier 1 pause
 * - Test D: Cold-start deaf session (onaudiostart never fires) auto-heals with fresh instance
 * - Test D2: Cold-start audio-energy cross-check auto-heals deaf STT
 */

test('Test A (No Fragmentation on Continuous 43-Word Speech): streams words in draft, emits once on final', async () => {
  const emittedUtterances: string[] = [];
  const draftHistory: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const fullSentence =
    'I am speaking continuously for more than 10 seconds without taking a long break to verify that the speech recognition engine streams every single word into the live draft card in real time and keeps the newest word visible at the very end of the state bar without cutting me off mid sentence.';
  const allWords = wordsOf(fullSentence);

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    onDraftChange: (draft) => {
      draftHistory.push(draft);
    },
    tier1SilenceFlushMs: 1350,
    tier2SilenceFlushMs: 2200,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // Feed 15 sequential interim onresult events
  const steps = 15;
  for (let i = 1; i <= steps; i++) {
    const wordCount = Math.min(allWords.length, Math.ceil((i * allWords.length) / steps));
    const partial = allWords.slice(0, wordCount).join(' ');

    mockInstance.simulateResult([{ transcript: partial, isFinal: false }]);

    // Crucial check: While the user speaks continuously, zero premature sentence chunks are committed!
    assert.strictEqual(
      emittedUtterances.length,
      0,
      `Step ${i} (${wordCount} words) must not emit a premature committed sentence card`
    );
  }

  // Verify interim draft text updated smoothly
  assert.ok(draftHistory.length >= steps, 'Draft updates should be emitted across interim steps');
  assert.strictEqual(engine.getDraftText(), fullSentence);

  // Now the browser finalizes the utterance
  mockInstance.simulateResult([{ transcript: fullSentence, isFinal: true }]);

  // Assert onFinalUtterance is called EXACTLY ONCE with the complete 43-word sentence (not 6 fragments!)
  assert.strictEqual(
    emittedUtterances.length,
    1,
    'Expected exactly 1 complete sentence emission, got chopped fragments'
  );
  assert.strictEqual(emittedUtterances[0], fullSentence);

  engine.stop();
});

test('Test B (Short Opening Fragment Merge): "every single" merges with next words', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    tier1SilenceFlushMs: 1350,
    tier2SilenceFlushMs: 2200,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // 1. Browser marks tiny 2-word fragment "every single" as isFinal
  mockInstance.simulateResult([
    {
      transcript: 'every single',
      isFinal: true,
    },
  ]);

  // Assert: "every single" is held in pending session buffer, NOT emitted as a standalone 2-word card
  assert.strictEqual(
    emittedUtterances.length,
    0,
    '2-word fragment "every single" must not be emitted as a standalone sentence'
  );
  assert.strictEqual(engine.getDraftText(), 'every single');

  // 2. 400ms later, continuation arrives: "word should appear on screen immediately."
  await new Promise((resolve) => setTimeout(resolve, 40));

  mockInstance.simulateResult([
    { transcript: 'word should appear on screen immediately.', isFinal: true },
  ]);

  // Assert: "every single" merged into the full complete sentence
  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(
    emittedUtterances[0],
    'every single word should appear on screen immediately.'
  );

  engine.stop();
});

test('Test B2 (Short Opening Fragment Merge): "even if we" 3-word prefix merges with continuation', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    tier1SilenceFlushMs: 1350,
    tier2SilenceFlushMs: 2200,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // "even if we" (3 words, ends with "we" which is a dangling tail)
  mockInstance.simulateResult([
    {
      transcript: 'even if we',
      isFinal: true,
    },
  ]);

  assert.strictEqual(emittedUtterances.length, 0);
  assert.strictEqual(engine.getDraftText(), 'even if we');

  // Continuation arrives
  mockInstance.simulateResult([
    { transcript: 'leave this device on the table.', isFinal: true },
  ]);

  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(
    emittedUtterances[0],
    'even if we leave this device on the table.'
  );

  engine.stop();
});

test('Test C (Dangling Tail Protection): pauses on dangling word "than" do NOT flush at Tier 1 pause', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    tier1SilenceFlushMs: 50,
    tier2SilenceFlushMs: 130,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // User says interim ending with dangling preposition/conjunction "than"
  mockInstance.simulateResult([
    {
      transcript: 'i am speaking continuously for more than',
      isFinal: false,
    },
  ]);

  assert.strictEqual(emittedUtterances.length, 0);

  // Wait 70ms past Tier 1 (50ms)
  await new Promise((resolve) => setTimeout(resolve, 70));

  // Assert: Tier 1 silence timer REFUSES to flush because "than" is dangling!
  assert.strictEqual(
    emittedUtterances.length,
    0,
    'Tier 1 must not flush clause ending on dangling tail word "than"'
  );

  // Now wait remaining 80ms for Tier 2 full-stop timeout (130ms total)
  await new Promise((resolve) => setTimeout(resolve, 80));

  // Assert: Full stop pause now flushes remaining buffer
  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(
    emittedUtterances[0],
    'i am speaking continuously for more than'
  );

  engine.stop();
});

test('Test D (Cold-Start Deaf Session Auto-Heal): onaudiostart timeout auto-recovers with fresh instance', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    coldStartTimeoutMs: 40,
    restartDebounceMs: 10,
  });

  // User starts STT
  engine.start();
  assert.strictEqual(instances.length, 1);
  const instance1 = instances[0];

  // onstart fires (UI enters live), but onaudiostart NEVER fires (cold start deaf bug)
  instance1.simulateStart();
  assert.strictEqual(engine.getPhase(), 'live');

  // Wait for 40ms coldStartTimeout + 20ms restart debounce
  await new Promise((resolve) => setTimeout(resolve, 70));

  // Assert: instance1 was cleanly aborted and engine auto-healed with fresh instance
  assert.strictEqual(instance1.abortCallCount, 1);
  assert.ok(
    instances.length >= 2,
    `Expected at least 2 instances created during auto-heal, got ${instances.length}`
  );

  const instance2 = instances[instances.length - 1];
  assert.strictEqual(instance2.startCallCount, 1);

  // Fresh instance starts cleanly and receives audio hardware pipe
  instance2.simulateStart();
  instance2.simulateAudioStart();
  assert.strictEqual(engine.getPhase(), 'live');

  engine.stop();
});

test('Test D2 (Voice-Energy vs. Deaf STT Cross-Check): audio energy with 0 STT results triggers auto-heal', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    coldStartTimeoutMs: 500,
    voiceEnergyTimeoutMs: 40,
    restartDebounceMs: 10,
  });

  engine.start();
  assert.strictEqual(instances.length, 1);
  const instance1 = instances[0];

  instance1.simulateStart();
  instance1.simulateAudioStart();

  // User is audibly speaking (voice energy active), but STT is deaf (zero onresult)
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 55));
  engine.notifyVoiceActivity(true);

  // Wait for 10ms restart debounce to instantiate instance 2
  await new Promise((resolve) => setTimeout(resolve, 25));

  // Assert: instance1 aborted and fresh instance created
  assert.strictEqual(instance1.abortCallCount, 1);
  assert.ok(instances.length >= 2, `Expected at least 2 instances, got ${instances.length}`);

  engine.stop();
});

test('DANGLING_TAIL_WORDS: validates preposition, conjunction, and modifier members', () => {
  assert.ok(DANGLING_TAIL_WORDS.has('than'));
  assert.ok(DANGLING_TAIL_WORDS.has('and'));
  assert.ok(DANGLING_TAIL_WORDS.has('single'));
  assert.ok(DANGLING_TAIL_WORDS.has('cutting'));
  assert.ok(DANGLING_TAIL_WORDS.has('we'));
  assert.ok(DANGLING_TAIL_WORDS.has('the'));
  assert.ok(DANGLING_TAIL_WORDS.has('without'));

  assert.strictEqual(isDanglingTail('more than'), true);
  assert.strictEqual(isDanglingTail('every single'), true);
  assert.strictEqual(isDanglingTail('without cutting'), true);
  assert.strictEqual(isDanglingTail('even if we'), true);
  assert.strictEqual(isDanglingTail('complete sentence.'), false);
  assert.strictEqual(isDanglingTail('Testing mic one two three'), false);
});

test('Test A2 (Unpunctuated isFinal Chunks Never Chop Mid-Speech): merges until terminal period', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    tier1SilenceFlushMs: 1350,
    tier2SilenceFlushMs: 2200,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // Chunk 1: Browser emits isFinal: true for 13 words WITHOUT terminal period
  mockInstance.simulateResult([
    {
      transcript:
        'I am speaking continuously for more than 10 seconds without taking a long break',
      isFinal: true,
    },
  ]);
  assert.strictEqual(
    emittedUtterances.length,
    0,
    'Unpunctuated finalized chunk must stay in draft during continuous speech'
  );

  // Chunk 2: Browser emits isFinal: true for next 18 words WITHOUT terminal period
  mockInstance.simulateResult([
    {
      transcript:
        'to verify that the speech recognition engine streams every single word into the live draft card in real time',
      isFinal: true,
    },
  ]);
  assert.strictEqual(
    emittedUtterances.length,
    0,
    'Second unpunctuated finalized chunk must stay in draft'
  );

  // Chunk 3: Browser emits isFinal: true for remaining words WITH terminal period
  mockInstance.simulateResult([
    {
      transcript:
        'and keeps the newest word visible at the very end of the state bar without cutting me off mid sentence.',
      isFinal: true,
    },
  ]);

  // Assert: Emitted EXACTLY ONCE with all 43 words merged!
  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(
    emittedUtterances[0],
    'I am speaking continuously for more than 10 seconds without taking a long break to verify that the speech recognition engine streams every single word into the live draft card in real time and keeps the newest word visible at the very end of the state bar without cutting me off mid sentence.'
  );

  engine.stop();
});

test('Test E (Soft Max Length Escape Hatch): splits 45+ continuous words at clean clause boundary', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    runOnMinWords: 45,
    tier1SilenceFlushMs: 1350,
    tier2SilenceFlushMs: 2200,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // 48 words of continuous speech without punctuation, with clean conjunction 'and then' at word 19
  const longRunOn =
    'I am speaking continuously about my favorite subjects in artificial intelligence and technology and speech recognition and modern audio engines and then we can explore how high performance neural language models provide instant accurate corrections on grammar vocabulary and natural English pronunciation without any annoying delay or false interruptions';

  mockInstance.simulateResult([{ transcript: longRunOn, isFinal: false }]);

  // Assert: Triggered escape hatch split at clean boundary
  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(
    emittedUtterances[0],
    'I am speaking continuously about my favorite subjects in artificial intelligence and technology and speech recognition'
  );

  // Assert draft text contains the remaining uncommitted tail
  assert.strictEqual(
    engine.getDraftText(),
    'and modern audio engines and then we can explore how high performance neural language models provide instant accurate corrections on grammar vocabulary and natural English pronunciation without any annoying delay or false interruptions'
  );

  engine.stop();
});

test('Test F (Sentence Ending in Preposition with Terminal Punctuation): emits immediately', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    tier1SilenceFlushMs: 1350,
    tier2SilenceFlushMs: 2200,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // 'What are you looking for?' (5 words, terminal '?', ends in preposition 'for')
  mockInstance.simulateResult([
    {
      transcript: 'What are you looking for?',
      isFinal: true,
    },
  ]);

  // Assert: Emits immediately because it has terminal punctuation and is not a strict dangling tail!
  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(emittedUtterances[0], 'What are you looking for?');

  engine.stop();
});

test('Test G (Short Command Silence Flush): Tier 1 flushes >= 5 words, Tier 2 flushes short commands', async () => {
  const emittedUtterances: string[] = [];
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: (text) => {
      emittedUtterances.push(text);
    },
    tier1SilenceFlushMs: 30,
    tier2SilenceFlushMs: 80,
  });

  engine.start();
  mockInstance.simulateStart();
  mockInstance.simulateAudioStart();

  // 1. User says 2-word command 'Testing mic' (no punctuation)
  mockInstance.simulateResult([
    {
      transcript: 'Testing mic',
      isFinal: false,
    },
  ]);

  // Wait 40ms past Tier 1 (30ms). Tier 1 ignores 2-word phrase!
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.strictEqual(emittedUtterances.length, 0);

  // Wait remaining 45ms for Tier 2 (80ms). Tier 2 commits cleanly!
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.strictEqual(emittedUtterances.length, 1);
  assert.strictEqual(emittedUtterances[0], 'Testing mic');

  engine.stop();
});

test('Test D3 (Voice-Activity Hangover): intermittent speech pauses under 500ms do not cancel auto-heal', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    coldStartTimeoutMs: 500,
    voiceEnergyTimeoutMs: 60,
    restartDebounceMs: 10,
  });

  engine.start();
  const instance1 = instances[0];
  instance1.simulateStart();
  instance1.simulateAudioStart();

  // Frame 1: User speaks
  engine.notifyVoiceActivity(true);

  // Frame 2: 20ms brief consonant dip (isSpeaking: false)
  await new Promise((resolve) => setTimeout(resolve, 20));
  engine.notifyVoiceActivity(false);

  // Frame 3: Speech resumes after brief dip
  await new Promise((resolve) => setTimeout(resolve, 50));
  engine.notifyVoiceActivity(true);

  // Wait for 10ms restart debounce
  await new Promise((resolve) => setTimeout(resolve, 25));

  // Assert: auto-heal succeeded despite the brief dip because of the 500ms hangover window!
  assert.strictEqual(instance1.abortCallCount, 1);
  assert.ok(instances.length >= 2);

  engine.stop();
});


test('SpeechRecognitionEngine: resets hasRetriedAudioCapture on session restart', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    restartDebounceMs: 10,
  });

  // Session 1: encounters audio-capture error once, retries, then recovers
  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateError('audio-capture');

  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(instances.length >= 2, 'Should retry on first audio-capture error');

  // Pipe starts successfully
  const inst2 = instances[1];
  inst2.simulateStart();
  inst2.simulateAudioStart();
  assert.strictEqual(engine.getPhase(), 'live');

  // Stop session
  engine.stop();
  assert.strictEqual(engine.getPhase(), 'idle');

  // Session 2: User starts mic again; audio-capture error should be eligible for retry again
  engine.start();
  const inst3 = instances[instances.length - 1];
  inst3.simulateStart();
  inst3.simulateError('audio-capture');

  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.ok(
    instances.length >= 4,
    'Should retry audio-capture again on new session rather than immediately blocking'
  );

  engine.stop();
});


test('SpeechRecognitionEngine: onAudioStarted fires only on real audio hardware capture, not premature onstart', () => {
  let audioStartedCount = 0;
  const mockInstance = new MockSpeechRecognitionInstance();

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => mockInstance as unknown as SpeechRecognitionLike,
    onFinalUtterance: () => {},
    onAudioStarted: () => {
      audioStartedCount++;
    },
  });

  engine.start();

  // 1. Software recognition session starts (onstart)
  mockInstance.simulateStart();

  // Phase is live for UI, but audioStarted must NOT fire yet to prevent hardware device contention!
  assert.strictEqual(engine.getPhase(), 'live');
  assert.strictEqual(audioStartedCount, 0, 'onAudioStarted must NOT fire on software onstart');

  // 2. Hardware audio capture endpoint begins (onaudiostart)
  mockInstance.simulateAudioStart();
  assert.strictEqual(audioStartedCount, 1, 'onAudioStarted must fire when onaudiostart arrives');

  engine.stop();
});

test('Idle Session Rolling: triggers after idleRollTimeoutMs of silence while quiescent', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 50,
    restartDebounceMs: 10,
  });

  engine.start();
  assert.strictEqual(instances.length, 1);
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  assert.strictEqual(engine.getPhase(), 'live');
  assert.strictEqual(engine.isQuiescent(), true);

  // Wait past 50ms idleRollTimeout + 15ms restart
  await new Promise((resolve) => setTimeout(resolve, 80));

  // Old instance aborted and fresh instance created
  assert.strictEqual(inst1.abortCallCount, 1);
  assert.ok(instances.length >= 2, 'Expected fresh instance created via proactive idle roll');
  const inst2 = instances[1];
  assert.strictEqual(inst2.startCallCount, 1);

  engine.stop();
});

test('Idle Session Rolling: strictly suppressed when draftText contains words', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 50,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Feed interim words into draft
  inst1.simulateResult([{ transcript: 'this pending draft is unfinalized', isFinal: false }]);
  assert.strictEqual(engine.getDraftText(), 'this pending draft is unfinalized');
  assert.strictEqual(engine.isQuiescent(), false);

  // Wait 80ms past 50ms idleRollTimeout
  await new Promise((resolve) => setTimeout(resolve, 80));

  // Assert: Rolling strictly suppressed while draftText has words!
  assert.strictEqual(inst1.abortCallCount, 0, 'Rolling must not execute when draftText has words');
  assert.strictEqual(instances.length, 1);

  // Finalize text so draft clears
  inst1.simulateResult([{ transcript: 'this pending draft is finalized.', isFinal: true }]);
  assert.strictEqual(engine.getDraftText(), '');
  assert.strictEqual(engine.isQuiescent(), true);

  // Wait 80ms for idle roll under clean quiescence
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.strictEqual(inst1.abortCallCount, 1, 'Rolling triggers once draftText is quiescent');
  assert.ok(instances.length >= 2);

  engine.stop();
});

test('Idle Session Rolling: strictly suppressed when isVoiceActive is true', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 50,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // User is making sound
  engine.notifyVoiceActivity(true);
  assert.strictEqual(engine.getIsVoiceActive(), true);
  assert.strictEqual(engine.isQuiescent(), false);

  // Wait 80ms past 50ms idleRollTimeout
  await new Promise((resolve) => setTimeout(resolve, 80));

  // Assert: Rolling strictly suppressed while voice is active
  assert.strictEqual(inst1.abortCallCount, 0, 'Rolling must not execute while isVoiceActive is true');
  assert.strictEqual(instances.length, 1);

  // Voice activity ends
  engine.notifyVoiceActivity(false);
  assert.strictEqual(engine.getIsVoiceActive(), false);

  // Wait 80ms for quiescent idle roll
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.strictEqual(inst1.abortCallCount, 1, 'Rolling triggers once voice activity stops');
  assert.ok(instances.length >= 2);

  engine.stop();
});

test('Idle Session Rolling: strictly suppressed when clause timer is pending', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 40,
    tier1SilenceFlushMs: 120,
    tier2SilenceFlushMs: 250,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Arm clause timer with interim words
  inst1.simulateResult([{ transcript: 'Testing mic for a moment', isFinal: false }]);

  // Wait 60ms (past 40ms idleRollTimeout, but before 120ms clause timer)
  await new Promise((resolve) => setTimeout(resolve, 60));

  // Assert: suppressed because clause timer is pending
  assert.strictEqual(inst1.abortCallCount, 0, 'Rolling must not execute while clause timer is pending');
  assert.strictEqual(instances.length, 1);

  engine.stop();
});

test('Lifelong Deaf Transcriber Auto-Heal: sustained voice energy triggers auto-recovery lifelong at any point', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    coldStartTimeoutMs: 500,
    deafVoiceTimeoutMs: 40,
    recoveryCooldownMs: 50,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Simulate established session with 10 previous results (proves sessionResultCount lockout removed)
  for (let i = 0; i < 10; i++) {
    inst1.simulateResult([{ transcript: `Sentence ${i}.`, isFinal: true }]);
  }

  // First deaf recovery
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 55));
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.strictEqual(inst1.abortCallCount, 1);
  assert.ok(instances.length >= 2, 'First auto-heal succeeded despite previous results');

  const inst2 = instances[1];
  inst2.simulateStart();
  inst2.simulateAudioStart();

  // Emit another result on inst2
  inst2.simulateResult([{ transcript: 'Continuation sentence.', isFinal: true }]);

  // Wait past 50ms cooldown
  await new Promise((resolve) => setTimeout(resolve, 60));

  // Second deaf recovery (proves hasAutoHealedDeafSession lockout removed)
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 55));
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.strictEqual(inst2.abortCallCount, 1);
  assert.ok(instances.length >= 3, 'Second auto-heal succeeded lifelong without lockout');

  engine.stop();
});

test('Lifelong Deaf Transcriber Auto-Heal: respects recoveryCooldownMs to prevent rapid cycling', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    deafVoiceTimeoutMs: 30,
    recoveryCooldownMs: 150,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Initial deaf recovery
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 45));
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.strictEqual(inst1.abortCallCount, 1);
  assert.strictEqual(instances.length, 2);

  const inst2 = instances[1];
  inst2.simulateStart();
  inst2.simulateAudioStart();

  // Voice active immediately within 150ms cooldown
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 45));
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Assert: inst2 was NOT aborted because cooldown (150ms) is active!
  assert.strictEqual(inst2.abortCallCount, 0, 'Auto-recovery must be suppressed during cooldown window');
  assert.strictEqual(instances.length, 2);

  // Wait out remaining cooldown
  await new Promise((resolve) => setTimeout(resolve, 120));

  // Voice active again past cooldown
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 45));
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Assert: triggers now that cooldown elapsed
  assert.strictEqual(inst2.abortCallCount, 1, 'Auto-recovery executes once cooldown has elapsed');
  assert.strictEqual(instances.length, 3);

  engine.stop();
});

test('Clean Instance Re-creation: recovery and restart paths discard dead instances without InvalidStateError', async () => {
  class StrictChromiumMockRecognition extends MockSpeechRecognitionInstance {
    private hasStartedOnce = false;
    override start() {
      if (this.hasStartedOnce) {
        const err = new Error(
          "Failed to execute 'start' on 'SpeechRecognition': recognition has already started."
        );
        err.name = 'InvalidStateError';
        throw err;
      }
      this.hasStartedOnce = true;
      super.start();
    }
  }

  const instances: StrictChromiumMockRecognition[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new StrictChromiumMockRecognition();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    restartDebounceMs: 10,
  });

  // 1. Initial start
  engine.start();
  assert.strictEqual(instances.length, 1);
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();
  assert.strictEqual(engine.getPhase(), 'live');

  // 2. Simulate natural session end
  inst1.simulateEnd();
  assert.strictEqual(engine.getPhase(), 'recovering');

  await new Promise((resolve) => setTimeout(resolve, 25));

  // Engine must construct fresh instance 2 without calling start() on instance 1 (which throws InvalidStateError)
  assert.strictEqual(instances.length, 2, 'Engine must create fresh instance on onend restart');
  const inst2 = instances[1];
  assert.strictEqual(inst2.startCallCount, 1);

  inst2.simulateStart();
  inst2.simulateAudioStart();
  assert.strictEqual(engine.getPhase(), 'live');

  // 3. Simulate recoverFreshInstance
  engine.recoverFreshInstance('manual-test');
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.strictEqual(instances.length, 3, 'Engine must create fresh instance on recoverFreshInstance');
  const inst3 = instances[2];
  assert.strictEqual(inst3.startCallCount, 1);
  inst3.simulateStart();
  assert.strictEqual(engine.getPhase(), 'live');

  engine.stop();
});

test('Idle Session Rolling: periodic notifyVoiceActivity(false) polling during continuous silence does not prevent rolling', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 50,
    restartDebounceMs: 10,
  });

  engine.start();
  assert.strictEqual(instances.length, 1);
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Simulate 16 FPS audio energy monitor calling notifyVoiceActivity(false) repeatedly during silence
  const interval = setInterval(() => {
    engine.notifyVoiceActivity(false);
  }, 10);

  // Wait 80ms past 50ms idleRollTimeout
  await new Promise((resolve) => setTimeout(resolve, 80));
  clearInterval(interval);

  // Assert: inst1 was aborted and instance rolled despite continuous false polling ticks
  assert.strictEqual(inst1.abortCallCount, 1, 'Periodic polling must not constantly postpone idle roll timer');
  assert.ok(instances.length >= 2, 'Fresh instance created via idle roll');

  engine.stop();
});

test('Lifelong Deaf Auto-Heal: voice onset after silence pause does not trigger instant deaf abort on first syllable', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    deafVoiceTimeoutMs: 50,
    recoveryCooldownMs: 100,
    restartDebounceMs: 10,
    idleRollTimeoutMs: 5000,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Burst 1: brief 30ms sound
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 30));
  engine.notifyVoiceActivity(false);

  // Silence pause of 800ms (> 700ms hangover)
  await new Promise((resolve) => setTimeout(resolve, 800));

  // User begins speaking again after silence: Frame 1 of new speech
  engine.notifyVoiceActivity(true);

  // Assert: instance is NOT aborted on the first syllable / burst!
  assert.strictEqual(inst1.abortCallCount, 0, 'First syllable after silence pause must not trigger premature deaf abort');

  // Now user sustains sound without words for 60ms (> 50ms deafVoiceTimeoutMs)
  await new Promise((resolve) => setTimeout(resolve, 65));
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Assert: auto-heal triggers only after sustained sound
  assert.strictEqual(inst1.abortCallCount, 1, 'Auto-heal triggers after true sustained voice energy');
  assert.ok(instances.length >= 2);

  engine.stop();
});

test('Idle Session Rolling: speech followed by final result resets idle timer to count from end of speech', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 70,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Wait 40ms into session
  await new Promise((resolve) => setTimeout(resolve, 40));

  // At 40ms, user speaks interim words, then finalizes at 50ms
  inst1.simulateResult([{ transcript: 'This is a quick test phrase', isFinal: false }]);
  assert.strictEqual(engine.isQuiescent(), false);

  await new Promise((resolve) => setTimeout(resolve, 10));
  inst1.simulateResult([{ transcript: 'This is a quick test phrase.', isFinal: true }]);
  assert.strictEqual(engine.getDraftText(), '');
  assert.strictEqual(engine.isQuiescent(), true);

  // Wait 35ms (total time ~85ms > 70ms session start, but only 35ms since speech ended)
  await new Promise((resolve) => setTimeout(resolve, 35));

  // Assert: instance is NOT rolled yet because only 35ms of silence elapsed since speech
  assert.strictEqual(inst1.abortCallCount, 0, 'Rolling must wait for full idleRollTimeoutMs of silence after speech');

  // Wait remaining 45ms (now > 70ms since speech ended)
  await new Promise((resolve) => setTimeout(resolve, 50));

  // Assert: now idle rolling executes
  assert.strictEqual(inst1.abortCallCount, 1, 'Rolling triggers once 70ms of silence has passed after speech');
  assert.ok(instances.length >= 2);

  engine.stop();
});

test('Lifelong Deaf Auto-Heal: does NOT trigger when speech is actively transcribed after previous draft flushes', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    tier1SilenceFlushMs: 25,
    tier2SilenceFlushMs: 50,
    deafVoiceTimeoutMs: 60,
    recoveryCooldownMs: 100,
    restartDebounceMs: 10,
    idleRollTimeoutMs: 5000,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // 1. Initial speech: 5 words in draft
  inst1.simulateResult([{ transcript: 'one two three four five', isFinal: false }]);
  assert.strictEqual(engine.getDraftText(), 'one two three four five');

  // Let Tier 1 silence flush commit these 5 words and clear draftText to ''
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.strictEqual(engine.getDraftText(), '');

  // 2. User speaks new phrase with continuous voice energy:
  engine.notifyVoiceActivity(true);

  // Transcriber is alive and working! It transcribes words incrementally as user speaks:
  await new Promise((resolve) => setTimeout(resolve, 25));
  inst1.simulateResult([
    { transcript: 'one two three four five.', isFinal: true },
    { transcript: 'hello world', isFinal: false },
  ]);
  assert.strictEqual(engine.getDraftText(), 'hello world');

  await new Promise((resolve) => setTimeout(resolve, 25));
  inst1.simulateResult([
    { transcript: 'one two three four five.', isFinal: true },
    { transcript: 'hello world how are you', isFinal: false },
  ]);
  assert.strictEqual(engine.getDraftText(), 'hello world how are you');

  await new Promise((resolve) => setTimeout(resolve, 25));
  engine.notifyVoiceActivity(true);

  // Total speech duration ~75ms > 60ms deafVoiceTimeoutMs, but words arrived actively
  assert.strictEqual(
    inst1.abortCallCount,
    0,
    'Healthy transcriber actively emitting words after previous flush must not be falsely aborted as deaf'
  );

  engine.stop();
});

test('Idle Session Rolling: speech dip with active voiceHangoverTimer strictly suppresses idle rolling', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 200,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // User speaks for 20ms
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // User has a brief consonant pause / dip of 20ms (isSpeaking: false). Hangover is active (hangoverMs = 100ms).
  engine.notifyVoiceActivity(false);

  // During this dip, user is NOT quiescent because voiceHangoverTimer is running!
  assert.strictEqual(
    engine.isQuiescent(),
    false,
    'Engine must not be quiescent while voice hangover timer is active'
  );

  // Wait 130ms past 100ms hangover window
  await new Promise((resolve) => setTimeout(resolve, 130));

  // Now hangover has expired and engine is quiescent
  assert.strictEqual(
    engine.isQuiescent(),
    true,
    'Engine becomes quiescent once hangover timer has expired'
  );

  engine.stop();
});

test('notifyVoiceActivity: continuous silence polling after hangover does not churn timers or violate quiescence', async () => {
  const engine = new SpeechRecognitionEngine({
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 200,
    restartDebounceMs: 10,
  });

  engine.start();

  // 1. Brief sound for 20ms
  engine.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // 2. Sound stops; enters hangover (100ms)
  engine.notifyVoiceActivity(false);
  assert.strictEqual(engine.isQuiescent(), false);

  // Wait 130ms (> 100ms hangover)
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.strictEqual(engine.isQuiescent(), true);

  // 3. Now simulate continuous 16 FPS silence polling (10 ticks)
  for (let i = 0; i < 10; i++) {
    engine.notifyVoiceActivity(false);
    assert.strictEqual(
      engine.isQuiescent(),
      true,
      'Engine must remain quiescent without restarting hangover timers on silence ticks'
    );
  }

  engine.stop();
});

test('Idle Session Rolling: zero-speech session does not roll before idleRollTimeoutMs has elapsed', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    idleRollTimeoutMs: 120,
    restartDebounceMs: 10,
  });

  engine.start();
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // At 50ms into a 120ms timeout session with zero speech:
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.strictEqual(inst1.abortCallCount, 0, 'Must not roll at 50ms when idleRollTimeoutMs is 120ms');

  // At 140ms (> 120ms):
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.strictEqual(inst1.abortCallCount, 1, 'Must roll once 120ms of quiet listening has passed');
  assert.ok(instances.length >= 2);

  engine.stop();
});

test('Clean Instance Re-creation: scheduleRestart immediately discards dead instance on error recovery', async () => {
  const instances: MockSpeechRecognitionInstance[] = [];

  const engine = new SpeechRecognitionEngine({
    recognitionFactory: () => {
      const inst = new MockSpeechRecognitionInstance();
      instances.push(inst);
      return inst as unknown as SpeechRecognitionLike;
    },
    onFinalUtterance: () => {},
    restartDebounceMs: 10,
  });

  engine.start();
  assert.strictEqual(instances.length, 1);
  const inst1 = instances[0];
  inst1.simulateStart();
  inst1.simulateAudioStart();

  // Trigger recoverFreshInstance
  engine.recoverFreshInstance('error-recovery');

  // Must immediately transition to recovering and detach all callbacks from dead instance
  assert.strictEqual(engine.getPhase(), 'recovering');
  assert.strictEqual(inst1.onresult, null);
  assert.strictEqual(inst1.onerror, null);
  assert.strictEqual(inst1.onend, null);

  // After restart delay, fresh instance is created
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.strictEqual(instances.length, 2, 'Fresh instance created after error recovery restart');

  engine.stop();
});



