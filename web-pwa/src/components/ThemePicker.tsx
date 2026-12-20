import React from 'react';
import { Check } from 'lucide-react';
import { THEME_LIST } from '../themes';
import type { ThemeMode } from '../types';

interface ThemePickerProps {
  value: ThemeMode;
  onChange: (theme: ThemeMode) => void;
}

export const ThemePicker: React.FC<ThemePickerProps> = ({ value, onChange }) => {
  return (
    <div className="theme-grid" role="radiogroup" aria-label="Appearance theme">
      {THEME_LIST.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={active}
            className={`theme-swatch ${active ? 'is-active' : ''}`}
            onClick={() => onChange(t.id)}
          >
            <span className="swatch-preview" style={{ background: t.canvas }}>
              <span className="swatch-bar" style={{ background: t.surface }} />
              <span className="swatch-bar swatch-bar-short" style={{ background: t.elevated }} />
              <span className="swatch-dot" style={{ background: t.accent }} />
            </span>
            <span className="swatch-meta">
              <span className="swatch-name">{t.name}</span>
              <span className={`voice-check ${active ? 'is-checked' : ''}`} aria-hidden="true">
                {active ? <Check size={10} strokeWidth={3} /> : null}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
};
