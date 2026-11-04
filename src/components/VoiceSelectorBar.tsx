'use client';

import { useMemo } from 'react';
import { Info, Volume2 } from 'lucide-react';
import {
  TTS_RATES,
  isEdgeNaturalVoice,
} from '@/hooks/useBrowserTTS';
import { useTTS } from '@/components/TTSProvider';
import { cn } from '@/lib/cn';

const TEST_SENTENCE =
  'Hello. This is how your coach will read a correction aloud.';

export const TEST_VOICE_EVENT = 'voice-coach:test-voice';

export function VoiceSelectorBar() {
  const tts = useTTS();

  const naturalVoices = useMemo(
    () => tts.voices.filter(isEdgeNaturalVoice),
    [tts.voices]
  );
  const otherVoices = useMemo(
    () => tts.voices.filter((voice) => !isEdgeNaturalVoice(voice)),
    [tts.voices]
  );

  const selectedIsNatural =
    !!tts.selectedVoice && isEdgeNaturalVoice(tts.selectedVoice);

  const handleTest = () => {
    // The practice page intercepts this so the main microphone pauses while
    // the sample plays. On other pages the sample simply speaks.
    const event = new CustomEvent(TEST_VOICE_EVENT, {
      cancelable: true,
      detail: { text: TEST_SENTENCE },
    });
    window.dispatchEvent(event);
    if (!event.defaultPrevented) {
      tts.speak(TEST_SENTENCE, 'voice-test');
    }
  };

  return (
    <div className="space-y-3.5">
      <div>
        <p className="text-sm font-medium text-ink">Coach voice</p>
        <p className="mt-0.5 text-xs leading-5 text-muted">
          Used for corrections, native phrasing, and shadowing.
        </p>
      </div>

      <label className="block">
        <span className="text-xs text-muted">Voice</span>
        <select
          value={tts.selectedVoiceURI}
          onChange={(event) => tts.setSelectedVoiceURI(event.target.value)}
          disabled={!tts.isSupported || tts.voices.length === 0}
          className="mt-1.5 h-9 w-full cursor-pointer rounded-md border border-line bg-ground px-2.5 text-xs text-ink outline-none transition-colors hover:border-faint focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] disabled:cursor-not-allowed disabled:text-faint"
        >
          {tts.voices.length === 0 ? (
            <option value="">Loading voices…</option>
          ) : (
            <>
              {naturalVoices.length > 0 && (
                <optgroup label="Natural voices">
                  {naturalVoices.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {voice.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherVoices.length > 0 && (
                <optgroup label="Other English voices">
                  {otherVoices.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {voice.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </>
          )}
        </select>
      </label>

      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted">Speed</span>
        <div
          className="flex items-center gap-0.5 rounded-md border border-line bg-ground p-0.5"
          role="group"
          aria-label="Playback speed"
        >
          {TTS_RATES.map((option) => {
            const active = tts.rate === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => tts.setRate(option.value)}
                aria-pressed={active}
                className={cn(
                  'h-7 min-w-9 rounded px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)]',
                  active
                    ? 'bg-active text-ink'
                    : 'text-muted hover:text-ink'
                )}
              >
                {option.value}×
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={handleTest}
        disabled={!tts.isSupported || tts.voices.length === 0}
        className="inline-flex h-8 w-full items-center justify-center gap-2 rounded-md border border-line bg-surface2 px-3 text-xs font-medium text-ink transition-colors hover:bg-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vc-focus)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Volume2 className="h-4 w-4" aria-hidden="true" />
        Test voice
        {selectedIsNatural && (
          <span className="text-faint">· natural</span>
        )}
      </button>

      {!tts.isSupported ? (
        <p className="flex items-start gap-1.5 text-xs leading-5 text-warning">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Speech synthesis isn&apos;t available in this browser.
        </p>
      ) : (
        naturalVoices.length === 0 && (
          <p className="flex items-start gap-1.5 text-xs leading-5 text-muted">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Natural voices are available in Microsoft Edge.
          </p>
        )
      )}
    </div>
  );
}
