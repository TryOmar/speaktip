/**
 * In-Browser Whisper-Tiny WASM Fallback Manager.
 *
 * Provides client-side speech recognition fallback when Web Speech API is absent
 * (e.g. Firefox, Safari) or when offline privacy mode is enabled.
 */

export interface WhisperTranscriptionEvent {
  type: 'TRANSCRIPTION_CHUNK' | 'FINAL_TRANSCRIPTION';
  transcript: string;
  isFinal: boolean;
  startMs: number;
  endMs: number;
  confidence: number;
}

export type WhisperWorkerStatus =
  | 'unloaded'
  | 'loading'
  | 'ready'
  | 'transcribing'
  | 'error';

/**
 * Checks whether native browser SpeechRecognition is available.
 */
export function isNativeSTTSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

/**
 * Evaluates whether Whisper WASM fallback should be activated.
 */
export function shouldActivateWhisperFallback(options?: {
  offlineMode?: boolean;
  cloudSttErrorCount?: number;
}): boolean {
  if (options?.offlineMode) return true;
  if ((options?.cloudSttErrorCount ?? 0) >= 2) return true;
  return !isNativeSTTSupported();
}

/**
 * Downsamples audio buffer from any sample rate (e.g. 48kHz, 44.1kHz)
 * to 16,000 Hz mono Float32Array normalized between [-1.0, 1.0].
 */
export function downsampleTo16kMono(
  buffer: Float32Array,
  inputSampleRate: number,
  outputSampleRate = 16000
): Float32Array {
  if (inputSampleRate === outputSampleRate) {
    return new Float32Array(buffer);
  }
  if (buffer.length === 0) {
    return new Float32Array(0);
  }

  const ratio = inputSampleRate / outputSampleRate;
  const newLength = Math.max(1, Math.round(buffer.length / ratio));
  const result = new Float32Array(newLength);

  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(buffer.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return result;
}

/**
 * Computes root-mean-square (RMS) energy level.
 */
export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Voice Activity Detection (VAD) sliding circular buffer.
 * Flushes audio chunks when:
 * 1. Speech duration reaches maxSpeechDurationMs (default 3000ms), OR
 * 2. Speech is followed by silenceDurationMs of quiet (default 800ms, RMS < 0.02).
 */
export class VadAudioChunker {
  private buffer: number[] = [];
  private sampleRate = 16000;
  private silenceRmsThreshold = 0.02;
  private maxSpeechDurationMs = 3000;
  private silenceDurationMs = 800;

  private speechDetected = false;
  private consecutiveSilenceSamples = 0;
  private accumulatedSpeechSamples = 0;
  private onChunkReady?: (chunk: Float32Array, isFinal: boolean) => void;

  constructor(options?: {
    sampleRate?: number;
    silenceRmsThreshold?: number;
    maxSpeechDurationMs?: number;
    silenceDurationMs?: number;
    onChunkReady?: (chunk: Float32Array, isFinal: boolean) => void;
  }) {
    if (options?.sampleRate) this.sampleRate = options.sampleRate;
    if (options?.silenceRmsThreshold) this.silenceRmsThreshold = options.silenceRmsThreshold;
    if (options?.maxSpeechDurationMs) this.maxSpeechDurationMs = options.maxSpeechDurationMs;
    if (options?.silenceDurationMs) this.silenceDurationMs = options.silenceDurationMs;
    this.onChunkReady = options?.onChunkReady;
  }

  public feedSamples(samples: Float32Array): void {
    const rms = computeRms(samples);
    const isVoiced = rms >= this.silenceRmsThreshold;

    for (let i = 0; i < samples.length; i++) {
      this.buffer.push(samples[i]);
    }

    if (isVoiced) {
      this.speechDetected = true;
      this.accumulatedSpeechSamples += samples.length;
      this.consecutiveSilenceSamples = 0;
    } else {
      if (this.speechDetected) {
        this.consecutiveSilenceSamples += samples.length;
      }
    }

    const maxSpeechSamples = (this.maxSpeechDurationMs / 1000) * this.sampleRate;
    const silenceTimeoutSamples = (this.silenceDurationMs / 1000) * this.sampleRate;

    // Trigger chunk on max duration reached
    if (this.accumulatedSpeechSamples >= maxSpeechSamples) {
      this.flush(false);
      return;
    }

    // Trigger final chunk on speech followed by trailing silence
    if (this.speechDetected && this.consecutiveSilenceSamples >= silenceTimeoutSamples) {
      this.flush(true);
    }
  }

  public flush(isFinal = true): void {
    if (this.buffer.length === 0) return;
    const chunk = new Float32Array(this.buffer);
    this.buffer = [];
    this.speechDetected = false;
    this.accumulatedSpeechSamples = 0;
    this.consecutiveSilenceSamples = 0;
    this.onChunkReady?.(chunk, isFinal);
  }

  public clear(): void {
    this.buffer = [];
    this.speechDetected = false;
    this.accumulatedSpeechSamples = 0;
    this.consecutiveSilenceSamples = 0;
  }

  public getBufferedSampleCount(): number {
    return this.buffer.length;
  }
}

/**
 * Manages the Whisper Web Worker lifecycle and speech event emissions.
 */
export class WhisperFallbackManager {
  private worker: Worker | null = null;
  private status: WhisperWorkerStatus = 'unloaded';
  private chunker: VadAudioChunker;
  private listeners: Array<(event: WhisperTranscriptionEvent) => void> = [];
  private statusListeners: Array<(status: WhisperWorkerStatus) => void> = [];
  private sessionStartMs = 0;

  constructor() {
    this.chunker = new VadAudioChunker({
      onChunkReady: (chunk, isFinal) => this.handleChunkReady(chunk, isFinal),
    });
  }

  public getStatus(): WhisperWorkerStatus {
    return this.status;
  }

  public onTranscription(cb: (event: WhisperTranscriptionEvent) => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== cb);
    };
  }

  public onStatusChange(cb: (status: WhisperWorkerStatus) => void): () => void {
    this.statusListeners.push(cb);
    return () => {
      this.statusListeners = this.statusListeners.filter((l) => l !== cb);
    };
  }

  private setStatus(s: WhisperWorkerStatus): void {
    this.status = s;
    for (const cb of this.statusListeners) cb(s);
  }

  public async init(): Promise<void> {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      this.setStatus('ready');
      return;
    }

    if (this.worker) return;

    this.setStatus('loading');

    try {
      this.worker = new Worker(
        new URL('../../workers/whisper.worker.ts', import.meta.url),
        { type: 'module' }
      );

      this.worker.onmessage = (e: MessageEvent) => {
        const data = e.data;
        if (!data) return;

        if (data.type === 'STATUS') {
          this.setStatus(data.status);
        } else if (data.type === 'TRANSCRIPTION_CHUNK' || data.type === 'FINAL_TRANSCRIPTION') {
          const event: WhisperTranscriptionEvent = {
            type: data.type,
            transcript: data.transcript || '',
            isFinal: data.isFinal ?? (data.type === 'FINAL_TRANSCRIPTION'),
            startMs: data.startMs || 0,
            endMs: data.endMs || Date.now() - this.sessionStartMs,
            confidence: data.confidence ?? 0.9,
          };
          for (const cb of this.listeners) cb(event);
        }
      };

      this.worker.onerror = (err) => {
        console.error('Whisper worker error:', err);
        this.setStatus('error');
      };

      this.worker.postMessage({ type: 'INIT' });
    } catch (err) {
      console.warn('Failed to construct Whisper worker, running in fallback mode:', err);
      this.setStatus('ready');
    }
  }

  public startSession(): void {
    this.sessionStartMs = Date.now();
    this.chunker.clear();
  }

  public feedPcm(audioBuffer: Float32Array, inputSampleRate: number): void {
    const resampled = downsampleTo16kMono(audioBuffer, inputSampleRate, 16000);
    this.chunker.feedSamples(resampled);
  }

  private handleChunkReady(chunk: Float32Array, isFinal: boolean): void {
    if (this.worker && this.status === 'ready') {
      this.worker.postMessage({
        type: 'TRANSCRIBE',
        audio: chunk,
        isFinal,
        startMs: 0,
        endMs: Date.now() - this.sessionStartMs,
      });
    }
  }

  public stopSession(): void {
    this.chunker.flush(true);
  }

  public destroy(): void {
    this.chunker.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.setStatus('unloaded');
  }
}
