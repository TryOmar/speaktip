/**
 * Mock MediaStream, MediaStreamTrack, and MediaRecorder for Node.js unit tests.
 */

export class MockMediaStreamTrack {
  kind = 'audio';
  enabled = true;
  muted = false;
  readyState: 'live' | 'ended' = 'live';
  onended: (() => void) | null = null;
  onmute: (() => void) | null = null;
  onunmute: (() => void) | null = null;

  stop() {
    this.readyState = 'ended';
    if (this.onended) {
      this.onended();
    }
  }

  simulateMute() {
    this.muted = true;
    if (this.onmute) {
      this.onmute();
    }
  }

  simulateUnmute() {
    this.muted = false;
    if (this.onunmute) {
      this.onunmute();
    }
  }
}

export class MockMediaStream {
  private tracks: MockMediaStreamTrack[] = [new MockMediaStreamTrack()];

  getTracks(): MockMediaStreamTrack[] {
    return this.tracks;
  }

  getAudioTracks(): MockMediaStreamTrack[] {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
}

export class MockMediaRecorder {
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  stream: MockMediaStream;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  constructor(stream: MockMediaStream) {
    this.stream = stream;
  }

  static isTypeSupported(): boolean {
    return true;
  }

  start() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    if (this.onstop) {
      this.onstop();
    }
  }

  pause() {
    this.state = 'paused';
  }

  resume() {
    this.state = 'recording';
  }

  simulateDataAvailable(data: Blob) {
    if (this.ondataavailable) {
      this.ondataavailable({ data });
    }
  }
}
