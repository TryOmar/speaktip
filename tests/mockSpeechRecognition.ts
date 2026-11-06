/**
 * Deterministic Mock for browser SpeechRecognition API.
 * Simulates real browser behavior (Chrome/Edge):
 * - starts at index 0 for each recognition session
 * - throws InvalidStateError if start() is called when already running
 * - fires onstart, onresult, onspeechstart, onspeechend, onerror, onend
 */

export interface MockSpeechResultItem {
  transcript: string;
  confidence?: number;
}

export interface MockSpeechResult {
  isFinal: boolean;
  length: number;
  [index: number]: MockSpeechResultItem;
}

export interface MockSpeechResultList {
  length: number;
  [index: number]: MockSpeechResult;
}

export interface MockSpeechRecognitionEvent {
  resultIndex: number;
  results: MockSpeechResultList;
}

export interface MockSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

export class MockSpeechRecognitionInstance {
  continuous = true;
  interimResults = true;
  lang = 'en-US';
  maxAlternatives = 1;

  onstart: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  onresult: ((event: MockSpeechRecognitionEvent) => void) | null = null;
  onerror: ((event: MockSpeechRecognitionErrorEvent) => void) | null = null;
  onend: (() => void) | null = null;
  onsoundstart: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onaudioend: (() => void) | null = null;
  onspeechend: (() => void) | null = null;

  isRunning = false;
  abortCallCount = 0;
  stopCallCount = 0;
  startCallCount = 0;

  // Session results list (always starts empty / at index 0 for each new browser session)
  private currentResults: MockSpeechResult[] = [];

  start() {
    this.startCallCount++;
    if (this.isRunning) {
      const err = new Error("Failed to execute 'start' on 'SpeechRecognition': recognition has already started.");
      err.name = 'InvalidStateError';
      throw err;
    }
    this.isRunning = true;
    this.currentResults = [];
  }

  stop() {
    this.stopCallCount++;
    if (this.isRunning) {
      this.isRunning = false;
      if (this.onend) {
        this.onend();
      }
    }
  }

  abort() {
    this.abortCallCount++;
    if (this.isRunning) {
      this.isRunning = false;
      if (this.onerror) {
        this.onerror({ error: 'aborted' });
      }
      if (this.onend) {
        this.onend();
      }
    }
  }

  // Test simulation helpers
  simulateStart() {
    if (this.onstart) {
      this.onstart();
    }
  }

  simulateAudioStart() {
    if (this.onaudiostart) {
      this.onaudiostart();
    }
  }

  simulateSoundStart() {
    if (this.onsoundstart) {
      this.onsoundstart();
    }
  }

  simulateSpeechStart() {
    if (this.onspeechstart) {
      this.onspeechstart();
    }
  }

  simulateSpeechEnd() {
    if (this.onspeechend) {
      this.onspeechend();
    }
  }

  simulateResult(items: { transcript: string; isFinal: boolean }[], resultIndex?: number) {
    let startIndex = this.currentResults.length;
    if (typeof resultIndex === 'number') {
      startIndex = resultIndex;
      this.currentResults.length = startIndex;
    } else if (
      this.currentResults.length > 0 &&
      !this.currentResults[this.currentResults.length - 1].isFinal
    ) {
      startIndex = this.currentResults.length - 1;
      this.currentResults.length = startIndex;
    }

    for (const item of items) {
      const resultObj: MockSpeechResult = {
        isFinal: item.isFinal,
        length: 1,
        0: { transcript: item.transcript, confidence: 0.95 },
      };
      this.currentResults.push(resultObj);
    }

    const resultsList: MockSpeechResultList = {
      length: this.currentResults.length,
    };
    for (let i = 0; i < this.currentResults.length; i++) {
      resultsList[i] = this.currentResults[i];
    }

    const event: MockSpeechRecognitionEvent = {
      resultIndex: startIndex,
      results: resultsList,
    };

    if (this.onresult) {
      this.onresult(event);
    }
  }

  simulateError(error: string, message?: string) {
    if (this.onerror) {
      this.onerror({ error, message });
    }
  }

  simulateEnd() {
    this.isRunning = false;
    if (this.onend) {
      this.onend();
    }
  }
}
