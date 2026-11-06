import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  detectPitchInFrame,
  applyRunningMedianFilter,
  normalizeToSemitones,
  extractPitchContour,
  PitchFrame,
} from '../src/lib/audio/pitchTracker';
import { PitchVisualizer } from '../src/components/PitchVisualizer';

/**
 * Generates a pure sine wave buffer for testing autocorrelation.
 */
function generateSineWave(
  freqHz: number,
  sampleRate = 48000,
  durationSamples = 2048,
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
// PITCH DETECTION & NSDF AUTOCORRELATION TESTS
// ============================================================================

test('Pitch Tracker: detectPitchInFrame detects male fundamental frequency (150Hz) within 1.5Hz', () => {
  const sampleRate = 48000;
  const targetHz = 150;
  const buffer = generateSineWave(targetHz, sampleRate, 2048, 0.4);

  const { f0Hz, clarity, rms } = detectPitchInFrame(buffer, sampleRate);
  assert.ok(f0Hz !== null, 'Voiced sine wave must yield non-null F0');
  assert.ok(Math.abs(f0Hz - targetHz) < 1.5, `Detected ${f0Hz}Hz must be within 1.5Hz of target ${targetHz}Hz`);
  assert.ok(clarity > 0.85, 'Pure sine wave NSDF clarity should be high (> 0.85)');
  assert.ok(rms > 0.1, 'Energy RMS should be above speech threshold');
});

test('Pitch Tracker: detectPitchInFrame detects female fundamental frequency (260Hz) within 1.5Hz', () => {
  const sampleRate = 48000;
  const targetHz = 260;
  const buffer = generateSineWave(targetHz, sampleRate, 2048, 0.4);

  const { f0Hz, clarity } = detectPitchInFrame(buffer, sampleRate);
  assert.ok(f0Hz !== null);
  assert.ok(Math.abs(f0Hz - targetHz) < 1.5, `Detected ${f0Hz}Hz must be within 1.5Hz of ${targetHz}Hz`);
  assert.ok(clarity > 0.85);
});

test('Pitch Tracker: Silence below RMS threshold yields null F0', () => {
  const sampleRate = 48000;
  // Very low energy noise below rmsThreshold (0.015)
  const silence = generateSineWave(150, sampleRate, 2048, 0.005);
  const { f0Hz, rms } = detectPitchInFrame(silence, sampleRate);

  assert.strictEqual(f0Hz, null, 'Silence must yield null F0');
  assert.ok(rms < 0.015);
});

test('Pitch Tracker: Inharmonic unvoiced white noise yields null F0', () => {
  const sampleRate = 48000;
  const noise = new Float32Array(2048);
  for (let i = 0; i < 2048; i++) {
    noise[i] = (Math.random() * 2 - 1) * 0.3;
  }

  const { f0Hz, clarity } = detectPitchInFrame(noise, sampleRate);
  // White noise has low autocorrelation peak (< 0.70)
  assert.strictEqual(f0Hz, null, 'Unvoiced noise must yield null F0');
  assert.ok(clarity < 0.70);
});

// ============================================================================
// OCTAVE JUMP MEDIAN FILTER TESTS
// ============================================================================

test('Pitch Tracker: 5-frame running median filter eliminates octave doubling spike', () => {
  // 150Hz tone with a single frame doubled to 300Hz (octave jump artifact)
  const input = [150, 151, 302, 149, 150];
  const smoothed = applyRunningMedianFilter(input);

  assert.strictEqual(smoothed[2], 150, 'Octave spike at index 2 must be replaced by window median');
  assert.strictEqual(smoothed[0], 150);
  assert.strictEqual(smoothed[4], 150);
});

// ============================================================================
// SPEAKER-RELATIVE SEMITONE NORMALIZATION TESTS
// ============================================================================

test('Pitch Tracker: normalizeToSemitones computes accurate relative semitones', () => {
  const baselineHz = 160;
  // Frame 1: baseline (160Hz) -> 0 semitones
  // Frame 2: Major third above (160 * 2^(4/12) ~= 201.59Hz) -> +4 semitones
  // Frame 3: Terminal cadence below (160 * 2^(-3/12) ~= 134.54Hz) -> -3 semitones
  // Frame 4: Unvoiced silence -> null semitones
  const frames: PitchFrame[] = [
    { timeMs: 0, f0Hz: 160, clarity: 0.9, rms: 0.2, semitones: null },
    { timeMs: 50, f0Hz: 160 * Math.pow(2, 4 / 12), clarity: 0.9, rms: 0.2, semitones: null },
    { timeMs: 100, f0Hz: 160 * Math.pow(2, -3 / 12), clarity: 0.9, rms: 0.2, semitones: null },
    { timeMs: 150, f0Hz: null, clarity: 0.1, rms: 0.01, semitones: null },
  ];

  const contour = normalizeToSemitones(frames, baselineHz);

  assert.strictEqual(contour.baselineHz, 160);
  assert.ok(Math.abs(contour.frames[0].semitones! - 0) < 0.05, 'Baseline frame must be 0 st');
  assert.ok(Math.abs(contour.frames[1].semitones! - 4) < 0.05, 'Major third rise must be +4 st');
  assert.ok(Math.abs(contour.frames[2].semitones! - (-3)) < 0.05, 'Cadence drop must be -3 st');
  assert.strictEqual(contour.frames[3].semitones, null, 'Unvoiced frame must remain null');
});

test('Pitch Tracker: extractPitchContour processes full buffer into contour', () => {
  const sampleRate = 48000;
  const audio = generateSineWave(200, sampleRate, 48000, 0.4); // 1 second of 200Hz
  const contour = extractPitchContour(audio, { sampleRate });

  assert.ok(contour.frames.length > 50, 'Should produce temporal frames');
  assert.ok(contour.baselineHz !== null);
  assert.ok(Math.abs(contour.baselineHz - 200) < 2);
});

// ============================================================================
// UI COMPONENT SSR VERIFICATION
// ============================================================================

test('Pitch Visualizer Component: renders SVG grid lines and legend cleanly', () => {
  const mockContour = {
    frames: [
      { timeMs: 0, f0Hz: 180, clarity: 0.9, rms: 0.2, semitones: 0 },
      { timeMs: 100, f0Hz: 214, clarity: 0.9, rms: 0.2, semitones: 3 },
    ],
    baselineHz: 180,
    minSemitones: 0,
    maxSemitones: 3,
  };

  const html = renderToStaticMarkup(
    React.createElement(PitchVisualizer, {
      userContour: mockContour,
      modelContour: mockContour,
    })
  );

  assert.ok(html.includes('Pitch &amp; Intonation Contour'));
  assert.ok(html.includes('Your Voice'));
  assert.ok(html.includes('Coach Model'));
  assert.ok(html.includes('svg'));
  assert.ok(html.includes('+6'));
  assert.ok(html.includes('-6'));
});
