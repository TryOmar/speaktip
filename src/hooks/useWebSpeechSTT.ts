'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  SpeechRecognitionEngine,
  type STTEnginePhase,
} from '@/lib/audio/speechRecognitionEngine';
import { FalseStartGate } from '@/lib/audio/falseStartGate';

export type { STTEnginePhase };

export interface UseWebSpeechSTTOptions {
  onFinalUtterance: (text: string, startMs?: number, endMs?: number) => void;
  getRecordingOffsetMs?: () => number;
  onAudioCaptureContention?: () => void;
  onAudioStarted?: () => void;
  lang?: string;
  enabled?: boolean;
  audioStream?: MediaStream | null;
  audioLevel?: number;
  coldStartTimeoutMs?: number;
  voiceEnergyTimeoutMs?: number;
  deafVoiceTimeoutMs?: number;
  recoveryCooldownMs?: number;
  idleRollTimeoutMs?: number;
  tier1SilenceFlushMs?: number;
  tier2SilenceFlushMs?: number;
  falseStartSilenceFlushMs?: number;
}

export interface UseWebSpeechSTTReturn {
  isListening: boolean;
  phase: STTEnginePhase;
  interimText: string;
  draftText: string;
  isSupported: boolean;
  errorMessage: string | null;
  lastHeartbeatAt: number;
  startListening: () => void;
  stopListening: () => void;
  toggleListening: () => void;
  resetEngine: () => void;
  recoverFreshInstance: (reason?: string) => void;
  notifyVoiceActivity: (isSpeaking: boolean) => void;
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
  released?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  onrelease?: (() => void) | null;
}

export function useWebSpeechSTT({
  onFinalUtterance,
  getRecordingOffsetMs,
  onAudioCaptureContention,
  onAudioStarted,
  lang = 'en-US',
  enabled = true,
  audioStream,
  audioLevel,
  coldStartTimeoutMs,
  voiceEnergyTimeoutMs,
  deafVoiceTimeoutMs,
  recoveryCooldownMs,
  idleRollTimeoutMs,
  tier1SilenceFlushMs,
  tier2SilenceFlushMs,
  falseStartSilenceFlushMs,
}: UseWebSpeechSTTOptions): UseWebSpeechSTTReturn {
  const [phase, setPhase] = useState<STTEnginePhase>('idle');
  const [interimText, setInterimText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<number>(0);

  const [isSupported] = useState(() => {
    if (typeof window === 'undefined') return true;
    return Boolean(window.SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);
  });

  const engineRef = useRef<SpeechRecognitionEngine | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const livenessIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const animFrameDraftRef = useRef<number | null>(null);
  const pendingDraftRef = useRef<string>('');

  const pendingPrefixRef = useRef<string>('');
  const gateRef = useRef<FalseStartGate | null>(null);

  const onFinalCallbackRef = useRef(onFinalUtterance);
  const getOffsetRef = useRef(getRecordingOffsetMs);
  const onContentionRef = useRef(onAudioCaptureContention);
  const onAudioStartedRef = useRef(onAudioStarted);
  const enabledRef = useRef(enabled);
  const langRef = useRef(lang);

  const getOrCreateGate = useCallback(() => {
    if (gateRef.current) return gateRef.current;
    const gate = new FalseStartGate({
      onEmit: (text, startMs, endMs) => {
        pendingPrefixRef.current = '';
        onFinalCallbackRef.current(text, startMs, endMs);
        setInterimText('');
        pendingDraftRef.current = '';
      },
      onDraftChange: (draft) => {
        pendingDraftRef.current = draft;
        pendingPrefixRef.current = gateRef.current?.getPendingPrefix() ?? '';
        if (!animFrameDraftRef.current && typeof window !== 'undefined') {
          animFrameDraftRef.current = window.requestAnimationFrame(() => {
            animFrameDraftRef.current = null;
            setInterimText(pendingDraftRef.current);
          });
        }
      },
      silenceTimeoutMs: falseStartSilenceFlushMs ?? 4000,
    });
    gateRef.current = gate;
    return gate;
  }, [falseStartSilenceFlushMs]);

  useEffect(() => {
    onFinalCallbackRef.current = onFinalUtterance;
  }, [onFinalUtterance]);

  useEffect(() => {
    getOffsetRef.current = getRecordingOffsetMs;
  }, [getRecordingOffsetMs]);

  useEffect(() => {
    onContentionRef.current = onAudioCaptureContention;
  }, [onAudioCaptureContention]);

  useEffect(() => {
    onAudioStartedRef.current = onAudioStarted;
  }, [onAudioStarted]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  // Audio level voice-activity monitoring
  useEffect(() => {
    if (typeof audioLevel === 'number') {
      const active = audioLevel > 0.08;
      engineRef.current?.notifyVoiceActivity(active);
      gateRef.current?.notifyVoiceActivity(active);
    }
  }, [audioLevel]);

  // Passive hardware stream voice-activity monitoring
  useEffect(() => {
    if (!audioStream) return;
    let isMounted = true;
    let audioCtx: AudioContext | null = null;
    let animFrame: number | null = null;

    try {
      type WindowWithWebkitAudio = Window & {
        webkitAudioContext?: typeof AudioContext;
      };
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as WindowWithWebkitAudio).webkitAudioContext;
      if (!AudioCtx) return;

      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(audioStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      let lastCheckMs = 0;
      const checkEnergy = (timestamp: number) => {
        if (!isMounted || !analyser) return;

        // Throttle frequency check to ~16 FPS (60ms) to save CPU and eliminate main-thread lag
        if (timestamp - lastCheckMs >= 60) {
          lastCheckMs = timestamp;
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;
          const normalized = avg / 128.0;
          const isVoiceActive = normalized > 0.08;
          engineRef.current?.notifyVoiceActivity(isVoiceActive);
          gateRef.current?.notifyVoiceActivity(isVoiceActive);
        }

        if (isMounted) {
          animFrame = requestAnimationFrame(checkEnergy);
        }
      };

      animFrame = requestAnimationFrame(checkEnergy);
    } catch (err) {
      console.warn('[useWebSpeechSTT] Audio energy monitor setup error:', err);
    }

    return () => {
      isMounted = false;
      if (animFrame) cancelAnimationFrame(animFrame);
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
      }
    };
  }, [audioStream]);

  const requestWakeLock = useCallback(async () => {
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        if (!wakeLockRef.current || wakeLockRef.current.released) {
          const navWakeLock = (
            navigator as unknown as {
              wakeLock?: { request(type: string): Promise<WakeLockSentinelLike> };
            }
          ).wakeLock;

          if (navWakeLock) {
            const sentinel = await navWakeLock.request('screen');
            wakeLockRef.current = sentinel;

            const handleRelease = () => {
              if (wakeLockRef.current === sentinel) {
                wakeLockRef.current = null;
              }
            };

            if (sentinel.addEventListener) {
              sentinel.addEventListener('release', handleRelease);
            } else {
              sentinel.onrelease = handleRelease;
            }
          }
        }
      } catch {
        // WakeLock request can fail if low battery or permission denied; ignore gracefully
      }
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // ignore
      }
      wakeLockRef.current = null;
    }
  }, []);

  // Initialize or re-create engine instance with stable callbacks
  const getOrCreateEngine = useCallback(() => {
    if (engineRef.current) return engineRef.current;

    const engine = new SpeechRecognitionEngine({
      onFinalUtterance: (text, startMs, endMs) => {
        const gate = getOrCreateGate();
        const isActive = engineRef.current?.isIntentActive() ?? false;
        gate.handleUtterance(text, startMs, endMs, isActive);
        pendingPrefixRef.current = gate.getPendingPrefix();
      },
      getRecordingOffsetMs: () => {
        return getOffsetRef.current ? getOffsetRef.current() : 0;
      },
      onAudioCaptureContention: () => {
        onContentionRef.current?.();
      },
      onAudioStarted: () => {
        onAudioStartedRef.current?.();
      },
      onPhaseChange: (newPhase) => {
        setPhase(newPhase);
        if (newPhase === 'live') {
          void requestWakeLock();
        } else if (newPhase === 'idle' || newPhase === 'blocked') {
          void releaseWakeLock();
        }
      },
      onErrorChange: (err) => {
        setErrorMessage(err);
      },
      onDraftChange: (draft) => {
        const gate = getOrCreateGate();
        const isActive = engineRef.current?.isIntentActive() ?? false;
        gate.handleDraft(draft, isActive);
        pendingPrefixRef.current = gate.getPendingPrefix();
      },
      lang: langRef.current,
      coldStartTimeoutMs,
      voiceEnergyTimeoutMs,
      deafVoiceTimeoutMs,
      recoveryCooldownMs,
      idleRollTimeoutMs,
      tier1SilenceFlushMs,
      tier2SilenceFlushMs,
    });

    engineRef.current = engine;
    return engine;
  }, [
    coldStartTimeoutMs,
    voiceEnergyTimeoutMs,
    deafVoiceTimeoutMs,
    recoveryCooldownMs,
    idleRollTimeoutMs,
    tier1SilenceFlushMs,
    tier2SilenceFlushMs,
    requestWakeLock,
    releaseWakeLock,
    getOrCreateGate,
  ]);

  const startListening = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!enabledRef.current) return;

    const gate = getOrCreateGate();
    gate.setIntentActive(true);

    const engine = getOrCreateEngine();
    engine.start();

    // Start passive observational monitor
    if (!livenessIntervalRef.current) {
      livenessIntervalRef.current = setInterval(() => {
        if (engineRef.current) {
          engineRef.current.tickLivenessCheck();
          setLastHeartbeatAt(engineRef.current.getLastHeartbeatAt());
        }
      }, 4000);
    }
  }, [getOrCreateEngine, getOrCreateGate]);

  const stopListening = useCallback(() => {
    if (livenessIntervalRef.current) {
      clearInterval(livenessIntervalRef.current);
      livenessIntervalRef.current = null;
    }

    if (animFrameDraftRef.current && typeof window !== 'undefined') {
      window.cancelAnimationFrame(animFrameDraftRef.current);
      animFrameDraftRef.current = null;
    }

    if (engineRef.current) {
      engineRef.current.stop();
    }

    // Flush any remaining pending false-start buffer immediately on stop
    const gate = getOrCreateGate();
    const fallbackEnd = getOffsetRef.current ? getOffsetRef.current() : undefined;
    gate.stopListening(fallbackEnd);
    pendingPrefixRef.current = '';

    setInterimText('');
    pendingDraftRef.current = '';
    void releaseWakeLock();
  }, [getOrCreateGate, releaseWakeLock]);

  const resetEngine = useCallback(() => {
    gateRef.current?.reset();
    pendingPrefixRef.current = '';
    stopListening();
    if (engineRef.current) {
      engineRef.current.reset();
      engineRef.current = null;
    }
    setPhase('idle');
    setErrorMessage(null);
    setInterimText('');
    setLastHeartbeatAt(0);
  }, [stopListening]);

  const toggleListening = useCallback(() => {
    if (phase === 'live' || phase === 'starting' || phase === 'recovering') {
      stopListening();
    } else {
      startListening();
    }
  }, [phase, startListening, stopListening]);

  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Handle visibilitychange to re-acquire wake lock and recover if needed
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        const isLiveOrActive =
          phaseRef.current === 'live' ||
          Boolean(engineRef.current?.isIntentActive());
        if (isLiveOrActive) {
          void requestWakeLock();
          engineRef.current?.tickLivenessCheck();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [requestWakeLock]);

  // Handle enabled prop toggling off
  useEffect(() => {
    if (!enabled && engineRef.current?.isIntentActive()) {
      engineRef.current.stop();
    }
  }, [enabled]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      gateRef.current?.reset();
      pendingPrefixRef.current = '';
      if (livenessIntervalRef.current) {
        clearInterval(livenessIntervalRef.current);
        livenessIntervalRef.current = null;
      }
      if (animFrameDraftRef.current && typeof window !== 'undefined') {
        window.cancelAnimationFrame(animFrameDraftRef.current);
        animFrameDraftRef.current = null;
      }
      if (engineRef.current) {
        engineRef.current.stop();
        engineRef.current = null;
      }
      void releaseWakeLock();
    };
  }, [releaseWakeLock]);

  const recoverFreshInstance = useCallback((reason?: string) => {
    engineRef.current?.recoverFreshInstance(reason);
  }, []);

  const notifyVoiceActivity = useCallback((isSpeaking: boolean) => {
    engineRef.current?.notifyVoiceActivity(isSpeaking);
  }, []);

  return {
    isListening: phase === 'live',
    phase,
    interimText,
    draftText: interimText,
    isSupported,
    errorMessage,
    lastHeartbeatAt,
    startListening,
    stopListening,
    toggleListening,
    resetEngine,
    recoverFreshInstance,
    notifyVoiceActivity,
  };
}
