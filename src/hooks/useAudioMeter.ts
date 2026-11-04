'use client';

import { useState, useEffect, useRef } from 'react';

export function useAudioMeter(isListening: boolean, externalStream?: MediaStream | null) {
  const [rawAudioLevel, setRawAudioLevel] = useState(0); // 0.0 to 1.0
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const isExternalStreamRef = useRef(false);
  const animFrameRef = useRef<number | null>(null);

  // Derive audioLevel: if not listening, level is always 0 without triggering cascading setState in effects.
  const audioLevel = isListening ? rawAudioLevel : 0;

  useEffect(() => {
    if (!isListening) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (mediaStreamRef.current && !isExternalStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
      return;
    }

    // If caller explicitly passed null for externalStream, wait for it to be provided
    // rather than opening a competing duplicate microphone stream.
    if (externalStream === null) {
      return;
    }

    let isMounted = true;

    async function initAudioMeter() {
      try {
        let stream = externalStream;
        if (!stream) {
          isExternalStreamRef.current = false;
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } else {
          isExternalStreamRef.current = true;
        }

        if (!isMounted) {
          if (!isExternalStreamRef.current) {
            stream.getTracks().forEach((t) => t.stop());
          }
          return;
        }

        mediaStreamRef.current = stream;
        type WindowWithWebkitAudio = Window & {
          webkitAudioContext?: typeof AudioContext;
        };
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as WindowWithWebkitAudio).webkitAudioContext;
        if (!AudioCtx) return;

        const ctx = new AudioCtx();
        audioContextRef.current = ctx;

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.5;
        source.connect(analyser);
        analyserRef.current = analyser;

        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const updateMeter = () => {
          if (!isMounted || !analyserRef.current) return;
          analyserRef.current.getByteFrequencyData(dataArray);

          // Compute average energy
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;
          const normalized = Math.min(1.0, Math.max(0.0, avg / 128.0));
          setRawAudioLevel(normalized);

          animFrameRef.current = requestAnimationFrame(updateMeter);
        };

        updateMeter();
      } catch (err) {
        console.warn('Could not initialize audio visualizer stream:', err);
      }
    }

    void initAudioMeter();

    return () => {
      isMounted = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      // The recorder owns its stream when one is supplied. Stopping it here
      // would kill the recording while the meter cleans up.
      if (mediaStreamRef.current && !isExternalStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      mediaStreamRef.current = null;
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
      audioContextRef.current = null;
    };
  }, [isListening, externalStream]);

  return { audioLevel };
}
