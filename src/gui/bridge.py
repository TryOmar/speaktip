"""
Qt Signal Bridge — Thread-Safe Event Hub
========================================
Connects background audio, STT, and coach worker threads to the PySide6 UI.
All cross-thread updates must flow through these signals.
"""

from __future__ import annotations

from PySide6.QtCore import QObject, Signal

from src.contracts import AudioLevelSample, CoachFeedback, SystemTelemetry, TranscriptSegment


class CoachSignalBridge(QObject):
    """Singleton bridge providing PySide6 signals for all pipeline events."""

    # Real-time microphone audio level: (rms: float, vad_probability: float)
    audio_level_updated = Signal(float, float)

    # Transcribed utterance from Whisper
    transcript_received = Signal(object)  # TranscriptSegment

    # Feedback evaluated from LLM Coach
    coaching_received = Signal(object)  # CoachFeedback

    # Active/Paused state toggle: is_paused: bool
    status_changed = Signal(bool)

    # Live hardware/system metrics
    telemetry_updated = Signal(object)  # SystemTelemetry


# Global shared instance
bridge = CoachSignalBridge()
