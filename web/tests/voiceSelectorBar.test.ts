import { test } from 'node:test';
import assert from 'node:assert';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VoiceSelectorBar, type VoiceSelectorBarProps } from '../src/components/VoiceSelectorBar';
import { TTSContext } from '../src/components/TTSProvider';
import { type BrowserTTSController, parseVoiceMetadata } from '../src/hooks/useBrowserTTS';

function createMockTTS(options: {
  voices: SpeechSynthesisVoice[];
  selectedVoiceURI?: string;
}): BrowserTTSController {
  const voicesWithMeta = options.voices.map(parseVoiceMetadata);
  const selectedVoice =
    options.voices.find((v) => v.voiceURI === options.selectedVoiceURI) ??
    options.voices[0] ??
    null;
  const selectedVoiceMeta = selectedVoice ? parseVoiceMetadata(selectedVoice) : null;

  return {
    voices: options.voices,
    voicesWithMeta,
    selectedVoiceURI: options.selectedVoiceURI ?? (options.voices[0]?.voiceURI || ''),
    setSelectedVoiceURI: () => {},
    selectedVoice,
    selectedVoiceMeta,
    favorites: [],
    toggleFavorite: () => {},
    previewVoice: () => {},
    previewingVoiceURI: null,
    edgeNaturalCount: options.voices.filter((v) => /natural|online/i.test(v.name)).length,
    rate: 1,
    setRate: () => {},
    isSpeaking: false,
    activePlayingId: null,
    activeCharIndex: -1,
    isSupported: true,
    speak: () => true,
    stop: () => {},
  };
}

test('VoiceSelectorBar: renders gender badge at the end of the badge group in combobox trigger', () => {
  const femaleVoice = {
    name: 'Microsoft Jenny Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'Microsoft Jenny Online (Natural) - English (United States)',
    localService: false,
    default: true,
  } as SpeechSynthesisVoice;

  const mockTTS = createMockTTS({
    voices: [femaleVoice],
    selectedVoiceURI: femaleVoice.voiceURI,
  });

  const html = renderToStaticMarkup(
    React.createElement(
      TTSContext.Provider,
      { value: mockTTS },
      React.createElement(VoiceSelectorBar)
    )
  );

  // Combobox trigger should contain locale badge, quality badge, and gender badge
  const localeIndex = html.indexOf('US');
  const qualityIndex = html.indexOf('natural');
  const genderIndex = html.indexOf('♀');

  assert.ok(localeIndex !== -1, 'Locale badge US should be present');
  assert.ok(qualityIndex !== -1, 'Quality badge natural should be present');
  assert.ok(genderIndex !== -1, 'Female gender badge ♀ should be present');

  // Verify gender icon is at the END of the badge group
  assert.ok(
    localeIndex < qualityIndex,
    `Expected locale badge (idx ${localeIndex}) before quality badge (idx ${qualityIndex})`
  );
  assert.ok(
    qualityIndex < genderIndex,
    `Expected quality badge (idx ${qualityIndex}) before gender icon (idx ${genderIndex})`
  );
  assert.ok(
    html.includes('title="Female voice"'),
    'Should have accessible title for female voice'
  );
  assert.ok(
    html.includes('aria-label="Female voice"'),
    'Should have accessible aria-label for female voice'
  );
});

test('VoiceSelectorBar: male voice places ♂ at the end of the trigger badge group', () => {
  const maleVoice = {
    name: 'Microsoft David Desktop - English (United States)',
    lang: 'en-US',
    voiceURI: 'Microsoft David Desktop - English (United States)',
    localService: true,
    default: true,
  } as SpeechSynthesisVoice;

  const mockTTS = createMockTTS({
    voices: [maleVoice],
    selectedVoiceURI: maleVoice.voiceURI,
  });

  const html = renderToStaticMarkup(
    React.createElement(
      TTSContext.Provider,
      { value: mockTTS },
      React.createElement(VoiceSelectorBar)
    )
  );

  const localeIndex = html.indexOf('US');
  const qualityIndex = html.indexOf('standard');
  const genderIndex = html.indexOf('♂');

  assert.ok(localeIndex !== -1, 'Locale badge US should be present');
  assert.ok(qualityIndex !== -1, 'Quality badge standard should be present');
  assert.ok(genderIndex !== -1, 'Male gender badge ♂ should be present');

  assert.ok(
    qualityIndex < genderIndex,
    `Expected quality badge before male gender badge`
  );
  assert.ok(
    html.includes('title="Male voice"'),
    'Should have accessible title for male voice'
  );
});

test('VoiceSelectorBar: neutral voice renders no gender icon', () => {
  const neutralVoice = {
    name: 'En-US Synthetic Voice',
    lang: 'en-US',
    voiceURI: 'En-US Synthetic Voice',
    localService: true,
    default: true,
  } as SpeechSynthesisVoice;

  const mockTTS = createMockTTS({
    voices: [neutralVoice],
    selectedVoiceURI: neutralVoice.voiceURI,
  });

  const html = renderToStaticMarkup(
    React.createElement(
      TTSContext.Provider,
      { value: mockTTS },
      React.createElement(VoiceSelectorBar)
    )
  );

  assert.ok(!html.includes('♀'), 'Should not render female icon for neutral voice');
  assert.ok(!html.includes('♂'), 'Should not render male icon for neutral voice');
  assert.ok(html.includes('US'), 'Should still render locale badge');
});

test('VoiceSelectorBar: dropdown list rows place gender badge at the end of each item badge group', () => {
  const femaleVoice = {
    name: 'Microsoft Jenny Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'jenny-uri',
    localService: false,
    default: false,
  } as SpeechSynthesisVoice;

  const maleVoice = {
    name: 'Microsoft Guy Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'guy-uri',
    localService: false,
    default: false,
  } as SpeechSynthesisVoice;

  const mockTTS = createMockTTS({
    voices: [femaleVoice, maleVoice],
    selectedVoiceURI: femaleVoice.voiceURI,
  });

  const html = renderToStaticMarkup(
    React.createElement(
      TTSContext.Provider,
      { value: mockTTS },
      React.createElement<VoiceSelectorBarProps>(VoiceSelectorBar, { defaultOpen: true })
    )
  );

  // Dropdown listbox should be rendered
  assert.ok(html.includes('id="voice-listbox"'), 'Dropdown listbox should be rendered when open');

  // Verify list item for Jenny
  const jennyIdx = html.indexOf('Jenny');
  assert.ok(jennyIdx !== -1, 'Jenny should be listed');

  // Extract Jenny row snippet
  const jennySection = html.slice(jennyIdx, html.indexOf('Guy', jennyIdx));
  const localeJenny = jennySection.indexOf('US');
  const qualityJenny = jennySection.indexOf('natural');
  const genderJenny = jennySection.indexOf('♀');

  assert.ok(localeJenny !== -1, 'Jenny row should have locale badge');
  assert.ok(qualityJenny !== -1, 'Jenny row should have quality badge');
  assert.ok(genderJenny !== -1, 'Jenny row should have female gender badge');
  assert.ok(
    localeJenny < qualityJenny,
    'Jenny row: locale badge before quality badge'
  );
  assert.ok(
    qualityJenny < genderJenny,
    'Jenny row: quality badge before gender badge (gender badge at the end)'
  );

  // Extract Guy row snippet
  const guyIdx = html.indexOf('Guy');
  assert.ok(guyIdx !== -1, 'Guy should be listed');
  const guySection = html.slice(guyIdx);
  const localeGuy = guySection.indexOf('US');
  const qualityGuy = guySection.indexOf('natural');
  const genderGuy = guySection.indexOf('♂');

  assert.ok(localeGuy !== -1, 'Guy row should have locale badge');
  assert.ok(qualityGuy !== -1, 'Guy row should have quality badge');
  assert.ok(genderGuy !== -1, 'Guy row should have male gender badge');
  assert.ok(
    qualityGuy < genderGuy,
    'Guy row: quality badge before gender badge (gender badge at the end)'
  );
});
