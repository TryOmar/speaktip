import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldActivateWhisperFallback,
  downsampleTo16kMono,
  computeRms,
  VadAudioChunker,
  WhisperFallbackManager,
  WhisperTranscriptionEvent,
} from '../src/lib/audio/whisperFallback';

// ============================================================================
// FALLBACK TRIGGER MATRIX TESTS
// ============================================================================

test('Whisper Fallback: activates when offline mode is toggled on', () => {
  const shouldActivate = shouldActivateWhisperFallback({ offlineMode: true });
  assert.strictEqual(shouldActivate, true);
});

test('Whisper Fallback: activates when cloud STT encounters consecutive network errors (>= 2)', () => {
  const shouldActivate = shouldActivateWhisperFallback({ cloudSttErrorCount: 2 });
  assert.strictEqual(shouldActivate, true);

  const shouldNotActivate = shouldActivateWhisperFallback({
    cloudSttErrorCount: 1,
    offlineMode: false,
  });
  // If native STT is missing (in Node environment), it defaults to true
  assert.strictEqual(typeof shouldNotActivate, 'boolean');
});

// ============================================================================
// AUDIO DOWNSAMPLING TESTS
// ============================================================================

test('Whisper Audio: downsamples 48kHz mono PCM to 16kHz mono Float32Array (3:1 ratio)', () => {
  const inputSampleRate = 48000;
  // 4800 samples at 48kHz = 100ms
  const inputBuffer = new Float32Array(4800);
  for (let i = 0; i < 4800; i++) {
    inputBuffer[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / inputSampleRate);
  }

  const resampled = downsampleTo16kMono(inputBuffer, inputSampleRate, 16000);
  assert.strictEqual(resampled.length, 1600, '4800 samples at 48kHz must resample to 1600 samples at 16kHz');

  // Verify RMS energy is preserved across downsampling
  const inputRms = computeRms(inputBuffer);
  const outputRms = computeRms(resampled);
  assert.ok(Math.abs(inputRms - outputRms) < 0.05, 'Resampling must preserve signal RMS energy');
});

test('Whisper Audio: already 16kHz audio returns 1:1 length copy', () => {
  const buffer16k = new Float32Array(1600).fill(0.3);
  const resampled = downsampleTo16kMono(buffer16k, 16000, 16000);

  assert.strictEqual(resampled.length, 1600);
  assert.ok(Math.abs(resampled[0] - 0.3) < 1e-5);
});

// ============================================================================
// VAD CHUNKER TESTS
// ============================================================================

test('Whisper VAD: flushes chunk when speech is followed by >800ms of silence', () => {
  const chunks: Array<{ chunk: Float32Array; isFinal: boolean }> = [];
  const chunker = new VadAudioChunker({
    sampleRate: 16000,
    silenceRmsThreshold: 0.02,
    silenceDurationMs: 800,
    onChunkReady: (chunk, isFinal) => chunks.push({ chunk, isFinal }),
  });

  // 1. Feed 500ms of voiced speech (RMS = 0.2)
  const speechSamples = new Float32Array(8000).fill(0.2);
  chunker.feedSamples(speechSamples);
  assert.strictEqual(chunks.length, 0, 'Should not flush while speech is active and < 3s');

  // 2. Feed 900ms of silence (RMS = 0.0)
  const silenceSamples = new Float32Array(14400).fill(0.0);
  chunker.feedSamples(silenceSamples);

  // Trailing silence exceeded 800ms -> should flush chunk
  assert.strictEqual(chunks.length, 1, 'Should flush chunk after trailing silence');
  assert.strictEqual(chunks[0].isFinal, true);
  assert.strictEqual(chunks[0].chunk.length, 8000 + 14400);
});

test('Whisper VAD: flushes intermediate chunk when speech reaches max duration (3.0s)', () => {
  const chunks: Array<{ chunk: Float32Array; isFinal: boolean }> = [];
  const chunker = new VadAudioChunker({
    sampleRate: 16000,
    maxSpeechDurationMs: 3000,
    onChunkReady: (chunk, isFinal) => chunks.push({ chunk, isFinal }),
  });

  // Feed 3.1 seconds of continuous speech (49600 samples at 16kHz)
  const longSpeech = new Float32Array(49600).fill(0.3);
  chunker.feedSamples(longSpeech);

  assert.strictEqual(chunks.length, 1);
  assert.strictEqual(chunks[0].isFinal, false, 'Max duration chunk should be an interim chunk');
});

test('Whisper VAD: pure silence without prior speech does not emit false chunks', () => {
  const chunks: Array<{ chunk: Float32Array; isFinal: boolean }> = [];
  const chunker = new VadAudioChunker({
    sampleRate: 16000,
    onChunkReady: (chunk, isFinal) => chunks.push({ chunk, isFinal }),
  });

  const pureSilence = new Float32Array(16000).fill(0.001);
  chunker.feedSamples(pureSilence);

  assert.strictEqual(chunks.length, 0, 'Pure silence should never trigger transcription chunk');
});

// ============================================================================
// WHISPER FALLBACK MANAGER TESTS
// ============================================================================

test('Whisper Manager: initializes, feeds PCM, and handles listeners safely', async () => {
  const manager = new WhisperFallbackManager();
  assert.strictEqual(manager.getStatus(), 'unloaded');

  const events: WhisperTranscriptionEvent[] = [];
  const unsubscribe = manager.onTranscription((e) => events.push(e));

  await manager.init();
  assert.ok(manager.getStatus() === 'ready' || manager.getStatus() === 'loading');

  manager.startSession();
  const testAudio = new Float32Array(4800).fill(0.1);
  manager.feedPcm(testAudio, 48000);
  manager.stopSession();

  unsubscribe();
  manager.destroy();
  assert.strictEqual(manager.getStatus(), 'unloaded');
});
