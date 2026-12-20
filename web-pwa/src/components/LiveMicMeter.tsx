import React, { useEffect, useRef } from 'react';

interface LiveMicMeterProps {
  stream: MediaStream | null;
  bars?: number;
}

export const LiveMicMeter: React.FC<LiveMicMeterProps> = ({ stream, bars = 8 }) => {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    if (!stream) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let rafId = 0;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const render = () => {
        analyser.getByteFrequencyData(data);
        for (let i = 0; i < bars; i++) {
          const binIdx = Math.min(data.length - 1, Math.floor((i * data.length) / bars));
          const level = Math.max(0.18, data[binIdx] / 255);
          const el = barRefs.current[i];
          if (el) {
            el.style.transform = `scaleY(${level.toFixed(2)})`;
          }
        }
        rafId = window.requestAnimationFrame(render);
      };
      rafId = window.requestAnimationFrame(render);
    } catch {
      // ignore audio context errors on locked browsers
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (ctx) {
        ctx.close().catch(() => {});
      }
    };
  }, [stream, bars]);

  return (
    <span className="live-meter" aria-hidden="true">
      {Array.from({ length: bars }).map((_, idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          className="live-meter-bar"
        />
      ))}
    </span>
  );
};
