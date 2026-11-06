'use client';

import React, { useState } from 'react';
import { ConversationalPartner } from '@/components/ConversationalPartner';
import { PitchVisualizer } from '@/components/PitchVisualizer';
import { SRSReviewModal } from '@/components/SRSReviewModal';
import { PitchContour } from '@/lib/audio/pitchTracker';
import { Brain, Sparkles, Activity } from 'lucide-react';

export default function PartnerPage() {
  const [isSRSOpen, setIsSRSOpen] = useState(false);
  const [showPitchContour, setShowPitchContour] = useState(true);

  // Demo vocal intonation contour illustrating native stress vs learner curve
  const sampleModelContour: PitchContour = {
    baselineHz: 150,
    minSemitones: -4,
    maxSemitones: 6,
    frames: [
      { timeMs: 0, f0Hz: 150, clarity: 0.9, semitones: 0, rms: 0.1 },
      { timeMs: 200, f0Hz: 170, clarity: 0.95, semitones: 2.1, rms: 0.15 },
      { timeMs: 400, f0Hz: 192, clarity: 0.92, semitones: 4.3, rms: 0.18 },
      { timeMs: 600, f0Hz: 200, clarity: 0.98, semitones: 5.0, rms: 0.2 },
      { timeMs: 800, f0Hz: 187, clarity: 0.94, semitones: 3.8, rms: 0.16 },
      { timeMs: 1000, f0Hz: 161, clarity: 0.91, semitones: 1.2, rms: 0.12 },
      { timeMs: 1200, f0Hz: 150, clarity: 0.88, semitones: 0, rms: 0.08 },
    ],
  };

  const sampleUserContour: PitchContour = {
    baselineHz: 150,
    minSemitones: -4,
    maxSemitones: 6,
    frames: [
      { timeMs: 0, f0Hz: 150, clarity: 0.85, semitones: 0, rms: 0.09 },
      { timeMs: 200, f0Hz: 159, clarity: 0.89, semitones: 1.0, rms: 0.12 },
      { timeMs: 400, f0Hz: 166, clarity: 0.91, semitones: 1.8, rms: 0.14 },
      { timeMs: 600, f0Hz: 170, clarity: 0.92, semitones: 2.2, rms: 0.15 },
      { timeMs: 800, f0Hz: 168, clarity: 0.9, semitones: 2.0, rms: 0.13 },
      { timeMs: 1000, f0Hz: 163, clarity: 0.87, semitones: 1.5, rms: 0.11 },
      { timeMs: 1200, f0Hz: 150, clarity: 0.86, semitones: 0, rms: 0.07 },
    ],
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-ink">
              Conversational Partner Mode
            </h1>
          </div>
          <p className="mt-1 text-sm text-ink-faint">
            Multi-turn spoken English roleplay with AI examiners, interviewers, and colleagues with real-time coaching feedback.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPitchContour(!showPitchContour)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-sm transition hover:bg-surface2"
          >
            <Activity className="h-4 w-4 text-accent" />
            <span>{showPitchContour ? 'Hide Pitch Visualizer' : 'Show Pitch Visualizer'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsSRSOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-sm transition hover:bg-surface2"
          >
            <Brain className="h-4 w-4 text-primary" />
            <span>Daily SRS Review</span>
          </button>
        </div>
      </div>

      {showPitchContour && (
        <div className="mb-6 rounded-xl border border-line bg-surface p-4 shadow-sm">
          <PitchVisualizer
            userContour={sampleUserContour}
            modelContour={sampleModelContour}
            height={160}
            title="Real-Time Pitch & Intonation Contour Visualizer (F0)"
          />
        </div>
      )}

      <ConversationalPartner
        onAddSRSCard={async (feedback) => {
          try {
            await fetch('/api/srs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                originalText: feedback.original,
                correctedText: feedback.corrected,
              }),
            });
          } catch (e) {
            console.error('Failed to save to SRS:', e);
          }
        }}
      />

      <SRSReviewModal isOpen={isSRSOpen} onClose={() => setIsSRSOpen(false)} />
    </div>
  );
}
