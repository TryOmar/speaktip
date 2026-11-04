'use client';

import { useState, useRef, useCallback, useEffect } from 'react';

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
  const liveUrlsRef = useRef<Set<string>>(new Set());
  const finalUrlsRef = useRef<Set<string>>(new Set());

  const revokeTimer = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const revokeLiveRecordingUrls = useCallback(() => {
    for (const url of liveUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    liveUrlsRef.current.clear();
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

  // Clean up all object URLs and hardware resources on unmount.
  useEffect(() => {
    const finalUrls = finalUrlsRef.current;
    return () => {
      revokeTimer();
      revokeLiveRecordingUrls();
      for (const url of finalUrls) {
        URL.revokeObjectURL(url);
      }
      finalUrls.clear();
      if (internalStreamRef.current) {
        internalStreamRef.current.getTracks().forEach((track) => track.stop());
        internalStreamRef.current = null;
      }
    };
  }, [revokeLiveRecordingUrls, revokeTimer]);

  const startRecording = useCallback(
    async (existingStream?: MediaStream): Promise<MediaStream> => {
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== 'inactive'
      ) {
        return existingStream ?? internalStreamRef.current ?? new MediaStream();
      }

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

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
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
          console.error('MediaRecorder error:', event);
          setIsRecording(false);
          setIsPaused(false);
          revokeTimer();
        };

        setRecordingDuration(0);
        setIsRecording(true);
        setIsPaused(false);
        setStream(mediaStream);

        // Record in short slices so live playback and sentence-level review
        // are available before the session has ended.
        recorder.start(200);

        // Wait for the encoder to actually start, then give Opus a short
        // warm-up window. STT is started by the caller only after this
        // resolves, so the first syllable is never lost to encoder startup.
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

        setRecordingDuration(0);
        timerIntervalRef.current = setInterval(() => {
          setRecordingDuration(Math.round(getElapsedRecordedMs() / 1000));
        }, 250);

        return mediaStream;
      } catch (error) {
        console.error('Failed to start voice recorder:', error);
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

  const getLiveRecordingUrl = useCallback((): string | null => {
    if (audioChunksRef.current.length === 0) return null;
    const blob = new Blob(audioChunksRef.current, { type: mimeTypeRef.current });
    const url = URL.createObjectURL(blob);
    liveUrlsRef.current.add(url);
    return url;
  }, []);

  const resetRecording = useCallback(() => {
    revokeLiveRecordingUrls();
    for (const url of finalUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    finalUrlsRef.current.clear();
    if (audioUrl) URL.revokeObjectURL(audioUrl);

    setAudioBlob(null);
    setAudioUrl(null);
    setRecordingDuration(0);
    setIsRecording(false);
    setIsPaused(false);
    audioChunksRef.current = [];
    pausedTotalMsRef.current = 0;
    pausedAtRef.current = null;
  }, [audioUrl, revokeLiveRecordingUrls]);

  return {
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
    getRecordingOffsetMs,
    getLiveRecordingUrl,
    revokeLiveRecordingUrls,
  };
}
