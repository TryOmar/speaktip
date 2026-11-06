import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import {
  DialogueStateMachine,
  buildPartnerSystemPrompt,
  cleanPartnerJsonResponse,
  ROLE_CONFIGS,
} from '../src/lib/coach/partner';
import { POST as postPartner } from '../src/app/api/coach/partner/route';
import { ConversationalPartner } from '../src/components/ConversationalPartner';

function makeRequest(url: string, method = 'POST', body?: unknown): NextRequest {
  return new NextRequest(new URL(url, 'http://localhost:3000'), {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

// ============================================================================
// PARTNER MODE: Prompt Generation & Role Configurations
// ============================================================================

test('Partner Mode: ROLE_CONFIGS defines valid configurations for all 3 dialogue roles', () => {
  const roles = ['ielts_examiner', 'job_interviewer', 'conversational_partner'] as const;
  for (const r of roles) {
    assert.ok(ROLE_CONFIGS[r], `Config for role ${r} must exist`);
    assert.ok(ROLE_CONFIGS[r].title.length > 0);
    assert.ok(ROLE_CONFIGS[r].stages.length > 0);
    assert.ok(ROLE_CONFIGS[r].maxWordsPerTurn > 0);
  }
});

test('Partner Mode: buildPartnerSystemPrompt generates role-specific directives', () => {
  const promptExaminer = buildPartnerSystemPrompt('ielts_examiner', 'Hometown and Culture');
  assert.ok(promptExaminer.includes('IELTS Speaking Examiner'));
  assert.ok(promptExaminer.includes('Part 1'));
  assert.ok(promptExaminer.includes('Hometown and Culture'));
  assert.ok(promptExaminer.includes('CRITICAL RULES FOR OUTPUT'));

  const promptInterviewer = buildPartnerSystemPrompt('job_interviewer', 'System Architecture');
  assert.ok(promptInterviewer.includes('hiring manager'));
  assert.ok(promptInterviewer.includes('STAR'));

  const promptCasual = buildPartnerSystemPrompt('conversational_partner', 'Travel Experiences');
  assert.ok(promptCasual.includes('conversation partner'));
  assert.ok(promptCasual.includes('Travel Experiences'));
});

// ============================================================================
// PARTNER MODE: JSON Sanitization & Parsing
// ============================================================================

test('Partner Mode: cleanPartnerJsonResponse handles valid JSON and sanitizes feedback', () => {
  const mockJson = JSON.stringify({
    ai_speech_text: 'That is fascinating. What challenges did you face?',
    stage: 'part_2',
    coaching_feedback: {
      has_error: true,
      original: 'I am agree with that.',
      corrected: 'I agree with that.',
      error_span: 'I am agree',
      corrected_span: 'I agree',
      category: 'Grammar',
      reason: '"Agree" is already a verb.',
      better_native_alternative: 'I definitely share that view.',
      turn_pacing_wpm: 130,
      lexical_resource_note: 'Good topic vocabulary',
    },
    is_final_turn: false,
  });

  const parsed = cleanPartnerJsonResponse(mockJson, 'I am agree with that.');
  assert.strictEqual(parsed.ai_speech_text, 'That is fascinating. What challenges did you face?');
  assert.strictEqual(parsed.stage, 'part_2');
  assert.strictEqual(parsed.coaching_feedback.has_error, true);
  assert.strictEqual(parsed.coaching_feedback.corrected, 'I agree with that.');
  assert.strictEqual(parsed.coaching_feedback.turn_pacing_wpm, 130);
  assert.strictEqual(parsed.is_final_turn, false);
});

test('Partner Mode: cleanPartnerJsonResponse handles malformed or fenced JSON gracefully', () => {
  const malformed = '```json\n{"ai_speech_text": "Good to meet you.", "stage": "icebreaker"}\n```';
  const parsed = cleanPartnerJsonResponse(malformed, 'Hello');
  assert.strictEqual(parsed.ai_speech_text, 'Good to meet you.');
  assert.strictEqual(parsed.stage, 'icebreaker');
  assert.strictEqual(parsed.coaching_feedback.has_error, false);

  const broken = 'Random non-json text';
  const fallback = cleanPartnerJsonResponse(broken, 'Test speech');
  assert.ok(fallback.ai_speech_text.length > 0);
  assert.strictEqual(fallback.coaching_feedback.has_error, false);
});

// ============================================================================
// PARTNER MODE: State Machine & Acoustic Interlock Invariants
// ============================================================================

test('Partner Mode: DialogueStateMachine strictly enforces acoustic interlock', async () => {
  const transitions: string[] = [];
  const sm = new DialogueStateMachine({
    echoGuardMs: 30, // fast timer for testing
    onStateChange: (newState) => transitions.push(newState),
  });

  // 1. Initial State
  assert.strictEqual(sm.getState(), 'IDLE');
  assert.strictEqual(sm.canRecord(), false);
  assert.strictEqual(sm.isMuted(), false);

  // 2. Start session -> AI_THINKING
  sm.transition({ type: 'START_SESSION' });
  assert.strictEqual(sm.getState(), 'AI_THINKING');
  assert.strictEqual(sm.isMuted(), true, 'Microphone must be muted while AI is thinking');
  assert.strictEqual(sm.canRecord(), false);

  // 3. LLM reply ready -> AI_SPEAKING
  sm.transition({ type: 'LLM_RESPONSE_READY', text: 'Hello' });
  assert.strictEqual(sm.getState(), 'AI_SPEAKING');
  assert.strictEqual(sm.isMuted(), true, 'Acoustic Interlock Invariant: Microphone must be muted during AI speech');
  assert.strictEqual(sm.canRecord(), false);
  assert.strictEqual(sm.canSpeak(), true);

  // 4. TTS finishes -> USER_TRANSITION (echo-guard deadband)
  sm.transition({ type: 'TTS_COMPLETE' });
  assert.strictEqual(sm.getState(), 'USER_TRANSITION');
  assert.strictEqual(sm.isMuted(), true, 'Microphone must remain muted during echo-guard deadband');
  assert.strictEqual(sm.canRecord(), false);

  // Wait for echo guard to elapse
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.strictEqual(sm.getState(), 'USER_SPEAKING');
  assert.strictEqual(sm.canRecord(), true, 'Microphone opens once echo guard ends');
  assert.strictEqual(sm.isMuted(), false);

  // 5. User speaks and stops -> TURN_PROCESSING
  sm.transition({ type: 'USER_SPEECH_STOP' });
  assert.strictEqual(sm.getState(), 'TURN_PROCESSING');
  assert.strictEqual(sm.canRecord(), false);

  // 6. Turn evaluated -> SESSION_SUMMARY when isFinal
  sm.transition({ type: 'EVALUATION_COMPLETE', isFinal: true });
  assert.strictEqual(sm.getState(), 'SESSION_SUMMARY');

  // 7. Reset -> IDLE
  sm.transition({ type: 'RESET' });
  assert.strictEqual(sm.getState(), 'IDLE');
  sm.dispose();
});

test('Partner Mode: DialogueStateMachine supports barge-in transition from AI_SPEAKING', () => {
  const sm = new DialogueStateMachine();
  sm.transition({ type: 'START_SESSION' });
  sm.transition({ type: 'LLM_RESPONSE_READY', text: 'Hello' });
  assert.strictEqual(sm.getState(), 'AI_SPEAKING');

  // User interrupts (barge in)
  sm.transition({ type: 'BARGE_IN' });
  assert.strictEqual(sm.getState(), 'USER_SPEAKING');
  assert.strictEqual(sm.canRecord(), true);
  sm.dispose();
});

test('Partner Mode: Dialogue initiation sequence progresses cleanly without deadlock', async () => {
  const sm = new DialogueStateMachine({ echoGuardMs: 30 });

  // 1. Session start: IDLE -> AI_THINKING
  sm.transition({ type: 'START_SESSION', topic: 'Hometown' });
  assert.strictEqual(sm.getState(), 'AI_THINKING');
  assert.strictEqual(sm.isMuted(), true);

  // Illegal events in AI_THINKING must be ignored without corrupting state
  sm.transition({ type: 'USER_SPEECH_STOP' });
  assert.strictEqual(sm.getState(), 'AI_THINKING');
  sm.transition({ type: 'EVALUATION_COMPLETE', isFinal: false });
  assert.strictEqual(sm.getState(), 'AI_THINKING');

  // Initial partner greeting arrives: AI_THINKING -> AI_SPEAKING (LLM_RESPONSE_READY)
  sm.transition({ type: 'LLM_RESPONSE_READY', text: 'Hello! Tell me about where you grew up.' });
  assert.strictEqual(sm.getState(), 'AI_SPEAKING');
  assert.strictEqual(sm.isMuted(), true);

  // TTS completes: AI_SPEAKING -> USER_TRANSITION
  sm.transition({ type: 'TTS_COMPLETE' });
  assert.strictEqual(sm.getState(), 'USER_TRANSITION');
  assert.strictEqual(sm.isMuted(), true);

  // Deadband elapses: USER_TRANSITION -> USER_SPEAKING
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.strictEqual(sm.getState(), 'USER_SPEAKING');
  assert.strictEqual(sm.isMuted(), false);
  assert.strictEqual(sm.canRecord(), true);
  sm.dispose();
});

// ============================================================================
// PARTNER MODE: API Route Verification
// ============================================================================

test('Partner Mode API: POST with empty text starts conversation and returns opening turn', async () => {
  const req = makeRequest('/api/coach/partner', 'POST', {
    role: 'ielts_examiner',
    topic: 'Daily Routine',
    userSpeechText: '',
  });

  const res = await postPartner(req);
  assert.strictEqual(res.status, 200);

  const json = await res.json();
  assert.strictEqual(json.success, true);
  assert.ok(typeof json.ai_speech_text === 'string' && json.ai_speech_text.length > 0);
  assert.ok(json.stage);
  assert.strictEqual(typeof json.is_final_turn, 'boolean');
});

test('Partner Mode API: POST with speech text and duration calculates pacing and feedback', async () => {
  const req = makeRequest('/api/coach/partner', 'POST', {
    role: 'job_interviewer',
    topic: 'Engineering Management',
    userSpeechText: 'In my last project I am agree that we made great progress.',
    speechDurationMs: 3000,
  });

  const res = await postPartner(req);
  assert.strictEqual(res.status, 200);

  const json = await res.json();
  assert.strictEqual(json.success, true);
  assert.ok(json.ai_speech_text);
  assert.ok(json.coaching_feedback);
  assert.ok(typeof json.coaching_feedback.turn_pacing_wpm === 'number');
});

// ============================================================================
// PARTNER MODE: UI Component SSR Verification
// ============================================================================

test('Partner Mode Component: renders successfully with accessible role controls', () => {
  const html = renderToStaticMarkup(React.createElement(ConversationalPartner));
  assert.ok(html.includes('Interactive Conversational Partner'));
  assert.ok(html.includes('IELTS Examiner'));
  assert.ok(html.includes('Job Interviewer'));
  assert.ok(html.includes('Casual Partner'));
  assert.ok(html.includes('Start Session'));
});
