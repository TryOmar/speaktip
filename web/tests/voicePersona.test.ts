import { test } from 'node:test';
import assert from 'node:assert';
import {
  extractPersonaName,
  getVoiceTestMessage,
  getVoicePreviewMessage,
  resetLastVoiceMessage,
  PERSONALIZED_COACH_TEMPLATES,
  GENERIC_COACH_TEMPLATES,
  type VoiceLike,
} from '../src/lib/coach/voicePersona';
import {
  extractPersonaName as reExportedExtractPersonaName,
  getVoicePreviewMessage as reExportedGetVoicePreviewMessage,
  getVoiceTestMessage as reExportedGetVoiceTestMessage,
} from '../src/hooks/useBrowserTTS';
import { TEST_SENTENCE, TEST_VOICE_EVENT } from '../src/components/VoiceSelectorBar';

test('VoicePersona: extractPersonaName parses Microsoft Edge Natural voices', () => {
  const edgeVoices: Array<{ input: VoiceLike | string; expected: string }> = [
    {
      input: 'Microsoft Aria Online (Natural) - English (United States)',
      expected: 'Aria',
    },
    {
      input: {
        name: 'Microsoft Jenny Online (Natural) - English (United States)',
        voiceURI: 'Microsoft Jenny Online (Natural) - English (United States)',
        lang: 'en-US',
      },
      expected: 'Jenny',
    },
    {
      input: 'Microsoft Guy Online (Natural) - English (United States)',
      expected: 'Guy',
    },
    {
      input: {
        name: 'Microsoft Ava Multilingual Online (Natural) - English (United States)',
      },
      expected: 'Ava',
    },
    {
      input: 'Microsoft Andrew Multilingual Online (Natural) - English (United States)',
      expected: 'Andrew',
    },
    {
      input: 'Microsoft Christopher Online (Natural) - English (United States)',
      expected: 'Christopher',
    },
  ];

  for (const { input, expected } of edgeVoices) {
    const result = extractPersonaName(input);
    assert.strictEqual(
      result,
      expected,
      `Expected persona "${expected}" from input ${JSON.stringify(input)}, got "${result}"`
    );
  }
});

test('VoicePersona: extractPersonaName parses Windows Desktop SAPI voices', () => {
  const sapiVoices: Array<{ input: VoiceLike | string; expected: string }> = [
    {
      input: 'Microsoft David Desktop - English (United States)',
      expected: 'David',
    },
    {
      input: {
        name: 'Microsoft Zira Desktop - English (United States)',
        voiceURI: 'Microsoft Zira Desktop - English (United States)',
      },
      expected: 'Zira',
    },
    {
      input: 'Microsoft Mark Desktop - English (United States)',
      expected: 'Mark',
    },
    {
      input: 'Microsoft Hazel Desktop - English (Great Britain)',
      expected: 'Hazel',
    },
    {
      input: 'Microsoft George Desktop - English (United Kingdom)',
      expected: 'George',
    },
  ];

  for (const { input, expected } of sapiVoices) {
    const result = extractPersonaName(input);
    assert.strictEqual(
      result,
      expected,
      `Expected persona "${expected}" from input ${JSON.stringify(input)}, got "${result}"`
    );
  }
});

test('VoicePersona: extractPersonaName parses Apple voices and reverse-DNS URIs', () => {
  const appleVoices: Array<{ input: VoiceLike | string; expected: string }> = [
    { input: 'Samantha', expected: 'Samantha' },
    { input: 'Ava', expected: 'Ava' },
    { input: 'Ava (Enhanced)', expected: 'Ava' },
    { input: 'Ava (Premium)', expected: 'Ava' },
    { input: 'Alex', expected: 'Alex' },
    { input: 'Allison (Enhanced)', expected: 'Allison' },
    {
      input: {
        name: 'Samantha',
        voiceURI: 'com.apple.speech.synthesis.voice.samantha',
      },
      expected: 'Samantha',
    },
    {
      input: {
        name: '',
        voiceURI: 'com.apple.voice.compact.en-US.Samantha',
      },
      expected: 'Samantha',
    },
    {
      input: {
        name: 'Ava',
        voiceURI: 'com.apple.voice.premium.en-US.Ava',
      },
      expected: 'Ava',
    },
  ];

  for (const { input, expected } of appleVoices) {
    const result = extractPersonaName(input);
    assert.strictEqual(
      result,
      expected,
      `Expected persona "${expected}" from input ${JSON.stringify(input)}, got "${result}"`
    );
  }
});

test('VoicePersona: extractPersonaName parses Azure / Server Speech Neural voices', () => {
  const azureVoices: Array<{ input: VoiceLike | string; expected: string }> = [
    {
      input: 'Microsoft Server Speech Text to Speech Voice (en-US, GuyNeural)',
      expected: 'Guy',
    },
    {
      input: {
        name: 'Microsoft Server Speech Text to Speech Voice (en-US, AriaNeural)',
        voiceURI: 'Microsoft Server Speech Text to Speech Voice (en-US, AriaNeural)',
      },
      expected: 'Aria',
    },
    {
      input: 'Microsoft Server Speech Text to Speech Voice (en-US, JennyMultilingualNeural)',
      expected: 'Jenny',
    },
    {
      input: 'Microsoft Server Speech Text to Speech Voice (en-US, DavisNeural)',
      expected: 'Davis',
    },
  ];

  for (const { input, expected } of azureVoices) {
    const result = extractPersonaName(input);
    assert.strictEqual(
      result,
      expected,
      `Expected persona "${expected}" from input ${JSON.stringify(input)}, got "${result}"`
    );
  }
});

test('VoicePersona: extractPersonaName returns null for generic fallback voices and edge cases', () => {
  const genericInputs: Array<VoiceLike | string | null | undefined> = [
    'Google US English',
    'Google UK English Female',
    'Google UK English Male',
    'Google English (United States)',
    'en-us-x-sfg-network',
    'en-us-x-tpd-local',
    'English United States',
    'En-US Synthetic',
    'En-US Synthetic Voice',
    'default',
    'Chrome OS US English',
    'English (America)+default',
    'Speaker',
    'Robot',
    'Narrator',
    'Reader',
    'Unknown',
    'Generic',
    'Google Speaker',
    'Android Reader',
    'Microsoft Narrator',
    'Apple Robot',
    null,
    undefined,
    '',
    '   ',
    { name: '' },
    { name: '   ' },
    { name: 'Google US English', voiceURI: 'google-us-uri' },
  ];

  for (const input of genericInputs) {
    const result = extractPersonaName(input);
    assert.strictEqual(
      result,
      null,
      `Expected null for generic input ${JSON.stringify(input)}, got "${result}"`
    );
  }
});

test('VoicePersona: template pools meet size, formatting, and placeholder standards', () => {
  assert.ok(Array.isArray(PERSONALIZED_COACH_TEMPLATES), 'PERSONALIZED_COACH_TEMPLATES must be an array');
  assert.ok(PERSONALIZED_COACH_TEMPLATES.length >= 4, 'Must have at least 4 personalized templates');
  for (const tpl of PERSONALIZED_COACH_TEMPLATES) {
    assert.ok(typeof tpl === 'string' && tpl.length > 0, 'Personalized template must be non-empty string');
    assert.ok(tpl.includes('{name}'), `Personalized template missing {name} placeholder: "${tpl}"`);
    assert.ok(!tpl.includes('undefined') && !tpl.includes('null'), `Personalized template contains invalid tokens: "${tpl}"`);
  }

  assert.ok(Array.isArray(GENERIC_COACH_TEMPLATES), 'GENERIC_COACH_TEMPLATES must be an array');
  assert.ok(GENERIC_COACH_TEMPLATES.length >= 4, 'Must have at least 4 generic templates');
  for (const tpl of GENERIC_COACH_TEMPLATES) {
    assert.ok(typeof tpl === 'string' && tpl.length > 0, 'Generic template must be non-empty string');
    assert.ok(!tpl.includes('{name}'), `Generic template must not contain {name} placeholder: "${tpl}"`);
    assert.ok(!tpl.includes('undefined') && !tpl.includes('null'), `Generic template contains invalid tokens: "${tpl}"`);
  }
});

test('VoicePersona: getVoiceTestMessage and getVoicePreviewMessage personalize messages for persona voices', () => {
  const ariaVoice: VoiceLike = {
    name: 'Microsoft Aria Online (Natural) - English (United States)',
  };

  const testMsg = getVoiceTestMessage(ariaVoice);
  assert.ok(testMsg.includes('Aria'), `getVoiceTestMessage must include persona name "Aria": "${testMsg}"`);
  assert.ok(!testMsg.includes('{name}'), `getVoiceTestMessage must replace placeholder: "${testMsg}"`);
  assert.ok(!testMsg.includes('undefined'), `getVoiceTestMessage must not contain undefined: "${testMsg}"`);

  // Verify that reversing the interpolation matches a template
  const matchedTemplate = PERSONALIZED_COACH_TEMPLATES.some(
    (tpl) => tpl.replace('{name}', 'Aria') === testMsg
  );
  assert.ok(matchedTemplate, `Generated message "${testMsg}" must match an approved personalized template`);

  const previewMsg = getVoicePreviewMessage(ariaVoice);
  assert.ok(previewMsg.includes('Aria'), `getVoicePreviewMessage must include persona name "Aria": "${previewMsg}"`);
  assert.ok(!previewMsg.includes('{name}'), `getVoicePreviewMessage must replace placeholder: "${previewMsg}"`);
});

test('VoicePersona: getVoiceTestMessage and getVoicePreviewMessage cleanly fall back for generic voices', () => {
  const genericVoices: Array<VoiceLike | string | null | undefined> = [
    'Google US English',
    { name: 'Google UK English Female' },
    'English United States',
    null,
    undefined,
  ];

  for (const voice of genericVoices) {
    const testMsg = getVoiceTestMessage(voice);
    assert.ok(testMsg && testMsg.length > 0, 'Generic test message must not be empty');
    assert.ok(!testMsg.includes('{name}'), `Generic test message must not contain placeholder: "${testMsg}"`);
    assert.ok(!testMsg.includes('undefined') && !testMsg.includes('null'), `Generic test message contains invalid tokens: "${testMsg}"`);
    assert.ok(
      GENERIC_COACH_TEMPLATES.includes(testMsg),
      `Generic test message "${testMsg}" must originate from GENERIC_COACH_TEMPLATES`
    );

    const previewMsg = getVoicePreviewMessage(voice);
    assert.ok(previewMsg && previewMsg.length > 0, 'Generic preview message must not be empty');
    assert.ok(!previewMsg.includes('{name}'), `Generic preview message must not contain placeholder: "${previewMsg}"`);
    assert.ok(!previewMsg.includes('undefined') && !previewMsg.includes('null'), `Generic preview message contains invalid tokens: "${previewMsg}"`);
    assert.ok(
      GENERIC_COACH_TEMPLATES.includes(previewMsg),
      `Generic preview message "${previewMsg}" must originate from GENERIC_COACH_TEMPLATES`
    );
  }
});

test('VoicePersona: non-consecutive repetitions and variety over 100 iterations (Persona voice)', () => {
  const voice: VoiceLike = { name: 'Microsoft Guy Online (Natural) - English (United States)' };
  let previous: string | null = null;
  const collected: string[] = [];

  for (let i = 0; i < 100; i++) {
    const current = getVoiceTestMessage(voice, previous);
    assert.ok(current.includes('Guy'), `Iteration ${i} message missing "Guy": "${current}"`);
    if (previous !== null) {
      assert.notStrictEqual(
        current,
        previous,
        `Iteration ${i} immediately repeated previous sentence: "${current}"`
      );
    }
    collected.push(current);
    previous = current;
  }

  const uniqueSentences = new Set(collected);
  assert.ok(
    uniqueSentences.size >= 4,
    `Expected at least 4 distinct sentences across 100 iterations, got ${uniqueSentences.size}`
  );
});

test('VoicePersona: non-consecutive repetitions and variety over 100 iterations (Generic fallback voice)', () => {
  const voice = 'Google US English';
  let previous: string | null = null;
  const collected: string[] = [];

  for (let i = 0; i < 100; i++) {
    const current = getVoiceTestMessage(voice, previous);
    assert.ok(!current.includes('{name}'), `Iteration ${i} contains {name}: "${current}"`);
    assert.ok(
      GENERIC_COACH_TEMPLATES.includes(current),
      `Iteration ${i} not in GENERIC_COACH_TEMPLATES: "${current}"`
    );
    if (previous !== null) {
      assert.notStrictEqual(
        current,
        previous,
        `Iteration ${i} immediately repeated previous sentence: "${current}"`
      );
    }
    collected.push(current);
    previous = current;
  }

  const uniqueSentences = new Set(collected);
  assert.ok(
    uniqueSentences.size >= 4,
    `Expected at least 4 distinct sentences across 100 iterations, got ${uniqueSentences.size}`
  );
});

test('VoicePersona: resetLastVoiceMessage clears internal state and prevents state leakage', () => {
  resetLastVoiceMessage();
  const voice = { name: 'Samantha' };

  // Generate initial message
  const first = getVoiceTestMessage(voice);
  assert.ok(first.includes('Samantha'));

  // Without passing previous explicitly, internal state should prevent consecutive repetition
  const second = getVoiceTestMessage(voice);
  assert.notStrictEqual(
    second,
    first,
    'Internal state tracking should prevent consecutive repetition when lastMessage is omitted'
  );

  // Calling resetLastVoiceMessage does not throw and clears memory
  assert.doesNotThrow(() => {
    resetLastVoiceMessage();
  });
});

test('VoicePersona: contracts and re-exports are satisfied across modules', () => {
  assert.strictEqual(typeof reExportedExtractPersonaName, 'function');
  assert.strictEqual(typeof reExportedGetVoicePreviewMessage, 'function');
  assert.strictEqual(typeof reExportedGetVoiceTestMessage, 'function');
  assert.strictEqual(typeof TEST_SENTENCE, 'string');
  assert.strictEqual(TEST_SENTENCE.length > 0, true);
  assert.strictEqual(TEST_VOICE_EVENT, 'voice-coach:test-voice');
});

/* -------------------------------------------------------------------------- */
/* REGRESSION SUITE: Malformed and Non-String Voice Objects                  */
/* -------------------------------------------------------------------------- */

test('VoicePersona Regression: extractPersonaName handles malformed and non-string voice objects safely', () => {
  const malformedVectors: Array<{ desc: string; input: unknown }> = [
    { desc: 'number name: { name: 123 }', input: { name: 123 } },
    { desc: 'number voiceURI: { voiceURI: 123 }', input: { voiceURI: 123 } },
    { desc: 'both non-string: { name: 123, voiceURI: 456 }', input: { name: 123, voiceURI: 456 } },
    { desc: 'boolean true name: { name: true }', input: { name: true } },
    { desc: 'boolean false name: { name: false }', input: { name: false } },
    { desc: 'boolean true voiceURI: { voiceURI: true }', input: { voiceURI: true } },
    { desc: 'boolean false voiceURI: { voiceURI: false }', input: { voiceURI: false } },
    { desc: 'empty object name: { name: {} }', input: { name: {} } },
    { desc: 'empty object voiceURI: { voiceURI: {} }', input: { voiceURI: {} } },
    { desc: 'empty array name: { name: [] }', input: { name: [] } },
    { desc: 'number array name: { name: [1, 2] }', input: { name: [1, 2] } },
    { desc: 'empty array voiceURI: { voiceURI: [] }', input: { voiceURI: [] } },
    { desc: 'deeply nested object name', input: { name: { a: { b: { c: 'Aria' } } } } },
    { desc: 'deeply nested object voiceURI', input: { voiceURI: { a: { b: { c: 'uri' } } } } },
    { desc: 'custom toString object name', input: { name: { toString: () => 'Aria' } } },
    { desc: 'null-prototype object with number name', input: Object.assign(Object.create(null), { name: 123 }) },
    { desc: 'null-prototype object with number voiceURI', input: Object.assign(Object.create(null), { voiceURI: 123 }) },
    { desc: 'empty object {}', input: {} },
    { desc: 'empty array []', input: [] },
    { desc: 'array with string ["Aria"]', input: ['Aria'] },
    { desc: 'array with object [{ name: "Aria" }]', input: [{ name: 'Aria' }] },
    { desc: 'primitive number 123', input: 123 },
    { desc: 'primitive number 0', input: 0 },
    { desc: 'primitive number -1', input: -1 },
    { desc: 'primitive NaN', input: NaN },
    { desc: 'primitive Infinity', input: Infinity },
    { desc: 'primitive boolean true', input: true },
    { desc: 'primitive boolean false', input: false },
  ];

  for (const { desc, input } of malformedVectors) {
    assert.doesNotThrow(() => {
      const result = extractPersonaName(input as unknown as VoiceLike);
      assert.strictEqual(
        result,
        null,
        `Expected null for malformed input (${desc}), got: ${JSON.stringify(result)}`
      );
    }, `extractPersonaName threw an unhandled exception for malformed input (${desc})`);
  }
});

test('VoicePersona Regression: extractPersonaName extracts persona from mixed valid/invalid objects', () => {
  const mixedVectors: Array<{ desc: string; input: unknown; expected: string | null }> = [
    // Valid persona name with malformed voiceURI
    {
      desc: 'valid persona name with number voiceURI: { name: "Aria", voiceURI: 123 }',
      input: { name: 'Aria', voiceURI: 123 },
      expected: 'Aria',
    },
    {
      desc: 'Edge Natural name with object voiceURI',
      input: { name: 'Microsoft Aria Online (Natural) - English (United States)', voiceURI: {} },
      expected: 'Aria',
    },
    {
      desc: 'SAPI Desktop name with boolean voiceURI',
      input: { name: 'Microsoft David Desktop - English (United States)', voiceURI: true },
      expected: 'David',
    },
    {
      desc: 'Apple voice name with array voiceURI',
      input: { name: 'Ava (Enhanced)', voiceURI: [1, 2] },
      expected: 'Ava',
    },
    // Malformed name with valid persona voiceURI
    {
      desc: 'number name with valid Apple URI: { name: 123, voiceURI: "com.apple.speech.synthesis.voice.samantha" }',
      input: { name: 123, voiceURI: 'com.apple.speech.synthesis.voice.samantha' },
      expected: 'Samantha',
    },
    {
      desc: 'object name with valid Apple compact voiceURI',
      input: { name: {}, voiceURI: 'com.apple.voice.compact.en-US.Samantha' },
      expected: 'Samantha',
    },
    {
      desc: 'boolean name with valid Apple premium voiceURI',
      input: { name: true, voiceURI: 'com.apple.voice.premium.en-US.Ava' },
      expected: 'Ava',
    },
    // Generic name with malformed voiceURI
    {
      desc: 'generic Google name with number voiceURI',
      input: { name: 'Google US English', voiceURI: 123 },
      expected: null,
    },
    // Malformed name with generic voiceURI
    {
      desc: 'number name with generic system voiceURI',
      input: { name: 123, voiceURI: 'generic-system-voice' },
      expected: null,
    },
  ];

  for (const { desc, input, expected } of mixedVectors) {
    assert.doesNotThrow(() => {
      const result = extractPersonaName(input as unknown as VoiceLike);
      assert.strictEqual(
        result,
        expected,
        `Expected "${expected}" for mixed input (${desc}), got: "${result}"`
      );
    }, `extractPersonaName threw an unhandled exception for mixed input (${desc})`);
  }
});

test('VoicePersona Regression: getVoiceTestMessage and getVoicePreviewMessage safely return generic fallback for malformed objects', () => {
  const malformedInputs: Array<{ desc: string; input: unknown }> = [
    { desc: '{ name: 123 }', input: { name: 123 } },
    { desc: '{ voiceURI: 123 }', input: { voiceURI: 123 } },
    { desc: '{ name: 123, voiceURI: 456 }', input: { name: 123, voiceURI: 456 } },
    { desc: '{ name: true }', input: { name: true } },
    { desc: '{ name: false }', input: { name: false } },
    { desc: '{ voiceURI: true }', input: { voiceURI: true } },
    { desc: '{ voiceURI: false }', input: { voiceURI: false } },
    { desc: '{ name: {} }', input: { name: {} } },
    { desc: '{ voiceURI: {} }', input: { voiceURI: {} } },
    { desc: '{ name: [] }', input: { name: [] } },
    { desc: '{ name: [1, 2] }', input: { name: [1, 2] } },
    { desc: '{ voiceURI: [] }', input: { voiceURI: [] } },
    { desc: '{ name: { a: { b: { c: "Aria" } } } }', input: { name: { a: { b: { c: 'Aria' } } } } },
    { desc: '{ voiceURI: { a: { b: { c: "uri" } } } }', input: { voiceURI: { a: { b: { c: 'uri' } } } } },
    { desc: '{ name: { toString: () => "Aria" } }', input: { name: { toString: () => 'Aria' } } },
    { desc: 'null-prototype { name: 123 }', input: Object.assign(Object.create(null), { name: 123 }) },
    { desc: 'null-prototype { voiceURI: 123 }', input: Object.assign(Object.create(null), { voiceURI: 123 }) },
    { desc: '{}', input: {} },
    { desc: '[]', input: [] },
    { desc: '["Aria"]', input: ['Aria'] },
    { desc: '[{ name: "Aria" }]', input: [{ name: 'Aria' }] },
    { desc: '123', input: 123 },
    { desc: '0', input: 0 },
    { desc: 'NaN', input: NaN },
    { desc: 'true', input: true },
    { desc: 'false', input: false },
  ];

  for (const { desc, input } of malformedInputs) {
    // 1. Verify getVoiceTestMessage
    let testMsg = '';
    assert.doesNotThrow(() => {
      testMsg = getVoiceTestMessage(input as unknown as VoiceLike);
    }, `getVoiceTestMessage threw for malformed input (${desc})`);

    assert.ok(typeof testMsg === 'string' && testMsg.length > 0, `Test message for (${desc}) must be a non-empty string`);
    assert.ok(!testMsg.includes('{name}'), `Test message for (${desc}) contains unreplaced {name} placeholder: "${testMsg}"`);
    assert.ok(!testMsg.includes('undefined'), `Test message for (${desc}) contains "undefined": "${testMsg}"`);
    assert.ok(!testMsg.includes('null'), `Test message for (${desc}) contains "null": "${testMsg}"`);
    assert.ok(!testMsg.includes('[object Object]'), `Test message for (${desc}) contains "[object Object]": "${testMsg}"`);
    assert.ok(!testMsg.includes('NaN'), `Test message for (${desc}) contains "NaN": "${testMsg}"`);
    assert.ok(
      GENERIC_COACH_TEMPLATES.includes(testMsg),
      `Test message for (${desc}) must belong to GENERIC_COACH_TEMPLATES: "${testMsg}"`
    );

    // 2. Verify getVoicePreviewMessage
    let previewMsg = '';
    assert.doesNotThrow(() => {
      previewMsg = getVoicePreviewMessage(input as unknown as VoiceLike);
    }, `getVoicePreviewMessage threw for malformed input (${desc})`);

    assert.ok(typeof previewMsg === 'string' && previewMsg.length > 0, `Preview message for (${desc}) must be a non-empty string`);
    assert.ok(!previewMsg.includes('{name}'), `Preview message for (${desc}) contains unreplaced {name} placeholder: "${previewMsg}"`);
    assert.ok(!previewMsg.includes('undefined'), `Preview message for (${desc}) contains "undefined": "${previewMsg}"`);
    assert.ok(!previewMsg.includes('null'), `Preview message for (${desc}) contains "null": "${previewMsg}"`);
    assert.ok(!previewMsg.includes('[object Object]'), `Preview message for (${desc}) contains "[object Object]": "${previewMsg}"`);
    assert.ok(!previewMsg.includes('NaN'), `Preview message for (${desc}) contains "NaN": "${previewMsg}"`);
    assert.ok(
      GENERIC_COACH_TEMPLATES.includes(previewMsg),
      `Preview message for (${desc}) must belong to GENERIC_COACH_TEMPLATES: "${previewMsg}"`
    );
  }

  // 3. Verify non-consecutive message avoidance with malformed input
  const sampleMalformed = { name: 123 };
  const firstGeneric = GENERIC_COACH_TEMPLATES[0];
  const nextMsg = getVoiceTestMessage(sampleMalformed as unknown as VoiceLike, firstGeneric);
  assert.notStrictEqual(
    nextMsg,
    firstGeneric,
    'getVoiceTestMessage must avoid repeating previous message even for malformed objects'
  );
});

test('VoicePersona Regression: getVoiceTestMessage and getVoicePreviewMessage personalize messages for mixed valid/invalid objects', () => {
  const mixedPersonaInputs: Array<{ desc: string; input: unknown; expectedPersona: string }> = [
    {
      desc: '{ name: "Aria", voiceURI: 123 }',
      input: { name: 'Aria', voiceURI: 123 },
      expectedPersona: 'Aria',
    },
    {
      desc: '{ name: 123, voiceURI: "com.apple.speech.synthesis.voice.samantha" }',
      input: { name: 123, voiceURI: 'com.apple.speech.synthesis.voice.samantha' },
      expectedPersona: 'Samantha',
    },
    {
      desc: '{ name: "Microsoft David Desktop - English (United States)", voiceURI: true }',
      input: { name: 'Microsoft David Desktop - English (United States)', voiceURI: true },
      expectedPersona: 'David',
    },
    {
      desc: '{ name: {}, voiceURI: "com.apple.voice.compact.en-US.Samantha" }',
      input: { name: {}, voiceURI: 'com.apple.voice.compact.en-US.Samantha' },
      expectedPersona: 'Samantha',
    },
  ];

  for (const { desc, input, expectedPersona } of mixedPersonaInputs) {
    let testMsg = '';
    assert.doesNotThrow(() => {
      testMsg = getVoiceTestMessage(input as unknown as VoiceLike);
    }, `getVoiceTestMessage threw for mixed input (${desc})`);

    assert.ok(
      testMsg.includes(expectedPersona),
      `Test message for (${desc}) must include persona name "${expectedPersona}": "${testMsg}"`
    );
    assert.ok(!testMsg.includes('{name}'), `Test message for (${desc}) must replace placeholder: "${testMsg}"`);
    assert.ok(!testMsg.includes('undefined'), `Test message for (${desc}) contains "undefined": "${testMsg}"`);
    assert.ok(!testMsg.includes('null'), `Test message for (${desc}) contains "null": "${testMsg}"`);

    // Verify it matches an approved interpolated template
    const matchedPersonalized = PERSONALIZED_COACH_TEMPLATES.some(
      (tpl) => tpl.replace('{name}', expectedPersona) === testMsg
    );
    assert.ok(
      matchedPersonalized,
      `Generated message "${testMsg}" for (${desc}) must match an approved personalized template`
    );

    let previewMsg = '';
    assert.doesNotThrow(() => {
      previewMsg = getVoicePreviewMessage(input as unknown as VoiceLike);
    }, `getVoicePreviewMessage threw for mixed input (${desc})`);

    assert.ok(
      previewMsg.includes(expectedPersona),
      `Preview message for (${desc}) must include persona name "${expectedPersona}": "${previewMsg}"`
    );
    assert.ok(!previewMsg.includes('{name}'), `Preview message for (${desc}) must replace placeholder: "${previewMsg}"`);
    assert.ok(!previewMsg.includes('undefined'), `Preview message for (${desc}) contains "undefined": "${previewMsg}"`);
    assert.ok(!previewMsg.includes('null'), `Preview message for (${desc}) contains "null": "${previewMsg}"`);
  }
});

