import { test } from 'node:test';
import assert from 'node:assert';
import {
  isSynonymOrIdentical,
  sanitizeCoachFeedback,
  type CoachFeedbackLike,
} from '../src/lib/coach/diffValidator';

test('Coach Safeguards: Short fragment <= 3 words marked accurate and clears better_native_alternative', () => {
  const feedback: CoachFeedbackLike = {
    has_error: true,
    original: 'Some new equipment',
    corrected: 'Some new gear',
    error_span: 'equipment',
    corrected_span: 'gear',
    category: 'Phrasing',
    reason: 'Gear is more casual.',
    better_native_alternative: 'Some new gear',
  };

  const sanitized = sanitizeCoachFeedback(feedback, 'Some new equipment');
  assert.strictEqual(sanitized.has_error, false);
  assert.strictEqual(sanitized.better_native_alternative, '');
  assert.strictEqual(sanitized.error_span, '');
  assert.strictEqual(sanitized.corrected_span, '');
  assert.strictEqual(sanitized.reason, '');
  assert.strictEqual(sanitized.corrected, 'Some new equipment');
});

test('Coach Safeguards: Short fragment <= 3 words with severe grammar/verb tense error is preserved', () => {
  const feedback: CoachFeedbackLike = {
    has_error: true,
    original: 'I goes',
    corrected: 'I go',
    error_span: 'goes',
    corrected_span: 'go',
    category: 'Verb Tense',
    reason: 'Subject-verb agreement error with first person pronoun.',
    better_native_alternative: 'I go',
  };

  const sanitized = sanitizeCoachFeedback(feedback, 'I goes');
  assert.strictEqual(sanitized.has_error, true);
  assert.strictEqual(sanitized.category, 'Verb Tense');
  assert.strictEqual(sanitized.corrected, 'I go');
});

test('Coach Safeguards: Accurate sentence (has_error = false) with single-word synonym clears better_native_alternative', () => {
  const feedback: CoachFeedbackLike = {
    has_error: false,
    original: 'I went to the store today.',
    corrected: 'I went to the store today.',
    error_span: '',
    corrected_span: '',
    category: '',
    reason: '',
    better_native_alternative: 'I went to the shop today.',
  };

  const sanitized = sanitizeCoachFeedback(feedback, 'I went to the store today.');
  assert.strictEqual(sanitized.has_error, false);
  assert.strictEqual(sanitized.better_native_alternative, '');
});

test('Coach Safeguards: Accurate sentence with identical phrasing clears better_native_alternative', () => {
  const feedback: CoachFeedbackLike = {
    has_error: false,
    original: 'I am learning English.',
    corrected: 'I am learning English.',
    error_span: '',
    corrected_span: '',
    category: '',
    reason: '',
    better_native_alternative: 'I am learning English',
  };

  const sanitized = sanitizeCoachFeedback(feedback, 'I am learning English.');
  assert.strictEqual(sanitized.has_error, false);
  assert.strictEqual(sanitized.better_native_alternative, '');
});

test('Coach Safeguards: Punctuation-only diff clears has_error and synonym alternative', () => {
  const feedback: CoachFeedbackLike = {
    has_error: true,
    original: 'we are ready',
    corrected: 'We are ready.',
    error_span: 'we',
    corrected_span: 'We',
    category: 'Grammar',
    reason: 'Capitalize first letter.',
    better_native_alternative: 'We are ready',
  };

  const sanitized = sanitizeCoachFeedback(feedback, 'we are ready');
  assert.strictEqual(sanitized.has_error, false);
  assert.strictEqual(sanitized.better_native_alternative, '');
  assert.strictEqual(sanitized.error_span, '');
  assert.strictEqual(sanitized.corrected_span, '');
});

test('Coach Safeguards: isSynonymOrIdentical detects identical text and single-word swaps', () => {
  assert.strictEqual(isSynonymOrIdentical('Some new equipment', 'Some new gear'), true);
  assert.strictEqual(isSynonymOrIdentical('I like this place', 'I love this place'), true);
  assert.strictEqual(isSynonymOrIdentical('Thank you very much', 'Thank you so much'), true);
  assert.strictEqual(isSynonymOrIdentical('Hello world.', 'Hello world'), true);
  assert.strictEqual(isSynonymOrIdentical('I am very happy', "I'm very happy"), true);
  assert.strictEqual(isSynonymOrIdentical("I don't know that", 'I do not know that'), true);
  assert.strictEqual(isSynonymOrIdentical('', ''), true);
});
