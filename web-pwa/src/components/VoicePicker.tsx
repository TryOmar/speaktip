import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Info, Square, Volume2 } from 'lucide-react';
import { TTS_VOICE_PRESETS } from '../providers/catalog';
import type { AccentCode, VoiceOption } from '../providers/ttsProvider';
import type { TTSProviderId } from '../types';

interface VoicePickerProps {
  provider: TTSProviderId;
  voices: VoiceOption[];
  voicesLoaded: boolean;
  selectedVoiceId: string;
  previewingId: string | null;
  onSelectVoice: (voiceId: string) => void;
  onPreviewVoice: (voiceId: string) => void;
  onStopPreview: () => void;
}

const ACCENT_ORDER: AccentCode[] = ['US', 'UK', 'AU', 'CA', 'IN', 'Other'];

export const VoicePicker: React.FC<VoicePickerProps> = ({
  provider,
  voices,
  voicesLoaded,
  selectedVoiceId,
  previewingId,
  onSelectVoice,
  onPreviewVoice,
  onStopPreview,
}) => {
  const [accentFilter, setAccentFilter] = useState<'ALL' | AccentCode>('ALL');
  const [showStandard, setShowStandard] = useState(false);
  const [showCustomId, setShowCustomId] = useState(false);

  const availableAccents = useMemo(() => {
    const present = new Set(voices.map((v) => v.accentCode));
    return ACCENT_ORDER.filter((code) => present.has(code));
  }, [voices]);

  const filtered = useMemo(() => {
    if (accentFilter === 'ALL') return voices;
    return voices.filter((v) => v.accentCode === accentFilter);
  }, [voices, accentFilter]);

  const naturalVoices = useMemo(() => filtered.filter((v) => v.tier === 'natural'), [filtered]);
  const standardVoices = useMemo(() => filtered.filter((v) => v.tier === 'standard'), [filtered]);
  const hasAnyNatural = useMemo(() => voices.some((v) => v.tier === 'natural'), [voices]);

  if (provider !== 'browser') {
    const presets = TTS_VOICE_PRESETS[provider] || [];
    const customActive = selectedVoiceId && !presets.some((p) => p.id === selectedVoiceId);
    return (
      <div className="field">
        <div className="field-label-row">
          <label>Voice preset</label>
          <button
            type="button"
            className="text-toggle-btn"
            onClick={() => setShowCustomId((v) => !v)}
          >
            <span>{showCustomId || customActive ? 'Hide custom ID' : 'Custom Voice ID'}</span>
            {showCustomId || customActive ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>

        <div className="preset-grid">
          {presets.map((p) => {
            const active = selectedVoiceId === p.id || (!selectedVoiceId && p === presets[0]);
            return (
              <button
                key={p.id}
                type="button"
                className={`preset-chip ${active ? 'is-active' : ''}`}
                onClick={() => onSelectVoice(p.id)}
              >
                <span className="preset-top">
                  <strong>{p.name}</strong>
                  {p.accent && <span className="voice-badge">{p.accent}</span>}
                </span>
                <span className="preset-tone">{p.tone}</span>
              </button>
            );
          })}
        </div>

        {(showCustomId || customActive) && (
          <input
            id="ttsVoice"
            type="text"
            placeholder={presets[0]?.id || 'Enter voice ID...'}
            value={selectedVoiceId}
            onChange={(e) => onSelectVoice(e.target.value)}
            style={{ marginTop: 8 }}
          />
        )}
      </div>
    );
  }

  const renderVoiceRow = (v: VoiceOption) => {
    const isSelected = selectedVoiceId === v.id;
    const isPlaying = previewingId === v.id;
    return (
      <div className={`voice-row ${isSelected ? 'is-selected' : ''}`} key={v.id}>
        <button
          type="button"
          className="voice-row-main"
          onClick={() => onSelectVoice(v.id)}
          title={v.rawName}
        >
          <span className={`voice-check ${isSelected ? 'is-checked' : ''}`} aria-hidden="true">
            {isSelected ? <Check size={11} strokeWidth={3} /> : null}
          </span>
          <span className="voice-name">{v.displayName}</span>
          <span className="voice-badges">
            <span className="voice-badge">{v.accentCode}</span>
            <span className={`voice-badge ${v.tier === 'natural' ? 'voice-badge-natural' : ''}`}>
              {v.tier === 'natural' ? 'Natural' : v.isLocal ? 'Offline' : 'Standard'}
            </span>
          </span>
        </button>
        <button
          type="button"
          className={`voice-preview-btn ${isPlaying ? 'is-playing' : ''}`}
          aria-label={isPlaying ? `Stop ${v.displayName}` : `Preview ${v.displayName}`}
          onClick={() => (isPlaying ? onStopPreview() : onPreviewVoice(v.id))}
        >
          {isPlaying ? (
            <>
              <span className="mini-eq" aria-hidden="true"><i /><i /><i /></span>
              <Square size={12} fill="currentColor" strokeWidth={0} />
            </>
          ) : (
            <Volume2 size={14} strokeWidth={1.85} />
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="field">
      <div className="field-label-row">
        <label>Browser voice</label>
        {selectedVoiceId && (
          <button type="button" className="text-toggle-btn" onClick={() => onSelectVoice('')}>
            Use auto-best
          </button>
        )}
      </div>

      {!voicesLoaded ? (
        <div className="voice-empty">Loading voices from your browser...</div>
      ) : (
        <>
          {availableAccents.length > 1 && (
            <div className="accent-pills" role="group" aria-label="Filter voices by accent">
              <button
                type="button"
                className={`accent-pill ${accentFilter === 'ALL' ? 'is-active' : ''}`}
                onClick={() => setAccentFilter('ALL')}
              >
                All
              </button>
              {availableAccents.map((code) => (
                <button
                  key={code}
                  type="button"
                  className={`accent-pill ${accentFilter === code ? 'is-active' : ''}`}
                  onClick={() => setAccentFilter(code)}
                >
                  {code}
                </button>
              ))}
            </div>
          )}

          {!hasAnyNatural && (
            <div className="voice-edge-note">
              <Info size={14} strokeWidth={1.8} />
              <span>Open in Microsoft Edge to unlock free Natural Neural voices.</span>
            </div>
          )}

          {naturalVoices.length > 0 && (
            <div className="voice-group">
              <div className="voice-group-label">Natural Neural (Recommended)</div>
              <div className="voice-list-scroll">
                {naturalVoices.map(renderVoiceRow)}
              </div>
            </div>
          )}

          {standardVoices.length > 0 && (
            <div className="voice-group">
              {naturalVoices.length > 0 ? (
                <>
                  <button
                    type="button"
                    className="voice-collapse-btn"
                    onClick={() => setShowStandard((v) => !v)}
                  >
                    <span>{showStandard ? 'Hide' : 'Show'} standard voices ({standardVoices.length})</span>
                    {showStandard ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                  {showStandard && <div className="voice-list-scroll">{standardVoices.map(renderVoiceRow)}</div>}
                </>
              ) : (
                <>
                  <div className="voice-group-label">Standard / Offline</div>
                  <div className="voice-list-scroll">{standardVoices.map(renderVoiceRow)}</div>
                </>
              )}
            </div>
          )}

          {filtered.length === 0 && (
            <div className="voice-empty">No English voices found for this accent filter.</div>
          )}
        </>
      )}
    </div>
  );
};
