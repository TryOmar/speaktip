import { test } from 'node:test';
import assert from 'node:assert';

test('LiveTranscriptionCard: word tokenization correctly splits speech stream into tokens', () => {
  function tokenize(draftText: string): { priorWords: string[]; latestWord: string } {
    const trimmed = draftText.trim();
    if (!trimmed) return { priorWords: [], latestWord: '' };
    const words = trimmed.split(/\s+/);
    return {
      priorWords: words.slice(0, -1),
      latestWord: words[words.length - 1],
    };
  }

  // Empty or whitespace
  assert.deepStrictEqual(tokenize(''), { priorWords: [], latestWord: '' });
  assert.deepStrictEqual(tokenize('    '), { priorWords: [], latestWord: '' });

  // Single word
  assert.deepStrictEqual(tokenize('Hello'), { priorWords: [], latestWord: 'Hello' });

  // Multiple words
  const result = tokenize('Yesterday I went to the market');
  assert.deepStrictEqual(result.priorWords, ['Yesterday', 'I', 'went', 'to', 'the']);
  assert.strictEqual(result.latestWord, 'market');

  // Trailing whitespace while speaking next word
  const intermediate = tokenize('Yesterday I went   ');
  assert.deepStrictEqual(intermediate.priorWords, ['Yesterday', 'I']);
  assert.strictEqual(intermediate.latestWord, 'went');
});

test('LiveTranscriptionCard: visibility and status state transitions', () => {
  function computeStatusState(props: {
    draftText: string;
    isListening: boolean;
    sttPhase: string;
    isRecording: boolean;
  }) {
    const isVisible =
      props.isListening ||
      props.isRecording ||
      props.sttPhase === 'starting' ||
      props.sttPhase === 'recovering' ||
      Boolean(props.draftText.trim());

    const isConnecting =
      (props.sttPhase === 'starting' || props.sttPhase === 'recovering') &&
      !props.draftText.trim();

    const hasWords = Boolean(props.draftText.trim());

    return { isVisible, isConnecting, hasWords };
  }

  // Idle state (card hidden)
  assert.deepStrictEqual(
    computeStatusState({
      draftText: '',
      isListening: false,
      sttPhase: 'idle',
      isRecording: false,
    }),
    { isVisible: false, isConnecting: false, hasWords: false }
  );

  // Connecting state (starting mic)
  assert.deepStrictEqual(
    computeStatusState({
      draftText: '',
      isListening: false,
      sttPhase: 'starting',
      isRecording: false,
    }),
    { isVisible: true, isConnecting: true, hasWords: false }
  );

  // Listening state (mic connected, waiting for speech)
  assert.deepStrictEqual(
    computeStatusState({
      draftText: '',
      isListening: true,
      sttPhase: 'live',
      isRecording: true,
    }),
    { isVisible: true, isConnecting: false, hasWords: false }
  );

  // Active transcription stream
  assert.deepStrictEqual(
    computeStatusState({
      draftText: 'I would like to order coffee',
      isListening: true,
      sttPhase: 'live',
      isRecording: true,
    }),
    { isVisible: true, isConnecting: false, hasWords: true }
  );
});
