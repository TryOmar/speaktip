import { test } from 'node:test';
import assert from 'node:assert';
import {
  parseVoiceMetadata,
  isEdgeNaturalVoice,
  getVoiceGender,
  TTS_RATES,
  sanitizeTTSText,
  findLocalFallbackVoice,
  resolveMatchingVoice,
} from '../src/hooks/useBrowserTTS';

test('BrowserTTS: parseVoiceMetadata extracts clean vendors, quality, and accents', () => {
  const edgeVoice = {
    name: 'Microsoft Jenny Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'Microsoft Jenny Online (Natural) - English (United States)',
    localService: false,
    default: false,
  } as SpeechSynthesisVoice;

  assert.strictEqual(isEdgeNaturalVoice(edgeVoice), true);
  const metaEdge = parseVoiceMetadata(edgeVoice);
  assert.strictEqual(metaEdge.vendor, 'Microsoft');
  assert.strictEqual(metaEdge.quality, 'natural');
  assert.strictEqual(metaEdge.accent, 'US');
  assert.strictEqual(metaEdge.gender, 'female');

  const googleVoice = {
    name: 'Google US English',
    lang: 'en-US',
    voiceURI: 'Google US English',
    localService: false,
    default: true,
  } as SpeechSynthesisVoice;

  assert.strictEqual(isEdgeNaturalVoice(googleVoice), false);
  const metaGoogle = parseVoiceMetadata(googleVoice);
  assert.strictEqual(metaGoogle.vendor, 'Google');
  assert.strictEqual(metaGoogle.quality, 'premium');
  assert.strictEqual(metaGoogle.accent, 'US');

  const appleVoice = {
    name: 'Samantha',
    lang: 'en-US',
    voiceURI: 'com.apple.speech.synthesis.voice.samantha',
    localService: true,
    default: false,
  } as SpeechSynthesisVoice;

  const metaApple = parseVoiceMetadata(appleVoice);
  assert.strictEqual(metaApple.vendor, 'Apple');
  assert.strictEqual(metaApple.gender, 'female');
});

test('BrowserTTS: getVoiceGender correctly infers gender from name clues', () => {
  const male = { name: 'Microsoft David Desktop - English (United States)' } as SpeechSynthesisVoice;
  assert.strictEqual(getVoiceGender(male), 'male');

  const female = { name: 'Microsoft Zira Desktop - English (United States)' } as SpeechSynthesisVoice;
  assert.strictEqual(getVoiceGender(female), 'female');

  const neutral = { name: 'En-US Synthetic' } as SpeechSynthesisVoice;
  assert.strictEqual(getVoiceGender(neutral), 'neutral');
});

test('BrowserTTS: TTS_RATES contains valid multipliers', () => {
  assert.ok(TTS_RATES.some((r) => r.value === 1));
  assert.ok(TTS_RATES.some((r) => r.value === 0.75));
  assert.ok(TTS_RATES.some((r) => r.value === 1.25));
});

test('BrowserTTS: sanitizeTTSText strips markdown, html tags, smart quotes and collapses whitespace', () => {
  assert.strictEqual(sanitizeTTSText(''), '');
  assert.strictEqual(
    sanitizeTTSText('**Hello** _world_ and `code` test.'),
    'Hello world and code test.'
  );
  assert.strictEqual(
    sanitizeTTSText('Click [here](https://example.com) to view <b>details</b>.'),
    'Click here to view details.'
  );
  assert.strictEqual(
    sanitizeTTSText('“It’s a nice day,” she said.'),
    '"It\'s a nice day," she said.'
  );
  assert.strictEqual(
    sanitizeTTSText('   Multiple   spaces \n and   lines   '),
    'Multiple spaces and lines'
  );
});

test('BrowserTTS: findLocalFallbackVoice selects local English voice over cloud Natural voice', () => {
  const cloudJenny = {
    name: 'Microsoft Jenny Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'Microsoft Jenny Online (Natural) - English (United States)',
    localService: false,
  } as SpeechSynthesisVoice;

  const localDavid = {
    name: 'Microsoft David Desktop - English (United States)',
    lang: 'en-US',
    voiceURI: 'Microsoft David Desktop - English (United States)',
    localService: true,
  } as SpeechSynthesisVoice;

  const localFrench = {
    name: 'Microsoft Paul - French (France)',
    lang: 'fr-FR',
    voiceURI: 'Microsoft Paul - French (France)',
    localService: true,
  } as SpeechSynthesisVoice;

  const voices = [cloudJenny, localDavid, localFrench];

  const chosen = findLocalFallbackVoice(voices);
  assert.strictEqual(chosen?.voiceURI, localDavid.voiceURI);

  // When only non-local voices are present, falls back to non-Edge Natural English voice
  const cloudStandardEnglish = {
    name: 'Google US English',
    lang: 'en-US',
    voiceURI: 'Google US English',
    localService: false,
  } as SpeechSynthesisVoice;

  const fallback = findLocalFallbackVoice([cloudJenny, cloudStandardEnglish]);
  assert.strictEqual(fallback?.voiceURI, cloudStandardEnglish.voiceURI);

  // Gracefully handles empty array
  assert.strictEqual(findLocalFallbackVoice([]), null);
});


test('BrowserTTS: resolveMatchingVoice dynamically resolves voice across exact, name, and persona matches', () => {
  const jenny = {
    name: 'Microsoft Jenny Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'Microsoft Jenny Online (Natural) - English (United States)',
  } as SpeechSynthesisVoice;

  const aria = {
    name: 'Microsoft Aria Online (Natural) - English (United States)',
    lang: 'en-US',
    voiceURI: 'Microsoft Aria Online (Natural) - English (United States)',
  } as SpeechSynthesisVoice;

  const googleUS = {
    name: 'Google US English',
    lang: 'en-US',
    voiceURI: 'Google US English',
  } as SpeechSynthesisVoice;

  const voices = [jenny, aria, googleUS];

  assert.strictEqual(resolveMatchingVoice('Google US English', voices)?.name, 'Google US English');
  assert.strictEqual(resolveMatchingVoice('Microsoft Jenny Online (Natural) - English (United States)', voices)?.name, jenny.name);
  assert.strictEqual(resolveMatchingVoice('Microsoft Aria (Natural) - English', voices)?.name, aria.name);
  assert.strictEqual(resolveMatchingVoice('aria', voices)?.name, aria.name);
  assert.strictEqual(resolveMatchingVoice('non_existent_voice', voices), null);
  assert.strictEqual(resolveMatchingVoice('', voices), null);
  assert.strictEqual(resolveMatchingVoice('aria', []), null);
});
