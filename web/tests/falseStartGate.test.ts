import { test } from 'node:test';
import assert from 'node:assert';
import { FalseStartGate } from '../src/lib/audio/falseStartGate';

interface EmittedUtterance {
  text: string;
  startMs?: number;
  endMs?: number;
}

test('FalseStartGate: 1-2 words without terminal punctuation is held in pending prefix', () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 200,
  });

  gate.handleUtterance('Yesterday I', 100, 500);

  assert.strictEqual(emitted.length, 0, 'Should not emit 2-word fragment immediately');
  assert.strictEqual(gate.getPendingPrefix(), 'Yesterday I');
  assert.strictEqual(drafts[drafts.length - 1], 'Yesterday I');

  gate.stopListening();
});

test('FalseStartGate: Subsequent continuation merges with held prefix and dispatches', () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 200,
  });

  gate.handleUtterance('Yesterday I', 100, 500);
  assert.strictEqual(emitted.length, 0);

  // Continuation arrives: "went to the store."
  gate.handleUtterance('went to the store.', 600, 1500);

  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Yesterday I went to the store.');
  assert.strictEqual(emitted[0].startMs, 100);
  assert.strictEqual(emitted[0].endMs, 1500);
  assert.strictEqual(gate.getPendingPrefix(), '');
});

test('FalseStartGate: Utterance with terminal punctuation emits immediately', () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 200,
  });

  gate.handleUtterance('Thank you.', 100, 400);

  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Thank you.');
  assert.strictEqual(gate.getPendingPrefix(), '');
});

test('FalseStartGate: Silence timeout flushes short utterance as complete sentence', async () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 50,
  });

  gate.handleUtterance('Testing mic', 0, 500);
  assert.strictEqual(emitted.length, 0);

  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Testing mic');
  assert.strictEqual(gate.getPendingPrefix(), '');
});

test('FalseStartGate: Explicit stop flushes pending prefix immediately', () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 5000,
  });

  gate.handleUtterance('Just checking', 0, 400);
  assert.strictEqual(emitted.length, 0);

  gate.stopListening();

  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Just checking');
  assert.strictEqual(gate.getPendingPrefix(), '');
});

test('FalseStartGate: Interim draft back-off re-arms silence timer without dropping prefix', async () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 60,
  });

  gate.handleUtterance('Wait here', 0, 300);
  assert.strictEqual(emitted.length, 0);

  // User makes a noise: interim draft appears
  gate.handleDraft('some noise');
  assert.strictEqual(drafts[drafts.length - 1], 'Wait here some noise');

  // Recognizer drops draft back to empty without a final result
  gate.handleDraft('');
  assert.strictEqual(drafts[drafts.length - 1], 'Wait here');

  // Wait for re-armed silence timer to expire
  await new Promise((resolve) => setTimeout(resolve, 90));

  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Wait here');
  assert.strictEqual(gate.getPendingPrefix(), '');
});

test('FalseStartGate: Consecutive single words under length 2 stay held until pause or stop', () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 5000,
  });

  gate.handleUtterance('Well', 0, 200);
  assert.strictEqual(emitted.length, 0);
  assert.strictEqual(gate.getPendingPrefix(), 'Well');

  gate.handleUtterance('now', 300, 500);
  assert.strictEqual(emitted.length, 0);
  assert.strictEqual(gate.getPendingPrefix(), 'Well now');

  gate.stopListening();
  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Well now');
});

test('FalseStartGate: Adaptive silence flush triggers within configured adaptive silence window', async () => {
  const emitted: EmittedUtterance[] = [];
  const drafts: string[] = [];

  const gate = new FalseStartGate({
    onEmit: (text, startMs, endMs) => emitted.push({ text, startMs, endMs }),
    onDraftChange: (d) => drafts.push(d),
    silenceTimeoutMs: 5000,
    adaptiveSilenceMs: 60,
  });

  gate.handleUtterance('Hey you', 0, 300);
  assert.strictEqual(emitted.length, 0);

  // Inactive voice triggers adaptive flush in 60ms instead of waiting 5000ms
  await new Promise((resolve) => setTimeout(resolve, 90));

  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Hey you');
  assert.strictEqual(gate.hasPending(), false);
});

test('FalseStartGate: Voice activity prevents premature adaptive flush and notifies silence transitions', async () => {
  const emitted: EmittedUtterance[] = [];

  const gate = new FalseStartGate({
    onEmit: (text) => emitted.push({ text }),
    onDraftChange: () => {},
    silenceTimeoutMs: 5000,
    adaptiveSilenceMs: 60,
  });

  gate.handleUtterance('Hold on');
  assert.strictEqual(emitted.length, 0);

  // User speaks: notify voice activity active
  gate.notifyVoiceActivity(true);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.strictEqual(emitted.length, 0, 'Should not flush while voice is active');

  // Voice drops below threshold
  gate.notifyAudioLevel(0.02, 0.08); // level < threshold -> false
  await new Promise((resolve) => setTimeout(resolve, 90));

  assert.strictEqual(emitted.length, 1);
  assert.strictEqual(emitted[0].text, 'Hold on');
});
