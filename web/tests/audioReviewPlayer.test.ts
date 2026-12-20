import { test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AudioReviewPlayer, type AudioTimelineMarker } from '../src/components/AudioReviewPlayer';

test('AudioReviewPlayer: Renders clickable marker buttons with tooltips and correct z-index', () => {
  const markers: AudioTimelineMarker[] = [
    { startMs: 2500, hasError: true, label: 'Subject-verb disagreement' },
    { startMs: 7000, hasError: false, label: 'Fluent sentence' },
  ];

  const html = renderToStaticMarkup(
    React.createElement(AudioReviewPlayer, {
      audioUrl: 'blob:http://localhost:3000/mock-audio',
      isRecording: false,
      recordingDuration: 10,
      markers,
    })
  );

  // 1. Assert interactive button elements are rendered for markers
  assert.ok(html.includes('button type="button"'), 'Markers must be rendered as interactive buttons');

  // 2. Assert pointer-events-none is removed and interactive styling is present
  assert.ok(!html.includes('pointer-events-none'), 'Marker buttons must not be pointer-events-none');
  assert.ok(html.includes('cursor-pointer'), 'Marker buttons must have cursor-pointer');
  assert.ok(html.includes('z-20'), 'Marker buttons must have z-20 above slider z-10');

  // 3. Assert error and positive styles are applied
  assert.ok(html.includes('bg-negative'), 'Error marker must have bg-negative');
  assert.ok(html.includes('bg-positive'), 'Clean marker must have bg-positive');

  // 4. Assert aria-label and positions are present
  assert.ok(html.includes('aria-label="Jump to sentence at 00:02: Subject-verb disagreement"'));
  assert.ok(html.includes('aria-label="Jump to sentence at 00:07: Fluent sentence"'));
  assert.ok(html.includes('left:25%'), '2500ms in 10s must map to left: 25%');
  assert.ok(html.includes('left:70%'), '7000ms in 10s must map to left: 70%');
});

test('AudioReviewPlayer: Renders empty timeline gracefully when markers array is empty', () => {
  const html = renderToStaticMarkup(
    React.createElement(AudioReviewPlayer, {
      audioUrl: 'blob:http://localhost:3000/mock-audio',
      isRecording: false,
      recordingDuration: 5,
      markers: [],
    })
  );

  assert.ok(html.includes('Audio timeline'));
  assert.ok(!html.includes('Jump to sentence'));
});
