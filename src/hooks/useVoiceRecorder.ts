'use client';

import { useState, useRef, useCallback, useEffect } from 'react';

export type VoiceRecorderState = 'idle' | 'starting' | 'recording' | 'degraded' | 'error';

export interface VoiceRecorderResult {
  blob: Blob;
  url: string;
  durationSeconds: number;
  mimeType: string;
}

const OPUS_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  return OPUS_MIME_TYPES.find((mime) => MediaRecorder.isTypeSupported(mime)) ?? '';
}

export function useVoiceRecorder() {
  const [recorderState, setRecorderState] = useState<VoiceRecorderState>('idle');
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef<number>(0);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const internalStreamRef = useRef<MediaStream | null>(null);
  const stopPromiseResolveRef = useRef<((res: VoiceRecorderResult) => void) | null>(null);
  const mimeTypeRef = useRef('audio/webm');

  const pausedTotalMsRef = useRef(0);
  const pausedAtRef = useRef<number | null>(null);
  const isStartingRef = useRef(false);
  const lastDataAvailableAtRef = useRef<number>(0);

  // Single cached live URL to eliminate O(N^2) leaks
  const currentLiveUrlRef = useRef<string | null>(null);
  const finalUrlsRef = useRef<Set<string>>(new Set());

  const revokeTimer = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const revokeLiveRecordingUrls = useCallback(() => {
    if (currentLiveUrlRef.current) {
      try {
        URL.revokeObjectURL(currentLiveUrlRef.current);
      } catch {
        // ignore
      }
      currentLiveUrlRef.current = null;
    }
  }, []);

  const getElapsedRecordedMs = useCallback((): number => {
    if (!startTimeRef.current) return 0;
    const now = Date.now();
    const pausedNow = pausedAtRef.current ? now - pausedAtRef.current : 0;
    return Math.max(
      0,
      now - startTimeRef.current - pausedTotalMsRef.current - pausedNow
    );
  }, []);

  const getRecordingOffsetMs = useCallback((): number => {
    return getElapsedRecordedMs();
  }, [getElapsedRecordedMs]);

  // Clean up all object URLs and hardware resources on unmount
  useEffect(() => {
    const finalUrls = finalUrlsRef.current;
    return () => {
      revokeTimer();
      revokeLiveRecordingUrls();
      for (const url of finalUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
      finalUrls.clear();
      if (internalStreamRef.current) {
        internalStreamRef.current.getTracks().forEach((track) => track.stop());
        internalStreamRef.current = null;
      }
    };
  }, [revokeLiveRecordingUrls, revokeTimer]);

  const stopRecorderForFallback = useCallback(() => {
    console.warn('[useVoiceRecorder] Releasing microphone for STT fallback');
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (internalStreamRef.current) {
      internalStreamRef.current.getTracks().forEach((track) => track.stop());
      internalStreamRef.current = null;
    }
    setStream(null);
    setIsRecording(false);
    setIsPaused(false);
    setRecorderState('idle');
    isStartingRef.current = false;
    revokeTimer();
  }, [revokeTimer]);

  const startRecording = useCallback(
    async (existingStream?: MediaStream): Promise<MediaStream> => {
      // Concurrency guard against rapid double-clicks
      if (isStartingRef.current) {
        return existingStream ?? internalStreamRef.current ?? new MediaStream();
      }

      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        return existingStream ?? internalStreamRef.current ?? new MediaStream();
      }

      isStartingRef.current = true;
      setRecorderState('starting');

      let mediaStream = existingStream ?? null;
      const ownsStream = !existingStream;

      try {
        if (!mediaStream) {
          mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        }

        if (ownsStream) {
          internalStreamRef.current = mediaStream;
        }

        // Attach track liveness listeners
        const audioTracks = mediaStream.getAudioTracks();
        audioTracks.forEach((track) => {
          track.onended = () => {
            console.warn('[useVoiceRecorder] Audio track ended unexpectedly');
            setRecorderState('degraded');
          };
          track.onmute = () => {
            console.warn('[useVoiceRecorder] Audio track muted');
            setRecorderState('degraded');
          };
          track.onunmute = () => {
            if (mediaRecorderRef.current?.state === 'recording') {
              setRecorderState('recording');
            }
          };
        });

        const chosenMime = pickMimeType();
        mimeTypeRef.current = chosenMime || 'audio/webm';
        const recorder = new MediaRecorder(
          mediaStream,
          chosenMime ? { mimeType: chosenMime } : undefined
        );

        mediaRecorderRef.current = recorder;
        audioChunksRef.current = [];
        pausedTotalMsRef.current = 0;
        pausedAtRef.current = null;
        startTimeRef.current = Date.now();
        lastDataAvailableAtRef.current = Date.now();

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            lastDataAvailableAtRef.current = Date.now();
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          const finalMime = chosenMime || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: finalMime });
          const url = URL.createObjectURL(blob);
          finalUrlsRef.current.add(url);
          const finalDuration = Math.round(getElapsedRecordedMs() / 1000);

          setAudioBlob(blob);
          setAudioUrl(url);
          setIsRecording(false);
          setIsPaused(false);
          setRecorderState('idle');
          setRecordingDuration(finalDuration);

          revokeTimer();

          if (stopPromiseResolveRef.current) {
            stopPromiseResolveRef.current({
              blob,
              url,
              durationSeconds: finalDuration,
              mimeType: finalMime,
            });
            stopPromiseResolveRef.current = null;
          }

          if (ownsStream && internalStreamRef.current) {
            internalStreamRef.current.getTracks().forEach((track) => track.stop());
            internalStreamRef.current = null;
          }
          setStream(null);
        };

        recorder.onerror = (event) => {
          console.error('[useVoiceRecorder] MediaRecorder error:', event);
          setIsRecording(false);
          setIsPaused(false);
          setRecorderState('error');
          revokeTimer();
        };

        setRecordingDuration(0);
        setIsRecording(true);
        setIsPaused(false);
        setStream(mediaStream);

        // Record in short slices so live playback is available
        recorder.start(200);

        // Encoder warm-up window
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.setTimeout(resolve, 180);
          };

          recorder.addEventListener('start', finish, { once: true });
          window.setTimeout(finish, 700);
        });

        isStartingRef.current = false;
        setRecorderState('recording');
        setRecordingDuration(0);

        // Stabilize timer ticks to 1000ms (1 FPS instead of 4 FPS) and monitor liveness
        revokeTimer();
        timerIntervalRef.current = setInterval(() => {
          setRecordingDuration(Math.round(getElapsedRecordedMs() / 1000));

          // Monitor data-flow liveness: if recording but no data chunk in >3.5s, mark degraded
          if (
            mediaRecorderRef.current?.state === 'recording' &&
            Date.now() - lastDataAvailableAtRef.current > 3500
          ) {
            setRecorderState('degraded');
          }
        }, 1000);

        return mediaStream;
      } catch (error) {
        isStartingRef.current = false;
        setRecorderState('error');
        console.error('[useVoiceRecorder] Failed to start voice recorder:', error);
        if (ownsStream && mediaStream) {
          mediaStream.getTracks().forEach((track) => track.stop());
        }
        internalStreamRef.current = null;
        setStream(null);
        setIsRecording(false);
        throw error;
      }
    },
    [getElapsedRecordedMs, revokeTimer]
  );

  const stopRecording = useCallback((): Promise<VoiceRecorderResult> => {
    isStartingRef.current = false;
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        stopPromiseResolveRef.current = resolve;
        try {
          recorder.stop();
        } catch {
          const blob = new Blob(audioChunksRef.current, {
            type: mimeTypeRef.current,
          });
          resolve({
            blob,
            url: '',
            durationSeconds: Math.round(getElapsedRecordedMs() / 1000),
            mimeType: mimeTypeRef.current,
          });
        }
      } else {
        resolve({
          blob:
            audioBlob ??
            new Blob(audioChunksRef.current, { type: mimeTypeRef.current }),
          url: audioUrl ?? '',
          durationSeconds: Math.round(getElapsedRecordedMs() / 1000),
          mimeType: audioBlob?.type || mimeTypeRef.current,
        });
      }
    });
  }, [audioBlob, audioUrl, getElapsedRecordedMs]);

  const pauseRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === 'recording') {
      if (pausedAtRef.current === null) pausedAtRef.current = Date.now();
      recorder.pause();
      setIsPaused(true);
    }
  }, []);

  const resumeRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === 'paused') {
      if (pausedAtRef.current !== null) {
        pausedTotalMsRef.current += Date.now() - pausedAtRef.current;
        pausedAtRef.current = null;
      }
      recorder.resume();
      setIsPaused(false);
    }
  }, []);

  // Single cached live URL: revokes previous URL before creating a new one on demand
  const getLiveRecordingUrl = useCallback((): string | null => {
    if (audioChunksRef.current.length === 0) return null;
    if (typeof URL === 'undefined') return null;

    if (currentLiveUrlRef.current) {
      try {
        URL.revokeObjectURL(currentLiveUrlRef.current);
      } catch {
        // ignore
      }
      currentLiveUrlRef.current = null;
    }

    const blob = new Blob(audioChunksRef.current, { type: mimeTypeRef.current });
    const url = URL.createObjectURL(blob);
    currentLiveUrlRef.current = url;
    return url;
  }, []);

  const resetRecording = useCallback(() => {
    revokeLiveRecordingUrls();
    for (const url of finalUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    finalUrlsRef.current.clear();
    if (audioUrl) {
      try {
        URL.revokeObjectURL(audioUrl);
      } catch {
        // ignore
      }
    }

    setAudioBlob(null);
    setAudioUrl(null);
    setRecordingDuration(0);
    setIsRecording(false);
    setIsPaused(false);
    setRecorderState('idle');
    audioChunksRef.current = [];
    pausedTotalMsRef.current = 0;
    pausedAtRef.current = null;
    isStartingRef.current = false;
  }, [audioUrl, revokeLiveRecordingUrls]);

  return {
    recorderState,
    isRecording,
    isPaused,
    recordingDuration,
    audioBlob,
    audioUrl,
    stream,
    startRecording,
    stopRecording,
    pauseRecording,
    resumeRecording,
    resetRecording,
    stopRecorderForFallback,
    getRecordingOffsetMs,
    getLiveRecordingUrl,
    revokeLiveRecordingUrls,
  };
}
