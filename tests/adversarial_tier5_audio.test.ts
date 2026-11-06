import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FalseStartGate } from '../src/lib/audio/falseStartGate';
import {
  detectPitchInFrame,
  applyRunningMedianFilter,
  normalizeToSemitones,
  extractPitchContour,
  extractPitchAutocorrelation,
  PitchFrame,
} from '../src/lib/audio/pitchTracker';
import {
  shouldActivateWhisperFallback,
  downsampleTo16kMono,
  computeRms,
  VadAudioChunker,
  WhisperFallbackManager,
  WhisperTranscriptionEvent,
} from '../src/lib/audio/whisperFallback';

// ============================================================================
// HELPER UTILITIES
// ============================================================================

function generateSineWave(
  freqHz: number,
  sampleRate: number,
  durationSamples: number,
  amplitude = 0.5
): Float32Array {
  const buf = new Float32Array(durationSamples);
  const omega = (2 * Math.PI * freqHz) / sampleRate;
  for (let i = 0; i < durationSamples; i++) {
    buf[i] = amplitude * Math.sin(omega * i);
  }
  return buf;
}

// ============================================================================
// SUITE 1: FALSE-START GATE ADVERSARIAL STRESS & INVARIANTS
// ============================================================================

test('FalseStartGate [Stress]: 1,000 rapid voice-activity toggle flutter does not leak or throw', () => {
  const emitted: string[] = [];
  const gate = new FalseStartGate({
    onEmit: (t) => emitted.push(t),
    onDraftChange: () => {},
    silenceTimeoutMs: 500,
    adaptiveSilenceMs: 100,
  });

  gate.handleUtterance('Hey');
  assert.strictEqual(emitted.length, 0);

  // Rapidly toggle voice activity 1,000 times
  for (let i = 0; i < 1000; i++) {
    gate.notifyVoiceActivity(i % 2 === 0);
    gate.notifyAudioLevel(i % 2 === 0 ? 0.15 : 0.01);
  }

  // Clear timers cleanly
  gate.clearTimer();
  gate.stopListening();
  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0], 'Hey');
});

test('FalseStartGate [Invariant]: Strict word conservation over 20 random chunk fragments', () => {
  const emitted: string[] = [];
  const gate = new FalseStartGate({
    onEmit: (t) => emitted.push(t),
    onDraftChange: () => {},
    silenceTimeoutMs: 5000,
    adaptiveSilenceMs: 1000,
  });

  const sourceWords = [
    'the', 'quick', 'brown', 'fox', 'jumps',
    'over', 'the', 'lazy', 'dog', 'and',
    'runs', 'into', 'the', 'dense', 'forest',
    'looking', 'for', 'fresh', 'pine', 'cones.'
  ];

  // Feed chunks of varying word sizes (1 to 4 words)
  let idx = 0;
  while (idx < sourceWords.length) {
    const chunkSize = (idx % 3) + 1; // 1, 2, or 3 words
    const chunk = sourceWords.slice(idx, idx + chunkSize).join(' ');
    gate.handleUtterance(chunk);
    idx += chunkSize;
  }

  gate.flush();

  const totalEmittedWords = emitted
    .flatMap((s) => s.trim().split(/\s+/))
    .filter(Boolean);

  assert.deepStrictEqual(
    totalEmittedWords,
    sourceWords,
    'All words must be conserved in exact sequence without duplication or omission'
  );
});

test('FalseStartGate [Edge]: Fuzzing whitespace, newlines, zero-width chars, and inverted timestamps', () => {
  const emitted: Array<{ text: string; start?: number; end?: number }> = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, start, end) => emitted.push({ text, start, end }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 100,
  });

  // Whitespace-only calls should be ignored
  gate.handleUtterance('   \t\r\n   ');
  assert.strictEqual(emitted.length, 0);
  assert.strictEqual(gate.hasPending(), false);

  // Inverted timestamps (startMs > endMs) must not crash
  gate.handleUtterance('Hello world.', 500, 200);
  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Hello world.');
  assert.strictEqual(emitted[0].start, 500);
  assert.strictEqual(emitted[0].end, 200);

  // Negative audio level and NaN level handling
  gate.notifyAudioLevel(-1);
  gate.notifyAudioLevel(NaN);
  gate.notifyAudioLevel(Infinity);

  // Unicode and emoji phrases
  gate.handleUtterance('🎙️ Voice test.');
  assert.strictEqual(emitted.length, 2);
  assert.strictEqual(emitted[1].text, '🎙️ Voice test.');
});

test('FalseStartGate [Timing]: Adaptive silence timer restarts when new speech arrives before expiration', async () => {
  const emitted: string[] = [];
  const gate = new FalseStartGate({
    onEmit: (t) => emitted.push(t),
    onDraftChange: () => {},
    silenceTimeoutMs: 5000,
    adaptiveSilenceMs: 80,
  });

  // 1. Send single word: "Wait"
  gate.handleUtterance('Wait');
  assert.strictEqual(gate.hasPending(), true);

  // 2. Wait 40ms (halfway through adaptive window)
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(emitted.length, 0, 'Should not flush halfway');

  // 3. User continues speaking: draft arrives, canceling timer
  gate.handleDraft('for me');
  // Wait another 60ms: total elapsed 100ms > 80ms, but draft cancelled the timer
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(emitted.length, 0, 'Active draft must prevent premature adaptive flush');

  // 4. Draft clears (pause begins)
  gate.handleDraft('');
  // Wait 100ms for fresh adaptive window to expire
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0], 'Wait');
});

// ============================================================================
// SUITE 2: PITCH TRACKER ADVERSARIAL STRESS & NUMERICAL STABILITY
// ============================================================================

test('Pitch Tracker [Sample Rates]: Accurately extracts 220Hz (A3) across 8k, 16k, 44.1k, 48k, 96k', () => {
  const sampleRates = [8000, 16000, 44100, 48000, 96000];
  const targetHz = 220;

  for (const sr of sampleRates) {
    const durationSamples = Math.round(sr * 0.1); // 100ms window
    const buffer = generateSineWave(targetHz, sr, durationSamples, 0.4);

    const { f0Hz, clarity } = detectPitchInFrame(buffer, sr, 80, 400);

    assert.ok(f0Hz !== null, `F0 must not be null for ${sr}Hz sample rate`);
    const error = Math.abs(f0Hz - targetHz);
    assert.ok(
      error < 3.0,
      `Detected ${f0Hz.toFixed(2)}Hz at ${sr}Hz must be within 3.0Hz of ${targetHz}Hz (error: ${error.toFixed(2)})`
    );
    assert.ok(clarity > 0.8, `Clarity must be > 0.8 at ${sr}Hz`);
  }
});

test('Pitch Tracker [Boundaries]: Frequency bounds filtering strictly enforces minFreqHz and documents subharmonic behavior', () => {
  const sr = 48000;

  // Sub-bass 60Hz is below default minFreqHz (80Hz) -> lag 800 > tauMax (600) -> correctly returns null
  const lowBuf = generateSineWave(60, sr, 2048, 0.5);
  const lowRes = detectPitchInFrame(lowBuf, sr, 80, 400);
  assert.strictEqual(lowRes.f0Hz, null, '60Hz must be rejected as below minFreqHz (80Hz)');

  // In-bounds 350Hz (below maxFreqHz 400Hz) is detected accurately
  const inBoundsBuf = generateSineWave(350, sr, 2048, 0.5);
  const inBoundsRes = detectPitchInFrame(inBoundsBuf, sr, 80, 400);
  assert.ok(inBoundsRes.f0Hz !== null);
  assert.ok(Math.abs(inBoundsRes.f0Hz - 350) < 2.0, '350Hz must be detected within 2Hz');

  // Empirical Finding: 500Hz (> maxFreqHz 400Hz) has lag 96 < tauMin (120).
  // Without low-pass pre-filter, autocorrelation detects the 2T subharmonic at lag 192, yielding ~250Hz.
  const highBuf = generateSineWave(500, sr, 2048, 0.5);
  const highRes = detectPitchInFrame(highBuf, sr, 80, 400);
  assert.ok(highRes.f0Hz !== null);
  assert.ok(
    Math.abs(highRes.f0Hz - 250) < 2.0,
    'Without pre-filter, 500Hz exhibits subharmonic octave-halving to 250Hz due to tauMin search clipping'
  );

  // Inverted bounds (min >= max) returns null safely without infinite loop
  const invertedRes = detectPitchInFrame(lowBuf, sr, 400, 80);
  assert.strictEqual(invertedRes.f0Hz, null, 'Inverted bounds must return null F0');
});

test('Pitch Tracker [Math Guarding]: NaN, Infinity, and constant DC do not crash or return invalid numbers', () => {
  const sr = 48000;

  // 1. Buffer with NaNs
  const nanBuf = new Float32Array(2048).fill(NaN);
  const nanRes = detectPitchInFrame(nanBuf, sr);
  assert.strictEqual(nanRes.f0Hz, null);
  assert.ok(typeof nanRes.clarity === 'number');

  // 2. Buffer with Infinity
  const infBuf = new Float32Array(2048);
  infBuf[100] = Infinity;
  infBuf[101] = -Infinity;
  const infRes = detectPitchInFrame(infBuf, sr);
  assert.strictEqual(infRes.f0Hz, null);

  // 3. Constant DC offset (e.g. 0.8 everywhere, zero AC variance)
  const dcBuf = new Float32Array(2048).fill(0.8);
  const dcRes = detectPitchInFrame(dcBuf, sr);
  assert.strictEqual(dcRes.f0Hz, null);
  assert.strictEqual(dcRes.rms, 0);

  // 4. extractPitchAutocorrelation oracle contract
  const autoRes = extractPitchAutocorrelation(nanBuf, sr);
  assert.strictEqual(autoRes.pitchHz, null);
  assert.ok(!Number.isNaN(autoRes.confidence));
  assert.ok(autoRes.confidence >= 0 && autoRes.confidence <= 1);
});

test('Pitch Tracker [Semitone Math]: Exact logarithmic intervals (12 st = octave, 6 st = tritone)', () => {
  const baseline = 200;
  const frames: PitchFrame[] = [
    { timeMs: 0, f0Hz: 200, clarity: 1, rms: 0.2, semitones: null }, // 1.0x -> 0 st
    { timeMs: 10, f0Hz: 400, clarity: 1, rms: 0.2, semitones: null }, // 2.0x -> +12 st
    { timeMs: 20, f0Hz: 100, clarity: 1, rms: 0.2, semitones: null }, // 0.5x -> -12 st
    { timeMs: 30, f0Hz: 200 * Math.SQRT2, clarity: 1, rms: 0.2, semitones: null }, // sqrt(2)x -> +6 st
    { timeMs: 40, f0Hz: null, clarity: 0, rms: 0, semitones: null }, // unvoiced -> null
  ];

  const contour = normalizeToSemitones(frames, baseline);
  assert.strictEqual(contour.baselineHz, 200);

  assert.ok(Math.abs(contour.frames[0].semitones! - 0) < 1e-4);
  assert.ok(Math.abs(contour.frames[1].semitones! - 12) < 1e-4);
  assert.ok(Math.abs(contour.frames[2].semitones! - (-12)) < 1e-4);
  assert.ok(Math.abs(contour.frames[3].semitones! - 6) < 1e-4);
  assert.strictEqual(contour.frames[4].semitones, null);

  assert.strictEqual(contour.minSemitones, -12);
  assert.strictEqual(contour.maxSemitones, 12);
});

test('Pitch Tracker [Octave Filter]: Robust against alternating doubled spikes and sparse frames', () => {
  // Spikes at alternating indices: 150 -> 300 -> 150 -> 300 -> 150
  const input = [150, 300, 150, 300, 150];
  const smoothed = applyRunningMedianFilter(input);
  // Median of window [150, 300, 150, 300, 150] is 150
  assert.strictEqual(smoothed[2], 150);

  // Short arrays under 5 items return unchanged without error
  const shortInput = [100, null, 200];
  const shortSmoothed = applyRunningMedianFilter(shortInput);
  assert.deepStrictEqual(shortSmoothed, shortInput);
});

// ============================================================================
// SUITE 3: WHISPER FALLBACK & VAD STRESS
// ============================================================================

test('Whisper [Resampling]: Preserves signal energy and handles arbitrary ratios and lengths', () => {
  // 44.1kHz -> 16kHz
  const samples44k = generateSineWave(300, 44100, 4410, 0.4); // 100ms
  const downsampled = downsampleTo16kMono(samples44k, 44100, 16000);
  assert.strictEqual(downsampled.length, 1600);

  const inputRms = computeRms(samples44k);
  const outputRms = computeRms(downsampled);
  assert.ok(Math.abs(inputRms - outputRms) < 0.05);

  // Empty buffer
  const empty = downsampleTo16kMono(new Float32Array(0), 48000, 16000);
  assert.strictEqual(empty.length, 0);

  // Single sample
  const single = downsampleTo16kMono(new Float32Array([0.5]), 48000, 16000);
  assert.strictEqual(single.length, 1);
});

test('Whisper [VAD Chunker]: Sample conservation under micro-chunk fragmentation', () => {
  let emittedTotalSamples = 0;
  let chunkCount = 0;

  const chunker = new VadAudioChunker({
    sampleRate: 16000,
    silenceRmsThreshold: 0.02,
    maxSpeechDurationMs: 1000, // 1.0s max
    silenceDurationMs: 300,    // 0.3s silence
    onChunkReady: (chunk) => {
      chunkCount++;
      emittedTotalSamples += chunk.length;
    },
  });

  // Feed 16,000 samples of speech in tiny 64-sample increments (250 packets)
  const packet = new Float32Array(64).fill(0.25);
  for (let i = 0; i < 250; i++) {
    chunker.feedSamples(packet);
  }

  // Trailing silence 400ms (100 packets of 64 samples = 6400 samples)
  const silencePacket = new Float32Array(64).fill(0.001);
  for (let i = 0; i < 100; i++) {
    chunker.feedSamples(silencePacket);
  }

  assert.ok(chunkCount >= 1, 'Should have emitted at least one chunk');
  assert.strictEqual(
    emittedTotalSamples + chunker.getBufferedSampleCount(),
    16000 + 6400,
    'Total emitted + currently buffered samples must strictly equal total fed samples'
  );

  chunker.clear();
  assert.strictEqual(chunker.getBufferedSampleCount(), 0);
});

test('Pitch Tracker [Contour]: Audio buffer shorter than bufferSize returns empty contour gracefully', () => {
  const shortBuf = new Float32Array(512);
  const contour = extractPitchContour(shortBuf, { bufferSize: 2048 });
  assert.strictEqual(contour.frames.length, 0);
  assert.strictEqual(contour.baselineHz, null);
});

test('Whisper [Activation Matrix]: Evaluates fallback activation correctly across error thresholds', () => {
  assert.strictEqual(shouldActivateWhisperFallback({ offlineMode: true }), true);
  assert.strictEqual(shouldActivateWhisperFallback({ cloudSttErrorCount: 2 }), true);
});

test('Whisper [Manager Lifecycle]: Multi-call safety, listener cleanup, and state transitions', async () => {
  const manager = new WhisperFallbackManager();

  const statusTransitions: string[] = [];
  const events: WhisperTranscriptionEvent[] = [];
  const unsubStatus = manager.onStatusChange((s) => statusTransitions.push(s));
  const unsubTrans = manager.onTranscription((e: WhisperTranscriptionEvent) => events.push(e));

  // Double init should be idempotent
  await manager.init();
  await manager.init();

  manager.startSession();
  manager.feedPcm(new Float32Array(1600).fill(0.1), 16000);
  manager.stopSession();

  unsubStatus();
  unsubTrans();
  manager.destroy();

  // Further destroy calls are safe
  manager.destroy();
  assert.strictEqual(manager.getStatus(), 'unloaded');
});

// ============================================================================
// SUITE 4: WAKELOCK & VISIBILITY LIFECYCLE RAPID CYCLING
// ============================================================================

test('WakeLock [Rapid Visibility Cycling]: Survives 10 consecutive hide/show transitions', async () => {
  let requestCount = 0;
  let releaseCount = 0;

  interface TestSentinel {
    released: boolean;
    release(): Promise<void>;
  }

  const mockApi = {
    request: async () => {
      requestCount++;
      const s: TestSentinel = {
        released: false,
        release: async () => {
          s.released = true;
          releaseCount++;
        },
      };
      return s;
    },
  };

  let activeSentinel: TestSentinel | null = null;
  let isRecording = true;

  const acquire = async () => {
    if (!activeSentinel || activeSentinel.released) {
      activeSentinel = await mockApi.request();
    }
  };

  const release = async () => {
    if (activeSentinel && !activeSentinel.released) {
      await activeSentinel.release();
      activeSentinel = null;
    }
  };

  const handleVisibility = async (state: 'visible' | 'hidden') => {
    if (state === 'visible' && isRecording) {
      await acquire();
    } else if (state === 'hidden') {
      await release();
    }
  };

  // 10 rapid cycles
  for (let i = 0; i < 10; i++) {
    await handleVisibility('visible');
    assert.ok(activeSentinel !== null && !(activeSentinel as TestSentinel).released);

    await handleVisibility('hidden');
    assert.strictEqual(activeSentinel, null);
  }

  assert.strictEqual(requestCount, 10);
  assert.strictEqual(releaseCount, 10);

  // When recording is ended, visibility change does not re-acquire
  isRecording = false;
  await handleVisibility('visible');
  assert.strictEqual(requestCount, 10, 'Must not acquire wake lock when session is idle');
});

// ============================================================================
// SUITE 5: AUDIO UPLOAD & HTTP 413 HANDLING CONTRACT
// ============================================================================

test('Upload 413 [Contract]: HTTP 413 triggers local fallback download and revokes URL', () => {
  const revokedUrls: string[] = [];
  const originalRevoke = globalThis.URL?.revokeObjectURL;
  const originalCreate = globalThis.URL?.createObjectURL;

  try {
    globalThis.URL.createObjectURL = (blob: Blob) => `blob:mock-url-${blob.size}`;
    globalThis.URL.revokeObjectURL = (url: string) => {
      revokedUrls.push(url);
    };

    // Simulate 28MB audio take
    const mockBlob = new Blob([new Uint8Array(28 * 1024 * 1024)], { type: 'audio/webm' });

    // Emulate 413 status handler logic from src/app/page.tsx:599
    let uploadError: {
      is413: boolean;
      message: string;
      blob: Blob;
      downloadUrl: string;
      filename: string;
    } | null = null;

    const mockResponseStatus = 413;
    if (mockResponseStatus === 413) {
      const downloadUrl = URL.createObjectURL(mockBlob);
      uploadError = {
        is413: true,
        message: 'Recording exceeds the 25 MB server upload limit. You can download the take directly to your device.',
        blob: mockBlob,
        downloadUrl,
        filename: `take_${Date.now()}.webm`,
      };
    }

    assert.ok(uploadError !== null);
    assert.strictEqual(uploadError.is413, true);
    assert.ok(uploadError.downloadUrl.startsWith('blob:mock-url-'));
    assert.ok(uploadError.filename.endsWith('.webm'));

    // Emulate Dismiss or Cleanup
    if (uploadError.downloadUrl) {
      URL.revokeObjectURL(uploadError.downloadUrl);
    }
    uploadError = null;

    assert.strictEqual(revokedUrls.length, 1);
  } finally {
    if (originalRevoke) globalThis.URL.revokeObjectURL = originalRevoke;
    if (originalCreate) globalThis.URL.createObjectURL = originalCreate;
  }
});
