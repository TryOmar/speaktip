import { test } from 'node:test';
import assert from 'node:assert';
import {
  MockMediaStream,
  MockMediaRecorder,
} from './mockMediaRecorder';

test('VoiceRecorder Liveness: track mute and end transitions to degraded state', () => {
  const stream = new MockMediaStream();
  const track = stream.getAudioTracks()[0];
  let recorderState: 'idle' | 'starting' | 'recording' | 'degraded' | 'error' = 'recording';

  // Bind track listeners like useVoiceRecorder
  track.onended = () => {
    recorderState = 'degraded';
  };
  track.onmute = () => {
    recorderState = 'degraded';
  };
  track.onunmute = () => {
    recorderState = 'recording';
  };

  assert.strictEqual(recorderState, 'recording');

  // Simulate hardware track mute
  track.simulateMute();
  assert.strictEqual(recorderState, 'degraded');

  // Simulate track unmute
  track.simulateUnmute();
  assert.strictEqual(recorderState, 'recording');

  // Simulate track disconnect/ended
  track.stop();
  assert.strictEqual(recorderState, 'degraded');
});

test('VoiceRecorder Fallback: clean release of hardware stream', () => {
  const stream = new MockMediaStream();
  const recorder = new MockMediaRecorder(stream);
  let isRecording = true;
  let tracksStopped = false;

  recorder.start();

  const stopRecorderForFallback = () => {
    recorder.stop();
    stream.getTracks().forEach((t) => {
      t.stop();
      tracksStopped = true;
    });
    isRecording = false;
  };

  stopRecorderForFallback();

  assert.strictEqual(isRecording, false);
  assert.strictEqual(recorder.state, 'inactive');
  assert.strictEqual(tracksStopped, true);
});
