export interface FalseStartGateOptions {
  onEmit: (text: string, startMs?: number, endMs?: number) => void;
  onDraftChange: (draft: string) => void;
  silenceTimeoutMs?: number;
  adaptiveSilenceMs?: number;
}

/**
 * Deterministic False-Start Gating controller for speech recognition.
 * Prevents 1-to-2 word false starts (e.g., "Yesterday I") from creating
 * prematurely fragmented coaching cards while guaranteeing zero data loss
 * through silence timers and explicit stop flushes.
 */
export class FalseStartGate {
  private pendingPrefix = '';
  private pendingStartMs: number | null = null;
  private pendingEndMs: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private adaptiveTimer: ReturnType<typeof setTimeout> | null = null;
  private isIntentActive = true;
  private isVoiceActive = false;
  private readonly onEmit: (text: string, startMs?: number, endMs?: number) => void;
  private readonly onDraftChange: (draft: string) => void;
  private readonly silenceTimeoutMs: number;
  private readonly adaptiveSilenceMs: number;

  constructor(options: FalseStartGateOptions) {
    this.onEmit = options.onEmit;
    this.onDraftChange = options.onDraftChange;
    this.silenceTimeoutMs = options.silenceTimeoutMs ?? 4000;
    this.adaptiveSilenceMs = options.adaptiveSilenceMs ?? 1200;
  }

  public setIntentActive(active: boolean): void {
    this.isIntentActive = active;
  }

  public getPendingPrefix(): string {
    return this.pendingPrefix;
  }

  public hasPending(): boolean {
    return Boolean(this.pendingPrefix.trim());
  }

  public clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.clearAdaptiveTimer();
  }

  public clearAdaptiveTimer(): void {
    if (this.adaptiveTimer) {
      clearTimeout(this.adaptiveTimer);
      this.adaptiveTimer = null;
    }
  }

  private armAdaptiveTimer(): void {
    this.clearAdaptiveTimer();
    this.adaptiveTimer = setTimeout(() => {
      this.flush();
    }, this.adaptiveSilenceMs);
  }

  public notifyVoiceActivity(isSpeaking: boolean): void {
    this.isVoiceActive = isSpeaking;
    if (isSpeaking) {
      this.clearAdaptiveTimer();
    } else if (this.hasPending() && this.isIntentActive && !this.adaptiveTimer) {
      this.armAdaptiveTimer();
    }
  }

  public notifyAudioLevel(level: number, threshold = 0.08): void {
    this.notifyVoiceActivity(level > threshold);
  }

  public flush(fallbackEndMs?: number): void {
    this.clearTimer();
    const text = this.pendingPrefix.trim();
    if (!text) return;

    const startMs = this.pendingStartMs ?? undefined;
    const endMs = this.pendingEndMs ?? fallbackEndMs;

    this.pendingPrefix = '';
    this.pendingStartMs = null;
    this.pendingEndMs = null;

    this.onEmit(text, startMs, endMs);
    this.onDraftChange('');
  }

  public handleUtterance(
    text: string,
    startMs?: number,
    endMs?: number,
    isActive = this.isIntentActive
  ): void {
    const trimmed = text.trim();
    if (!trimmed) return;

    const words = trimmed.split(/\s+/).filter(Boolean);
    const hasTerminalPunct = /[.!?]["')\]]?$/.test(trimmed);

    // If a pending false-start prefix already exists, merge it
    if (this.pendingPrefix) {
      this.clearTimer();
      const mergedText = `${this.pendingPrefix} ${trimmed}`;
      const mergedStart = this.pendingStartMs ?? startMs;
      const mergedEnd = endMs ?? this.pendingEndMs ?? undefined;
      this.pendingPrefix = '';
      this.pendingStartMs = null;
      this.pendingEndMs = null;

      const mergedWords = mergedText.split(/\s+/).filter(Boolean);
      const mergedHasTerminal = /[.!?]["')\]]?$/.test(mergedText);

      if (isActive && mergedWords.length <= 2 && !mergedHasTerminal) {
        this.pendingPrefix = mergedText;
        this.pendingStartMs = mergedStart ?? null;
        this.pendingEndMs = mergedEnd ?? null;
        this.onDraftChange(mergedText);

        this.timer = setTimeout(() => {
          this.flush();
        }, this.silenceTimeoutMs);

        if (!this.isVoiceActive) {
          this.armAdaptiveTimer();
        }
        return;
      }

      this.onEmit(mergedText, mergedStart, mergedEnd);
      this.onDraftChange('');
      return;
    }

    // New short utterance <= 2 words without terminal punctuation while session is active
    if (isActive && words.length <= 2 && !hasTerminalPunct) {
      this.clearTimer();
      this.pendingPrefix = trimmed;
      this.pendingStartMs = startMs ?? null;
      this.pendingEndMs = endMs ?? null;
      this.onDraftChange(trimmed);

      this.timer = setTimeout(() => {
        this.flush();
      }, this.silenceTimeoutMs);

      if (!this.isVoiceActive) {
        this.armAdaptiveTimer();
      }
      return;
    }

    // Standard completed utterance (>= 3 words OR has terminal punctuation OR inactive)
    this.clearTimer();
    this.onEmit(trimmed, startMs, endMs);
    this.onDraftChange('');
  }

  public handleDraft(draft: string, isActive = this.isIntentActive): void {
    const trimmed = draft?.trim() || '';
    if (trimmed) {
      this.clearTimer();
    } else if (this.pendingPrefix && !this.timer && isActive) {
      // Re-arm timer if draft went silent without emitting a final utterance
      this.timer = setTimeout(() => {
        this.flush();
      }, this.silenceTimeoutMs);
      if (!this.isVoiceActive) {
        this.armAdaptiveTimer();
      }
    }

    const fullDraft = this.pendingPrefix
      ? trimmed ? `${this.pendingPrefix} ${trimmed}` : this.pendingPrefix
      : draft;
    this.onDraftChange(fullDraft);
  }

  public stopListening(fallbackEndMs?: number): void {
    this.isIntentActive = false;
    this.flush(fallbackEndMs);
  }

  public reset(): void {
    this.clearTimer();
    this.pendingPrefix = '';
    this.pendingStartMs = null;
    this.pendingEndMs = null;
    this.isIntentActive = true;
    this.isVoiceActive = false;
  }
}
