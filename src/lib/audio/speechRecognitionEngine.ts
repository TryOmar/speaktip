/**
 * Robust Speech Recognition Engine for Web Speech API.
 * Solves:
 * 1. Multi-session cursor scoping bug (Bug #1): Resets session word cursor on each session start
 * 2. Destructive watchdog bug (Bug #2): Passive observational liveness only; no aborts on silence pauses
 * 3. Zombie UI state (Bug #3): Deterministic state machine with explicit phases
 * 4. Clause boundary splitting & 850ms silence flush without duplicate emissions
 * 5. Device contention / Graceful degradation for audio-capture errors
 */

export interface SpeechRecognitionResultItemLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionResultItemLike;
}

export interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onaudioend: (() => void) | null;
  onspeechend: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition?: { new (): SpeechRecognitionLike };
    webkitSpeechRecognition?: { new (): SpeechRecognitionLike };
  }
}

export type STTEnginePhase = 'idle' | 'starting' | 'live' | 'recovering' | 'blocked';

export interface STTEngineOptions {
  onFinalUtterance: (text: string, startMs: number, endMs: number) => void;
  getRecordingOffsetMs?: () => number;
  onAudioCaptureContention?: () => void;
  onAudioStarted?: () => void;
  onPhaseChange?: (phase: STTEnginePhase) => void;
  onErrorChange?: (error: string | null) => void;
  onDraftChange?: (draft: string) => void;
  lang?: string;
  maxConsecutiveErrors?: number;
  silenceFlushMs?: number;
  tier1SilenceFlushMs?: number;
  tier2SilenceFlushMs?: number;
  coldStartTimeoutMs?: number;
  voiceEnergyTimeoutMs?: number;
  deafVoiceTimeoutMs?: number;
  recoveryCooldownMs?: number;
  idleRollTimeoutMs?: number;
  runOnMinWords?: number;
  restartDebounceMs?: number;
  recognitionFactory?: () => SpeechRecognitionLike;
}

export const PREROLL_MS = 500;
export const POSTROLL_MS = 300;
export const DEFAULT_SILENCE_FLUSH_MS = 850;
export const DEFAULT_TIER1_SILENCE_FLUSH_MS = 1350;
export const DEFAULT_TIER2_SILENCE_FLUSH_MS = 2200;
export const DEFAULT_COLD_START_TIMEOUT_MS = 5000;
export const DEFAULT_VOICE_ENERGY_TIMEOUT_MS = 6000;
export const DEFAULT_DEAF_VOICE_TIMEOUT_MS = 1800;
export const DEFAULT_RECOVERY_COOLDOWN_MS = 6000;
export const DEFAULT_IDLE_ROLL_TIMEOUT_MS = 45000;
export const RUN_ON_MIN_WORDS = 60;

/**
 * Words that can NEVER syntactically end a sentence or thought under any circumstances,
 * even if the speech recognizer prematurely attaches terminal punctuation to them
 * (e.g., 'even if we.', 'more than.', 'and.', 'without cutting.').
 */
export const STRICT_DANGLING_TAIL_WORDS = new Set<string>([
  // Conjunctions / Relatives
  'and', 'but', 'or', 'so', 'because', 'although', 'though', 'while',
  'if', 'when', 'that', 'which', 'who', 'whom', 'whose', 'where',
  'than', 'as', 'whether', 'until', 'unless',
  // Determiners
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your',
  'our', 'their', 'his', 'her', 'its', 'every', 'each', 'some',
  'any', 'no',
  // Subject Pronouns
  'i', 'we', 'they', 'he', 'she',
  // Auxiliaries / Modifiers / Incompletes
  'am', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
  'would', 'shall', 'should', 'can', 'could', 'may', 'might',
  'must', 'more', 'most', 'very', 'too', 'quite', 'rather',
  'even', 'just', 'only', 'also', 'single', 'cutting',
]);

/**
 * Words that represent syntactically incomplete clause tails.
 * Splitting or pause-flushing at these points leads to fragmented thoughts.
 * Includes all STRICT_DANGLING_TAIL_WORDS plus prepositions and particles.
 */
export const DANGLING_TAIL_WORDS = new Set<string>([
  ...STRICT_DANGLING_TAIL_WORDS,
  // Prepositions / Particles
  'for', 'to', 'of', 'in', 'on', 'at', 'by', 'with', 'from', 'into',
  'without', 'after', 'before', 'under', 'over', 'between', 'through',
  'during', 'about', 'against', 'among',
]);

export function wordsOf(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

export function cleanWord(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9']/g, '').trim();
}

export function isDanglingTail(text: string): boolean {
  const words = wordsOf(text);
  if (words.length === 0) return true;
  const lastWord = cleanWord(words[words.length - 1]);
  return DANGLING_TAIL_WORDS.has(lastWord);
}

export function isStrictDanglingTail(text: string): boolean {
  const words = wordsOf(text);
  if (words.length === 0) return true;
  const lastWord = cleanWord(words[words.length - 1]);
  return STRICT_DANGLING_TAIL_WORDS.has(lastWord);
}

export function isFillerOnly(text: string): boolean {
  const cleaned = text.toLowerCase().replace(/[^a-z\s']/g, '').trim();
  return /^(um+|uh+|er+|ah+|hmm+|mm+|like|you know|i mean)$/i.test(cleaned);
}

export interface ClauseBoundary {
  wordCount: number;
}

/**
 * Clause boundary detection for the Soft Max Length Escape Hatch.
 * Only triggers if pending continuous speech exceeds minWords (default 45+ words).
 * Splits only at a clean conjunction/clause marker where trailing word is not dangling
 * and the remaining tail has at least 5 words.
 */
export function findClauseBoundary(
  text: string,
  minWords = RUN_ON_MIN_WORDS
): ClauseBoundary | null {
  const words = wordsOf(text);
  if (words.length < minWords) return null;

  const markers =
    /\s+(and then|but|so|because|however|therefore|which means|while|although|and|or)\s+/gi;
  let match: RegExpExecArray | null;
  while ((match = markers.exec(text)) !== null) {
    const leadingSlice = text.slice(0, match.index);
    const leadingWords = wordsOf(leadingSlice);
    const remainingCount = words.length - leadingWords.length;

    if (leadingWords.length >= 15 && remainingCount >= 5 && !isDanglingTail(leadingSlice)) {
      return { wordCount: leadingWords.length };
    }
  }

  return null;
}

export const findRunOnClauseBoundary = findClauseBoundary;

function safeUnref(timer: unknown) {
  if (
    typeof timer === 'object' &&
    timer !== null &&
    'unref' in timer &&
    typeof (timer as { unref?: () => void }).unref === 'function'
  ) {
    (timer as { unref: () => void }).unref();
  }
}

export class SpeechRecognitionEngine {
  private phase: STTEnginePhase = 'idle';
  private errorMessage: string | null = null;
  private draftText = '';

  private wantsToListen = false;
  private isEngineActive = false;
  private isStarting = false;
  private isExplicitStop = false;

  private recognitionInstance: SpeechRecognitionLike | null = null;
  private recognitionGeneration = 0;
  private sessionEmittedWordCount = 0;
  private speechOnsetMs: number | null = null;
  private lastResultOffsetMs = 0;
  private lastHeartbeatAt = 0;
  private lastRestartScheduledAt = 0;

  private consecutiveErrors = 0;
  private hasRetriedAudioCapture = false;

  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private tier1Timer: ReturnType<typeof setTimeout> | null = null;
  private tier2Timer: ReturnType<typeof setTimeout> | null = null;
  private coldStartTimer: ReturnType<typeof setTimeout> | null = null;
  private idleRollTimer: ReturnType<typeof setTimeout> | null = null;
  private deafVoiceCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private voiceHangoverTimer: ReturnType<typeof setTimeout> | null = null;

  private hasAudioPipeStarted = false;
  private sessionStartedAt = 0;
  private sessionResultCount = 0;
  private hasAutoHealedDeafSession = false;
  private voiceEnergyStartedAt: number | null = null;
  private lastVoiceDetectedAt: number | null = null;
  private isVoiceActive = false;
  private lastTranscriptionAt = 0;
  private lastDeafRecoveryAt = -Infinity;
  private voiceOnsetDraftWordCount = 0;

  private readonly onFinalUtterance: (text: string, startMs: number, endMs: number) => void;
  private readonly getRecordingOffsetMs?: () => number;
  private readonly onAudioCaptureContention?: () => void;
  private readonly onAudioStarted?: () => void;
  private readonly onPhaseChange?: (phase: STTEnginePhase) => void;
  private readonly onErrorChange?: (error: string | null) => void;
  private readonly onDraftChange?: (draft: string) => void;
  private readonly lang: string;
  private readonly maxConsecutiveErrors: number;
  private readonly tier1SilenceFlushMs: number;
  private readonly tier2SilenceFlushMs: number;
  private readonly coldStartTimeoutMs: number;
  private readonly voiceEnergyTimeoutMs: number;
  private readonly deafVoiceTimeoutMs: number;
  private readonly recoveryCooldownMs: number;
  private readonly idleRollTimeoutMs: number;
  private readonly runOnMinWords: number;
  private readonly restartDebounceMs: number;
  private readonly recognitionFactory?: () => SpeechRecognitionLike;

  constructor(options: STTEngineOptions) {
    this.onFinalUtterance = options.onFinalUtterance;
    this.getRecordingOffsetMs = options.getRecordingOffsetMs;
    this.onAudioCaptureContention = options.onAudioCaptureContention;
    this.onAudioStarted = options.onAudioStarted;
    this.onPhaseChange = options.onPhaseChange;
    this.onErrorChange = options.onErrorChange;
    this.onDraftChange = options.onDraftChange;
    this.lang = options.lang || 'en-US';
    this.maxConsecutiveErrors = options.maxConsecutiveErrors ?? 5;
    this.tier1SilenceFlushMs =
      options.tier1SilenceFlushMs ?? options.silenceFlushMs ?? DEFAULT_TIER1_SILENCE_FLUSH_MS;
    this.tier2SilenceFlushMs =
      options.tier2SilenceFlushMs ??
      (options.silenceFlushMs ? Math.round(options.silenceFlushMs * 1.6) : DEFAULT_TIER2_SILENCE_FLUSH_MS);
    this.coldStartTimeoutMs = options.coldStartTimeoutMs ?? DEFAULT_COLD_START_TIMEOUT_MS;
    this.voiceEnergyTimeoutMs = options.voiceEnergyTimeoutMs ?? DEFAULT_VOICE_ENERGY_TIMEOUT_MS;
    this.deafVoiceTimeoutMs =
      options.deafVoiceTimeoutMs ?? options.voiceEnergyTimeoutMs ?? DEFAULT_DEAF_VOICE_TIMEOUT_MS;
    this.recoveryCooldownMs = options.recoveryCooldownMs ?? DEFAULT_RECOVERY_COOLDOWN_MS;
    this.idleRollTimeoutMs = options.idleRollTimeoutMs ?? DEFAULT_IDLE_ROLL_TIMEOUT_MS;
    this.runOnMinWords = options.runOnMinWords ?? RUN_ON_MIN_WORDS;
    this.restartDebounceMs = options.restartDebounceMs ?? 200;
    this.recognitionFactory = options.recognitionFactory;
  }

  public getPhase(): STTEnginePhase {
    return this.phase;
  }

  public getErrorMessage(): string | null {
    return this.errorMessage;
  }

  public getDraftText(): string {
    return this.draftText;
  }

  public getLastHeartbeatAt(): number {
    return this.lastHeartbeatAt;
  }

  public getLastTranscriptionAt(): number {
    return this.lastTranscriptionAt;
  }

  public getLastDeafRecoveryAt(): number {
    return this.lastDeafRecoveryAt;
  }

  public getIsVoiceActive(): boolean {
    return this.isVoiceActive;
  }

  public isQuiescent(): boolean {
    return (
      this.draftText.trim() === '' &&
      !this.isVoiceActive &&
      this.voiceHangoverTimer === null &&
      this.tier1Timer === null &&
      this.tier2Timer === null
    );
  }

  public isListening(): boolean {
    return this.phase === 'live';
  }

  public isIntentActive(): boolean {
    return this.wantsToListen;
  }

  private setPhase(newPhase: STTEnginePhase) {
    if (this.phase !== newPhase) {
      this.phase = newPhase;
      if (newPhase === 'blocked' || newPhase === 'idle') {
        this.clearIdleRollTimer();
        this.clearDeafVoiceCheckTimer();
        this.clearVoiceHangoverTimer();
      }
      this.onPhaseChange?.(newPhase);
    }
  }

  private setErrorMessage(msg: string | null) {
    if (this.errorMessage !== msg) {
      this.errorMessage = msg;
      this.onErrorChange?.(msg);
    }
  }

  private setDraftText(draft: string) {
    if (this.draftText !== draft) {
      this.draftText = draft;
      this.onDraftChange?.(draft);
      if (draft.trim() === '') {
        this.voiceOnsetDraftWordCount = 0;
        if (this.isQuiescent()) {
          this.armIdleRollTimer();
        }
      } else {
        this.clearIdleRollTimer();
      }
    }
  }

  private updateHeartbeat() {
    this.lastHeartbeatAt = Date.now();
  }

  private clearRestartTimer() {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private clearSilenceFlushTimer() {
    if (this.tier1Timer) {
      clearTimeout(this.tier1Timer);
      this.tier1Timer = null;
    }
    if (this.tier2Timer) {
      clearTimeout(this.tier2Timer);
      this.tier2Timer = null;
    }
  }

  private clearColdStartTimer() {
    if (this.coldStartTimer) {
      clearTimeout(this.coldStartTimer);
      this.coldStartTimer = null;
    }
  }

  private clearIdleRollTimer() {
    if (this.idleRollTimer) {
      clearTimeout(this.idleRollTimer);
      this.idleRollTimer = null;
    }
  }

  private clearDeafVoiceCheckTimer() {
    if (this.deafVoiceCheckTimer) {
      clearTimeout(this.deafVoiceCheckTimer);
      this.deafVoiceCheckTimer = null;
    }
  }

  private clearVoiceHangoverTimer() {
    if (this.voiceHangoverTimer) {
      clearTimeout(this.voiceHangoverTimer);
      this.voiceHangoverTimer = null;
    }
  }

  private armIdleRollTimer(overrideMs?: number) {
    if (!this.wantsToListen || this.isExplicitStop || !this.isEngineActive) {
      this.clearIdleRollTimer();
      return;
    }

    if (!this.isQuiescent()) {
      this.clearIdleRollTimer();
      return;
    }

    if (overrideMs === undefined && this.idleRollTimer !== null) {
      // Countdown is already active and running; do not reset on polling ticks
      return;
    }

    this.clearIdleRollTimer();
    const timeout = overrideMs ?? this.idleRollTimeoutMs;
    if (timeout <= 0) return;

    this.idleRollTimer = setTimeout(() => {
      this.checkAndExecuteIdleRoll();
    }, timeout);
    safeUnref(this.idleRollTimer);
  }

  private checkAndExecuteIdleRoll() {
    this.idleRollTimer = null;
    if (!this.wantsToListen || this.isExplicitStop || !this.isEngineActive) return;

    if (!this.isQuiescent()) {
      // Quiescence violated: strictly suppress rolling
      return;
    }

    const now = Date.now();
    const timeSinceTranscription =
      this.lastTranscriptionAt > 0 ? now - this.lastTranscriptionAt : Infinity;
    const timeSinceVoice =
      this.lastVoiceDetectedAt !== null
        ? now - this.lastVoiceDetectedAt
        : this.sessionStartedAt > 0
          ? now - this.sessionStartedAt
          : Infinity;
    const timeSinceSpeech = Math.min(timeSinceTranscription, timeSinceVoice);

    if (timeSinceSpeech < this.idleRollTimeoutMs) {
      const remaining = Math.max(
        10,
        Math.min(this.idleRollTimeoutMs, this.idleRollTimeoutMs - timeSinceSpeech)
      );
      this.armIdleRollTimer(remaining);
      return;
    }

    console.log('[SpeechEngine] Executing proactive idle session roll under quiescence');
    this.recoverFreshInstance('idle-session-roll');
  }

  private discardRecognitionInstance(abortActive = false) {
    if (!this.recognitionInstance) return;
    const instance = this.recognitionInstance;
    this.recognitionInstance = null;
    try {
      instance.onstart = null;
      instance.onaudiostart = null;
      instance.onsoundstart = null;
      instance.onspeechstart = null;
      instance.onspeechend = null;
      instance.onaudioend = null;
      instance.onresult = null;
      instance.onerror = null;
      instance.onend = null;
    } catch {
      // ignore
    }
    if (abortActive) {
      try {
        instance.abort();
      } catch {
        // ignore
      }
      try {
        instance.stop();
      } catch {
        // ignore
      }
    }
  }

  private markAudioPipeStarted() {
    this.hasAudioPipeStarted = true;
    this.hasRetriedAudioCapture = false;
    this.clearColdStartTimer();
  }

  private checkColdStartWatchdog() {
    if (!this.wantsToListen || this.isExplicitStop) return;
    if (this.hasAudioPipeStarted) return;
    if (this.hasAutoHealedDeafSession) return;

    this.hasAutoHealedDeafSession = true;
    console.warn(
      '[SpeechEngine] Cold-start audio pipe verification failed (no audiostart within 2.5s), auto-recovering with fresh instance'
    );
    this.recoverFreshInstance('cold-start-deaf-pipe');
  }

  public recoverFreshInstance(reason = 'manual-recovery') {
    if (!this.wantsToListen || this.isExplicitStop) return;

    this.clearColdStartTimer();
    this.clearSilenceFlushTimer();
    this.clearRestartTimer();
    this.clearIdleRollTimer();
    this.clearDeafVoiceCheckTimer();
    this.clearVoiceHangoverTimer();

    this.voiceEnergyStartedAt = null;
    this.lastVoiceDetectedAt = Date.now();

    this.discardRecognitionInstance(true);

    this.isEngineActive = false;
    this.isStarting = false;
    this.setPhase('recovering');
    this.scheduleRestart(reason);
  }

  public notifyVoiceActivity(isSpeaking: boolean) {
    if (!this.wantsToListen || this.isExplicitStop) return;

    const now = Date.now();
    this.isVoiceActive = isSpeaking;
    const hangoverMs = Math.min(700, Math.max(10, Math.floor(this.idleRollTimeoutMs / 2)));

    if (isSpeaking) {
      // Speech is active; clear idle roll timer and hangover timer
      this.clearIdleRollTimer();
      this.clearVoiceHangoverTimer();

      if (
        this.voiceEnergyStartedAt === null ||
        (this.lastVoiceDetectedAt !== null && now - this.lastVoiceDetectedAt > hangoverMs)
      ) {
        this.voiceEnergyStartedAt = now;
        this.voiceOnsetDraftWordCount = wordsOf(this.draftText).length;
      }

      this.lastVoiceDetectedAt = now;

      const currentWordCount = wordsOf(this.draftText).length;
      const wordsEmittedSinceOnset = Math.max(0, currentWordCount - this.voiceOnsetDraftWordCount);
      const duration = now - this.voiceEnergyStartedAt;
      const cooldownElapsed = now - this.lastDeafRecoveryAt >= this.recoveryCooldownMs;
      const transcriptionRecent =
        this.lastTranscriptionAt > 0 && now - this.lastTranscriptionAt < this.deafVoiceTimeoutMs;

      if (
        duration >= this.deafVoiceTimeoutMs &&
        wordsEmittedSinceOnset === 0 &&
        !transcriptionRecent &&
        cooldownElapsed
      ) {
        console.warn(
          '[SpeechEngine] Sustained voice energy for >= 1.8s with 0 words emitted; auto-healing deaf transcriber'
        );
        this.lastDeafRecoveryAt = now;
        this.voiceEnergyStartedAt = null;
        this.clearDeafVoiceCheckTimer();
        this.clearVoiceHangoverTimer();
        this.recoverFreshInstance('voice-energy-deaf-recovery');
        return;
      }

      // Ensure watchdog check fires even if notifyVoiceActivity isn't polled continuously
      if (!this.deafVoiceCheckTimer) {
        const neededForDuration = Math.max(10, this.deafVoiceTimeoutMs - duration + 10);
        const neededForCooldown = cooldownElapsed
          ? 0
          : Math.max(10, this.recoveryCooldownMs - (now - this.lastDeafRecoveryAt) + 10);
        const remainingMs = Math.max(neededForDuration, neededForCooldown);

        this.deafVoiceCheckTimer = setTimeout(() => {
          this.deafVoiceCheckTimer = null;
          if (!this.wantsToListen || this.isExplicitStop || !this.isVoiceActive) return;
          const checkNow = Date.now();
          const checkWords = wordsOf(this.draftText).length;
          const checkEmitted = Math.max(0, checkWords - this.voiceOnsetDraftWordCount);
          const checkDuration =
            this.voiceEnergyStartedAt !== null ? checkNow - this.voiceEnergyStartedAt : 0;
          const checkCooldownElapsed = checkNow - this.lastDeafRecoveryAt >= this.recoveryCooldownMs;
          const checkTranscriptionRecent =
            this.lastTranscriptionAt > 0 &&
            checkNow - this.lastTranscriptionAt < this.deafVoiceTimeoutMs;

          if (
            checkDuration >= this.deafVoiceTimeoutMs &&
            checkEmitted === 0 &&
            !checkTranscriptionRecent &&
            checkCooldownElapsed
          ) {
            console.warn(
              '[SpeechEngine] Sustained voice energy watchdog; auto-healing deaf transcriber'
            );
            this.lastDeafRecoveryAt = checkNow;
            this.voiceEnergyStartedAt = null;
            this.clearVoiceHangoverTimer();
            this.recoverFreshInstance('voice-energy-deaf-recovery');
          }
        }, remainingMs);
        safeUnref(this.deafVoiceCheckTimer);
      }
    } else {
      this.clearDeafVoiceCheckTimer();

      if (this.voiceEnergyStartedAt === null) {
        // Voice is already inactive and hangover elapsed; prevent 16 FPS timer churn
        if (this.isQuiescent()) {
          this.armIdleRollTimer();
        }
        return;
      }

      // Voice was active; check if hangover elapsed
      if (this.lastVoiceDetectedAt !== null && now - this.lastVoiceDetectedAt >= hangoverMs) {
        this.clearVoiceHangoverTimer();
        this.voiceEnergyStartedAt = null;
        if (this.isQuiescent()) {
          this.armIdleRollTimer();
        }
      } else if (!this.voiceHangoverTimer) {
        const delay =
          this.lastVoiceDetectedAt !== null
            ? Math.max(10, hangoverMs - (now - this.lastVoiceDetectedAt))
            : hangoverMs;
        this.voiceHangoverTimer = setTimeout(() => {
          this.voiceHangoverTimer = null;
          this.voiceEnergyStartedAt = null;
          if (this.isQuiescent()) {
            this.armIdleRollTimer();
          }
        }, delay);
        safeUnref(this.voiceHangoverTimer);
      }
    }
  }

  private getCurrentOffsetMs(): number {
    return this.getRecordingOffsetMs ? this.getRecordingOffsetMs() : 0;
  }

  public start() {
    this.isExplicitStop = false;
    this.wantsToListen = true;
    this.setErrorMessage(null);
    this.consecutiveErrors = 0;
    this.hasRetriedAudioCapture = false;
    this.hasAutoHealedDeafSession = false;
    this.lastTranscriptionAt = 0;
    this.lastDeafRecoveryAt = -Infinity;
    this.voiceEnergyStartedAt = null;
    this.lastVoiceDetectedAt = Date.now();
    this.clearVoiceHangoverTimer();

    this.discardRecognitionInstance();
    this.startEngineSession('user-start');
  }

  public stop() {
    this.isExplicitStop = true;
    this.wantsToListen = false;
    this.isStarting = false;
    this.isEngineActive = false;
    this.isVoiceActive = false;

    this.clearRestartTimer();
    this.clearSilenceFlushTimer();
    this.clearColdStartTimer();
    this.clearIdleRollTimer();
    this.clearDeafVoiceCheckTimer();
    this.clearVoiceHangoverTimer();
    this.flushPendingInterim();

    this.discardRecognitionInstance(true);

    this.setDraftText('');
    this.setPhase('idle');
  }

  public reset() {
    this.stop();
    this.setErrorMessage(null);
    this.consecutiveErrors = 0;
    this.hasRetriedAudioCapture = false;
    this.hasAutoHealedDeafSession = false;
    this.sessionResultCount = 0;
    this.hasAudioPipeStarted = false;
    this.voiceEnergyStartedAt = null;
    this.lastVoiceDetectedAt = null;
    this.voiceOnsetDraftWordCount = 0;
    this.isVoiceActive = false;
    this.lastDeafRecoveryAt = -Infinity;
    this.lastTranscriptionAt = 0;
    this.sessionEmittedWordCount = 0;
    this.speechOnsetMs = null;
    this.lastResultOffsetMs = 0;
    this.recognitionInstance = null;
  }

  private createInstanceIfNeeded(): SpeechRecognitionLike | null {
    if (this.recognitionInstance) {
      return this.recognitionInstance;
    }

    if (this.recognitionFactory) {
      return this.bindInstanceListeners(this.recognitionFactory());
    }

    let Ctor: { new (): SpeechRecognitionLike } | undefined;
    if (typeof window !== 'undefined') {
      Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    }

    if (!Ctor) {
      this.setErrorMessage('Speech recognition is supported only in Chrome or Edge.');
      this.setPhase('blocked');
      return null;
    }

    const instance = new Ctor();
    instance.continuous = true;
    instance.interimResults = true;
    instance.lang = this.lang;
    instance.maxAlternatives = 1;

    return this.bindInstanceListeners(instance);
  }

  private bindInstanceListeners(instance: SpeechRecognitionLike): SpeechRecognitionLike {
    this.recognitionInstance = instance;
    const generation = ++this.recognitionGeneration;

    instance.onstart = () => {
      if (generation !== this.recognitionGeneration) return;
      this.isStarting = false;
      this.isEngineActive = true;
      this.updateHeartbeat();
      this.setPhase('live');

      // Crucial Ground Truth #1: Reset the per-session word cursor on every onstart!
      this.sessionEmittedWordCount = 0;
      this.speechOnsetMs = null;
      // Note: onstart indicates the software recognition session initialized.
      // Hardware audio pipe lock is confirmed by onaudiostart, onsoundstart, or onresult.

      // Arm idle rolling timer on session start
      this.armIdleRollTimer();
    };

    instance.onaudiostart = () => {
      if (generation !== this.recognitionGeneration) return;
      this.markAudioPipeStarted();
      this.updateHeartbeat();
      this.onAudioStarted?.();
    };

    instance.onsoundstart = () => {
      if (generation !== this.recognitionGeneration) return;
      this.markAudioPipeStarted();
      this.updateHeartbeat();
      this.markSpeechOnset();
      this.onAudioStarted?.();
    };

    instance.onspeechstart = () => {
      if (generation !== this.recognitionGeneration) return;
      this.markAudioPipeStarted();
      this.updateHeartbeat();
      this.markSpeechOnset();
      this.onAudioStarted?.();
    };

    instance.onspeechend = () => {
      if (generation !== this.recognitionGeneration) return;
      this.updateHeartbeat();
    };

    instance.onaudioend = () => {
      if (generation !== this.recognitionGeneration) return;
      this.updateHeartbeat();
    };

    instance.onresult = (event: SpeechRecognitionEventLike) => {
      if (generation !== this.recognitionGeneration || this.isExplicitStop) return;
      this.sessionResultCount++;
      this.markAudioPipeStarted();
      this.updateHeartbeat();
      this.onAudioStarted?.();
      this.consecutiveErrors = 0;
      this.handleRecognitionResult(event);
    };

    instance.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (generation !== this.recognitionGeneration) return;
      this.updateHeartbeat();
      this.handleRecognitionError(event);
    };

    instance.onend = () => {
      if (generation !== this.recognitionGeneration) return;
      this.isEngineActive = false;
      this.isStarting = false;
      this.clearSilenceFlushTimer();
      this.clearColdStartTimer();
      this.clearIdleRollTimer();
      this.clearDeafVoiceCheckTimer();
      this.clearVoiceHangoverTimer();

      // Flush any pending interim speech before the session ends
      this.flushPendingInterim();

      if (!this.wantsToListen || this.isExplicitStop) {
        this.setPhase('idle');
        this.setDraftText('');
        return;
      }

      this.discardRecognitionInstance();

      // Keep-alive restart pattern (Listenify model)
      this.scheduleRestart('onend-auto-recover');
    };

    return instance;
  }

  private markSpeechOnset() {
    if (this.speechOnsetMs === null) {
      this.speechOnsetMs = this.getCurrentOffsetMs();
    }
  }

  private startEngineSession(reason: string) {
    if (!this.wantsToListen || this.isExplicitStop) return;
    if (this.isEngineActive || this.isStarting) return;

    this.clearRestartTimer();
    this.hasAudioPipeStarted = false;
    this.sessionResultCount = 0;
    this.sessionStartedAt = Date.now();
    this.voiceEnergyStartedAt = null;
    if (this.lastVoiceDetectedAt === null) {
      this.lastVoiceDetectedAt = this.sessionStartedAt;
    }

    this.clearColdStartTimer();
    this.coldStartTimer = setTimeout(() => {
      this.coldStartTimer = null;
      this.checkColdStartWatchdog();
    }, this.coldStartTimeoutMs);
    safeUnref(this.coldStartTimer);

    this.discardRecognitionInstance();
    const instance = this.createInstanceIfNeeded();
    if (!instance) return;

    this.isStarting = true;
    this.setPhase(this.phase === 'live' ? 'live' : 'starting');

    try {
      instance.start();
    } catch (err: unknown) {
      this.isStarting = false;
      this.consecutiveErrors++;
      console.warn(`[SpeechEngine] instance.start() threw:`, err);
      this.discardRecognitionInstance(true);
      if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
        this.wantsToListen = false;
        this.isEngineActive = false;
        this.setPhase('blocked');
        this.setErrorMessage('Speech recognition failed to start.');
        return;
      }
      this.scheduleRestart(`start-exception-${reason}`);
    }
  }

  private scheduleRestart(reason: string) {
    if (!this.wantsToListen || this.isExplicitStop) return;

    this.clearRestartTimer();
    this.isEngineActive = false;
    this.isStarting = false;
    this.setPhase('recovering');
    this.lastRestartScheduledAt = Date.now();

    // If clean onend recovery without errors or idle roll, restart immediately (10ms) for gapless continuity!
    let delay =
      (reason.includes('onend') || reason.includes('idle')) && this.consecutiveErrors === 0
        ? 10
        : this.restartDebounceMs;
    if (this.consecutiveErrors > 0) {
      const baseErrorDelay = Math.min(1000, this.restartDebounceMs * 5);
      delay = Math.min(baseErrorDelay * Math.pow(1.5, this.consecutiveErrors), 6000);
    }

    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.wantsToListen || this.isExplicitStop) return;

      this.discardRecognitionInstance();
      this.startEngineSession(`restart-new-instance-${reason}`);
    }, delay);
  }

  private handleRecognitionResult(event: SpeechRecognitionEventLike) {
    const nowOffset = this.getCurrentOffsetMs();
    this.lastResultOffsetMs = nowOffset;
    this.lastTranscriptionAt = Date.now();
    this.clearDeafVoiceCheckTimer();
    this.clearIdleRollTimer();

    const results = event.results;
    const totalCount = results.length;
    let finalText = '';
    let interimText = '';
    let hasNewFinal = false;

    // Incremental processing: separate final results and active interim results
    for (let i = 0; i < totalCount; i++) {
      const res = results[i];
      const text = res?.[0]?.transcript?.trim() ?? '';
      if (!text) continue;

      if (res.isFinal) {
        finalText = finalText ? `${finalText} ${text}` : text;
        if (i >= event.resultIndex) {
          hasNewFinal = true;
        }
      } else {
        interimText = interimText ? `${interimText} ${text}` : text;
      }
    }

    const allText = [finalText, interimText].filter(Boolean).join(' ');
    const allWords = wordsOf(allText);

    // Apply cursor strictly to the active session
    const pendingWords = allWords.slice(this.sessionEmittedWordCount);
    const pendingText = pendingWords.join(' ');

    if (pendingWords.length > 0 && this.speechOnsetMs === null) {
      this.speechOnsetMs = Math.max(0, nowOffset - 650);
    }

    // Expose volatile draft
    this.setDraftText(pendingText);

    // 1. Process new final results if available
    if (hasNewFinal) {
      const finalWords = wordsOf(finalText);
      const pendingFinalWords = finalWords.slice(this.sessionEmittedWordCount);

      if (pendingFinalWords.length > 0) {
        this.processFinalResults(pendingFinalWords, nowOffset);
      }
    }

    // 2. Soft Max Length Escape Hatch:
    // Only force-split continuous run-on speech if it exceeds runOnMinWords (default 60) AND clean boundary exists
    let currentPendingWords = wordsOf(allText).slice(this.sessionEmittedWordCount);
    if (currentPendingWords.length >= this.runOnMinWords) {
      const currentPendingText = currentPendingWords.join(' ');
      const boundary = findRunOnClauseBoundary(currentPendingText, this.runOnMinWords);
      if (boundary && boundary.wordCount > 0) {
        const clauseWords = currentPendingWords.slice(0, boundary.wordCount);
        const clauseText = clauseWords.join(' ');
        this.emitClause(clauseText, boundary.wordCount, nowOffset);
        currentPendingWords = wordsOf(allText).slice(this.sessionEmittedWordCount);
      }
    }

    // Update volatile draft text to reflect what remains uncommitted
    this.setDraftText(currentPendingWords.join(' '));

    // Reset voice energy accumulator and baseline word count since transcription is active
    if (this.voiceEnergyStartedAt !== null) {
      this.voiceOnsetDraftWordCount = wordsOf(this.draftText).length;
      this.voiceEnergyStartedAt = this.lastTranscriptionAt;
    }

    // 3. Reset two-tier silence flush timer if there are still pending words
    if (currentPendingWords.length > 0) {
      this.armSilenceFlushTimer();
    } else {
      this.clearSilenceFlushTimer();
      if (this.isQuiescent()) {
        this.armIdleRollTimer();
      }
    }
  }

  private processFinalResults(pendingFinalWords: string[], nowOffset: number) {
    let remainingWords = [...pendingFinalWords];

    while (remainingWords.length > 0) {
      // Look for candidate terminal punctuation (. ! ?)
      let punctIndex = -1;
      for (let i = 0; i < remainingWords.length; i++) {
        if (/[.!?]["')\]]?$/.test(remainingWords[i])) {
          // If this punctuation occurs at < 4 words (index 0, 1, 2) and there is a subsequent punctuation mark,
          // treat it as an abbreviation / interjection prefix (e.g., 'Dr.', 'Yes.') and keep searching
          if (i + 1 < 4) {
            let hasLaterPunct = false;
            for (let j = i + 1; j < remainingWords.length; j++) {
              if (/[.!?]["')\]]?$/.test(remainingWords[j])) {
                hasLaterPunct = true;
                break;
              }
            }
            if (hasLaterPunct) {
              continue;
            }
          }
          punctIndex = i;
          break;
        }
      }

      if (punctIndex !== -1) {
        const candidateWords = remainingWords.slice(0, punctIndex + 1);
        const candidateText = candidateWords.join(' ');
        // Punctuation split requires >= 4 words and NOT strict dangling tail (e.g., not ending in 'than', 'we', etc.)
        if (candidateWords.length >= 4 && !isStrictDanglingTail(candidateText)) {
          this.emitClause(candidateText, candidateWords.length, nowOffset);
          remainingWords = remainingWords.slice(punctIndex + 1);
          continue;
        } else {
          // Fragment with punctuation (< 4 words or strict dangling tail); hold in pending session buffer
          break;
        }
      } else {
        // No terminal punctuation inside.
        // DO NOT emit mid-thought unpunctuated chunks immediately!
        // Hold in pending session buffer so it merges with subsequent words or commits on silence timer / stop.
        break;
      }
    }
  }

  private armSilenceFlushTimer() {
    this.clearSilenceFlushTimer();
    this.clearIdleRollTimer();

    // Tier 1 — Natural Clause Pause (1350ms default):
    // Only flush if pending words >= 5 AND last word is NOT in DANGLING_TAIL_WORDS
    this.tier1Timer = setTimeout(() => {
      this.tier1Timer = null;
      if (!this.wantsToListen || this.isExplicitStop) return;

      const draft = this.draftText.trim();
      if (!draft) return;

      const words = wordsOf(draft);
      if (words.length >= 5 && !isDanglingTail(draft)) {
        this.clearSilenceFlushTimer();
        this.emitClause(draft, words.length, this.lastResultOffsetMs);
        this.setDraftText('');
      }
    }, this.tier1SilenceFlushMs);

    // Tier 2 — Full Stop / Short Utterance Pause (2200ms default):
    // Flush remaining pending words regardless of length so short commands still commit cleanly
    this.tier2Timer = setTimeout(() => {
      this.tier2Timer = null;
      if (!this.wantsToListen || this.isExplicitStop) return;

      const draft = this.draftText.trim();
      if (!draft) return;

      const words = wordsOf(draft);
      if (words.length === 1 && isFillerOnly(words[0])) {
        this.setDraftText('');
        return;
      }

      if (words.length > 0) {
        this.clearSilenceFlushTimer();
        this.emitClause(draft, words.length, this.lastResultOffsetMs);
        this.setDraftText('');
      }
    }, this.tier2SilenceFlushMs);
  }

  private emitClause(text: string, wordCount: number, endOffsetMs: number) {
    const trimmed = text.trim();
    if (!trimmed || wordCount <= 0) return;

    const now = Math.max(endOffsetMs, 0);
    const onset =
      this.speechOnsetMs !== null
        ? this.speechOnsetMs
        : Math.max(0, now - 1000);

    const safeStartMs = Math.max(0, onset - PREROLL_MS);
    const safeEndMs = Math.max(safeStartMs + 400, now + POSTROLL_MS);

    this.speechOnsetMs = null;
    this.sessionEmittedWordCount += wordCount;

    this.onFinalUtterance(trimmed, Math.round(safeStartMs), Math.round(safeEndMs));
  }

  private flushPendingInterim() {
    const pending = this.draftText.trim();
    if (!pending) return;

    const words = wordsOf(pending);
    if (words.length === 1 && isFillerOnly(words[0])) {
      this.setDraftText('');
      return;
    }

    if (words.length > 0) {
      this.emitClause(pending, words.length, this.lastResultOffsetMs || this.getCurrentOffsetMs());
      this.setDraftText('');
    }
  }

  private handleRecognitionError(event: SpeechRecognitionErrorEventLike) {
    const errorType = event.error;

    if (errorType === 'no-speech' || errorType === 'aborted') {
      // Benign browser events. Browser onend will restart session cleanly.
      return;
    }

    if (errorType === 'not-allowed' || errorType === 'service-not-allowed') {
      this.wantsToListen = false;
      this.isEngineActive = false;
      this.isStarting = false;
      this.setPhase('blocked');
      this.setErrorMessage(
        'Microphone access was denied. Please allow microphone permission in your browser.'
      );
      this.clearRestartTimer();
      this.clearSilenceFlushTimer();
      return;
    }

    if (errorType === 'audio-capture') {
      console.warn('[SpeechEngine] audio-capture error encountered.');
      this.onAudioCaptureContention?.();

      if (!this.hasRetriedAudioCapture) {
        this.hasRetriedAudioCapture = true;
        this.recoverFreshInstance('audio-capture-retry');
        return;
      }

      this.wantsToListen = false;
      this.isEngineActive = false;
      this.setPhase('blocked');
      this.setErrorMessage(
        'Microphone is already in use by another application or capture limit reached.'
      );
      return;
    }

    if (errorType === 'network') {
      this.consecutiveErrors++;
      if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
        this.wantsToListen = false;
        this.isEngineActive = false;
        this.isStarting = false;
        this.clearRestartTimer();
        this.discardRecognitionInstance(true);
        this.setPhase('blocked');
        this.setErrorMessage(
          'Network connection to speech service failed. Please check your internet connection.'
        );
        return;
      }
      this.scheduleRestart('network-retry');
      return;
    }

    // Generic unknown errors
    this.consecutiveErrors++;
    if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
      this.wantsToListen = false;
      this.isEngineActive = false;
      this.isStarting = false;
      this.clearRestartTimer();
      this.discardRecognitionInstance(true);
      this.setPhase('blocked');
      this.setErrorMessage(`Speech recognition error: ${errorType}`);
    } else {
      this.scheduleRestart(`error-${errorType}`);
    }
  }

  /**
   * Passive observational liveness check.
   * Only triggers recovery if intent is active but engine got wedged without starting.
   * NEVER aborts an active healthy recognition session during silence pauses!
   */
  public tickLivenessCheck(now = Date.now()) {
    if (!this.wantsToListen || this.isExplicitStop) return;

    // If engine is active, all is well!
    if (this.isEngineActive) return;

    // If a restart timer is currently pending, let it fire
    if (this.restartTimer) return;

    // If not active and no restart pending for >5s, recover
    if (now - this.lastRestartScheduledAt > 5000) {
      console.warn('[SpeechEngine] Observational monitor detected stalled engine, initiating recovery');
      this.discardRecognitionInstance();
      this.startEngineSession('liveness-monitor-recovery');
    }
  }
}
