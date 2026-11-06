import { test } from 'node:test';
import assert from 'node:assert';
import {
  parseVoiceMetadata,
  isEdgeNaturalVoice,
  getVoiceGender,
  TTS_RATES,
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
