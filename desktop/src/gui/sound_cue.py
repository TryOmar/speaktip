"""
Acoustic Tactile Cue Engineering
=================================
Synthesizes non-judgmental tactile sound cues in memory:
1. Grammar Flag Cue: 35ms soft wooden/glass tap (440 Hz -> 392 Hz slide, -20 dBFS)
2. Milestone Cue: Warm harmonic double-tap (523.25 Hz C5 -> 659.25 Hz E5, -22 dBFS)
Strictly zero emojis.
"""

from __future__ import annotations

import logging
import threading
import numpy as np

logger = logging.getLogger(__name__)

_SAMPLE_RATE = 22050
_ENABLED = True


def _synthesize_soft_tap() -> np.ndarray:
    """Synthesize 35ms soft wooden/glass tap: 440 Hz -> 392 Hz slide at -20 dBFS."""
    dur = 0.035
    n_samples = int(_SAMPLE_RATE * dur)
    t = np.linspace(0, dur, n_samples, endpoint=False, dtype=np.float32)

    # Frequency slide from 440 Hz down to 392 Hz
    f0, f1 = 440.0, 392.0
    phase = 2 * np.pi * (f0 * t + 0.5 * (f1 - f0) * (t**2) / dur)

    # Sine-triangle blend
    sine = np.sin(phase)
    triangle = (2.0 / np.pi) * np.arcsin(np.clip(sine, -0.9999, 0.9999))
    blend = 0.75 * sine + 0.25 * triangle

    # 2ms attack, 33ms exponential decay
    att_samples = int(_SAMPLE_RATE * 0.002)
    env = np.ones(n_samples, dtype=np.float32)
    if att_samples > 0:
        env[:att_samples] = np.linspace(0.0, 1.0, att_samples, dtype=np.float32)
    env[att_samples:] = np.exp(-5.0 * (t[att_samples:] - 0.002) / (dur - 0.002)).astype(np.float32)

    # Single-pole low-pass filter at ~1400 Hz
    # alpha = 2 * pi * 1400 / 22050 ~ 0.398
    alpha = float(min(1.0, 2.0 * np.pi * 1400.0 / _SAMPLE_RATE))
    raw = blend * env
    filtered = np.zeros_like(raw)
    for i in range(1, len(raw)):
        filtered[i] = filtered[i - 1] + alpha * (raw[i] - filtered[i - 1])

    # Normalize to -20 dBFS (~0.10 max amplitude)
    max_val = np.max(np.abs(filtered))
    if max_val > 0:
        filtered = (filtered / max_val) * 0.10
    return filtered.astype(np.float32)


def _synthesize_milestone_double_tap() -> np.ndarray:
    """Synthesize warm harmonic double-tap: C5 (523.25 Hz) then E5 (659.25 Hz) at -22 dBFS."""
    note_dur = 0.030
    gap_dur = 0.045
    n_note = int(_SAMPLE_RATE * note_dur)
    n_gap = int(_SAMPLE_RATE * gap_dur)

    def _make_note(freq: float) -> np.ndarray:
        t = np.linspace(0, note_dur, n_note, endpoint=False, dtype=np.float32)
        env = np.exp(-4.5 * t / note_dur).astype(np.float32)
        att = int(_SAMPLE_RATE * 0.002)
        if att > 0:
            env[:att] = np.linspace(0.0, 1.0, att, dtype=np.float32)
        return (np.sin(2 * np.pi * freq * t) * env).astype(np.float32)

    note1 = _make_note(523.25)
    gap = np.zeros(n_gap, dtype=np.float32)
    note2 = _make_note(659.25)

    combined = np.concatenate([note1, gap, note2])
    # Normalize to -22 dBFS (~0.079)
    max_val = np.max(np.abs(combined))
    if max_val > 0:
        combined = (combined / max_val) * 0.079
    return combined.astype(np.float32)


_MISTAKE_CHIME_PCM = _synthesize_soft_tap()
_MILESTONE_CHIME_PCM = _synthesize_milestone_double_tap()


def set_audio_cue_enabled(enabled: bool) -> None:
    """Toggle audio mistake chime on/off."""
    global _ENABLED
    _ENABLED = enabled


def is_audio_cue_enabled() -> bool:
    """Return whether the audio chime is currently active."""
    return _ENABLED


def play_mistake_chime() -> None:
    """Play the subtle soft wooden/glass tap on a background daemon thread."""
    if not _ENABLED:
        return

    def _play() -> None:
        try:
            import sounddevice as sd
            sd.play(_MISTAKE_CHIME_PCM, samplerate=_SAMPLE_RATE, blocking=False)
        except Exception:
            try:
                import winsound
                winsound.MessageBeep(winsound.MB_ICONASTERISK)
            except Exception:
                pass

    threading.Thread(target=_play, daemon=True, name="AcousticMistakeChime").start()


def play_milestone_chime() -> None:
    """Play the warm harmonic double-tap on a background daemon thread."""
    if not _ENABLED:
        return

    def _play() -> None:
        try:
            import sounddevice as sd
            sd.play(_MILESTONE_CHIME_PCM, samplerate=_SAMPLE_RATE, blocking=False)
        except Exception:
            try:
                import winsound
                winsound.MessageBeep(winsound.MB_OK)
            except Exception:
                pass

    threading.Thread(target=_play, daemon=True, name="AcousticMilestoneChime").start()
