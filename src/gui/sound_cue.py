"""
Acoustic Mistake Chime
======================
Subtle 40ms, 800Hz sine-wave fade tone synthesized with NumPy
and dispatched asynchronously when an AI coaching error is caught.
Strictly zero emojis.
"""

from __future__ import annotations

import logging
import threading
import numpy as np

logger = logging.getLogger(__name__)

# Pre-synthesize the 40ms 800Hz acoustic chime once in memory
_SAMPLE_RATE = 22050
_DURATION_SEC = 0.04
_FREQ_HZ = 800.0
_t = np.linspace(0, _DURATION_SEC, int(_SAMPLE_RATE * _DURATION_SEC), endpoint=False, dtype=np.float32)
# Sine wave with exponential decay fade-out to prevent clicks
_fade = np.exp(-_t / (_DURATION_SEC * 0.4)).astype(np.float32)
_CHIME_PCM = (0.15 * np.sin(2 * np.pi * _FREQ_HZ * _t) * _fade).astype(np.float32)

_ENABLED = True


def set_audio_cue_enabled(enabled: bool) -> None:
    """Toggle audio mistake chime on/off."""
    global _ENABLED
    _ENABLED = enabled


def is_audio_cue_enabled() -> bool:
    """Return whether the audio chime is currently active."""
    return _ENABLED


def play_mistake_chime() -> None:
    """Play the subtle mistake chime on a background daemon thread."""
    if not _ENABLED:
        return

    def _play() -> None:
        try:
            import sounddevice as sd
            sd.play(_CHIME_PCM, samplerate=_SAMPLE_RATE, blocking=False)
        except Exception:
            # Fall back to Windows MessageBeep if sounddevice is busy
            try:
                import winsound
                winsound.MessageBeep(winsound.MB_ICONASTERISK)
            except Exception:
                pass

    threading.Thread(target=_play, daemon=True, name="AcousticChime").start()
