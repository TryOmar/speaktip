import { test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StudioControlBar } from '../src/components/StudioControlBar';

function getMicButtonHtml(html: string): string {
  // Find the button with an aria-label starting with Start or Stop or Microphone
  const match = /<button[^>]*aria-label="(?:Start|Stop|Microphone|Connecting)[^"]*"[^>]*>/i.exec(html);
  return match ? match[0] : '';
}

test('StudioControlBar: microphone button is enabled and usable when isSupported is false (Firefox/Safari)', () => {
  const html = renderToStaticMarkup(
    React.createElement(StudioControlBar, {
      isListening: false,
      phase: 'idle',
      isSupported: false,
      isSpeaking: false,
      isPracticeRecording: false,
      isMainPaused: false,
      isRecording: false,
      onToggleMic: () => {},
    })
  );

  const micButton = getMicButtonHtml(html);
  assert.ok(micButton.length > 0, 'Microphone button should be rendered');

  // Verification 1: Mic button tag does NOT contain the disabled attribute
  assert.strictEqual(
    micButton.includes('disabled=""'),
    false,
    'Microphone button must NOT have disabled attribute when isSupported is false'
  );

  // Verification 2: Aria label adapts to recording audio take
  assert.ok(
    micButton.includes('aria-label="Start recording audio take"'),
    'Expected aria-label for non-Chromium start recording'
  );

  // Verification 3: Status shows mic off
  assert.ok(html.includes('Mic off'), 'Status should show Mic off');

  // Verification 4: Informational notice is displayed explaining that recording/review still works
  assert.ok(
    html.includes('Speech recognition needs Microsoft Edge or Google Chrome'),
    'Notice explaining speech recognition limitation should be rendered'
  );
  assert.ok(
    html.includes('Recording and review still work'),
    'Notice assuring recording still works should be rendered'
  );
});

test('StudioControlBar: active take recording in non-Chromium browser shows stop button and Recording take status', () => {
  const html = renderToStaticMarkup(
    React.createElement(StudioControlBar, {
      isListening: false,
      phase: 'idle',
      isSupported: false,
      isSpeaking: false,
      isPracticeRecording: false,
      isMainPaused: false,
      isRecording: true,
      onToggleMic: () => {},
    })
  );

  const micButton = getMicButtonHtml(html);
  assert.ok(micButton.length > 0, 'Microphone button should be rendered');

  // Verification 1: Not disabled
  assert.strictEqual(
    micButton.includes('disabled=""'),
    false,
    'Mic button must remain enabled while recording in non-Chromium browser'
  );

  // Verification 2: Stop aria label
  assert.ok(
    micButton.includes('aria-label="Stop recording take"'),
    'Expected aria-label to stop recording take'
  );

  // Verification 3: Status tone indicates Recording take
  assert.ok(
    html.includes('Recording take'),
    'Status indicator must display "Recording take" when isRecording is true and isSupported is false'
  );

  // Verification 4: Pressed state is true
  assert.ok(
    micButton.includes('aria-pressed="true"'),
    'Button aria-pressed should be true while recording take'
  );
});

test('StudioControlBar: disables mic button when coach voice is speaking', () => {
  const html = renderToStaticMarkup(
    React.createElement(StudioControlBar, {
      isListening: false,
      phase: 'idle',
      isSupported: true,
      isSpeaking: true,
      isPracticeRecording: false,
      isMainPaused: false,
      onToggleMic: () => {},
    })
  );

  const micButton = getMicButtonHtml(html);
  assert.ok(
    micButton.includes('disabled=""'),
    'Mic button must have disabled attribute when coach voice is speaking'
  );
  assert.ok(html.includes('Coach voice playing'), 'Status should show Coach voice playing');
});

test('StudioControlBar: disables mic button when shadowing practice is active', () => {
  const html = renderToStaticMarkup(
    React.createElement(StudioControlBar, {
      isListening: false,
      phase: 'idle',
      isSupported: false,
      isSpeaking: false,
      isPracticeRecording: true,
      isMainPaused: false,
      onToggleMic: () => {},
    })
  );

  const micButton = getMicButtonHtml(html);
  assert.ok(
    micButton.includes('disabled=""'),
    'Mic button must have disabled attribute when shadowing drill is active'
  );
  assert.ok(html.includes('Shadowing'), 'Status should show Shadowing');
});

test('StudioControlBar: standard Chromium mode displays listening status when live', () => {
  const html = renderToStaticMarkup(
    React.createElement(StudioControlBar, {
      isListening: true,
      phase: 'live',
      isSupported: true,
      isSpeaking: false,
      isPracticeRecording: false,
      isMainPaused: false,
      onToggleMic: () => {},
    })
  );

  const micButton = getMicButtonHtml(html);
  assert.ok(
    micButton.includes('aria-label="Stop microphone and recording"'),
    'Expected standard stop aria label'
  );
  assert.ok(html.includes('Listening'), 'Status should show Listening');
  assert.ok(!html.includes('Speech recognition needs Microsoft Edge'), 'Notice should not appear when supported');
});
