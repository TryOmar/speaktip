import { test } from 'node:test';
import assert from 'node:assert';
import { GET } from '../src/app/api/settings/route';

test('Settings API: returns hasGroqKey and maskedKey when GROQ_API_KEY is present in env', async () => {
  const originalKey = process.env.GROQ_API_KEY;
  try {
    process.env.GROQ_API_KEY = 'gsk_1234567890abcdef1234567890abcdef';

    const response = await GET();
    assert.strictEqual(response.status, 200);

    const data = await response.json();

    // Verification 1: hasGroqKey boolean is true
    assert.strictEqual(data.hasGroqKey, true);

    // Verification 2: maskedKey is masked correctly
    assert.strictEqual(typeof data.maskedKey, 'string');
    assert.strictEqual(data.maskedKey.startsWith('gsk_123'), true);
    assert.strictEqual(data.maskedKey.endsWith('cdef'), true);
    assert.strictEqual(data.maskedKey.includes('...'), true);

    // Verification 3: apiKey is NOT returned in plaintext
    assert.strictEqual('apiKey' in data, false, 'apiKey must not be present in settings response');
    assert.strictEqual((data as Record<string, unknown>).apiKey, undefined);

    // Verification 4: full raw key does not appear anywhere in serialized response
    const serialized = JSON.stringify(data);
    assert.strictEqual(
      serialized.includes(process.env.GROQ_API_KEY),
      false,
      'Full API key must never be leaked in serialized response'
    );

    // Default metadata remains intact
    assert.strictEqual(data.activeBackend, process.env.ACTIVE_BACKEND || 'groq');
    assert.strictEqual(data.defaultModel, 'qwen/qwen3.8-27b');
  } finally {
    process.env.GROQ_API_KEY = originalKey;
  }
});

test('Settings API: returns hasGroqKey false and empty maskedKey when GROQ_API_KEY is unset', async () => {
  const originalKey = process.env.GROQ_API_KEY;
  try {
    delete process.env.GROQ_API_KEY;

    const response = await GET();
    assert.strictEqual(response.status, 200);

    const data = await response.json();

    assert.strictEqual(data.hasGroqKey, false);
    assert.strictEqual(data.maskedKey, '');
    assert.strictEqual('apiKey' in data, false);
    assert.strictEqual((data as Record<string, unknown>).apiKey, undefined);
  } finally {
    process.env.GROQ_API_KEY = originalKey;
  }
});

test('Settings API: handles empty string GROQ_API_KEY safely', async () => {
  const originalKey = process.env.GROQ_API_KEY;
  try {
    process.env.GROQ_API_KEY = '';

    const response = await GET();
    assert.strictEqual(response.status, 200);

    const data = await response.json();

    assert.strictEqual(data.hasGroqKey, false);
    assert.strictEqual(data.maskedKey, '');
    assert.strictEqual('apiKey' in data, false);
  } finally {
    process.env.GROQ_API_KEY = originalKey;
  }
});

test('Settings API: returns hasOllama as boolean indicating local Ollama availability', async () => {
  const response = await GET();
  assert.strictEqual(response.status, 200);

  const data = await response.json();
  assert.strictEqual(typeof data.hasOllama, 'boolean');
});
