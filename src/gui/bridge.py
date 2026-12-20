"""
Qt Signal Bridge — Thread-Safe Event Hub
========================================
Connects background audio, STT, and coach worker threads to the PySide6 UI.
All cross-thread updates must flow through these signals.
"""

from __future__ import annotations

from PySide6.QtCore import QObject, Signal

from src.contracts import (
    AITelemetryRecord,
    AudioLevelSample,
    CoachFeedback,
    SystemTelemetry,
    TranscriptSegment,
)


class CoachSignalBridge(QObject):
    """Singleton bridge providing PySide6 signals for all pipeline events."""

    # Real-time microphone audio level: (rms: float, vad_probability: float)
    audio_level_updated = Signal(float, float)

    # Real-time dual-track audio telemetry: (sample: AudioLevelSample)
    dual_audio_level_updated = Signal(object)

    # Transcribed utterance from Whisper
    transcript_received = Signal(object)  # TranscriptSegment

    # Feedback evaluated from LLM Coach
    coaching_received = Signal(object)  # CoachFeedback

    # Active/Paused state toggle: is_paused: bool
    status_changed = Signal(bool)

    # Live hardware/system metrics
    telemetry_updated = Signal(object)  # SystemTelemetry

    # Per-utterance AI telemetry record (prompt, response, latency, tokens)
    telemetry_record_emitted = Signal(object)  # AITelemetryRecord

    # AI request record logged signal (emits AITelemetryRecord or dict payload)
    ai_record_logged = Signal(object)

    # Real-time word-by-word streaming partial preview: (segment: PartialTranscriptSegment)
    partial_transcript_ready = Signal(object)

    # Dynamic runtime configuration update broadcast: (cfg_dict: dict)
    config_updated = Signal(dict)

    # Request live Whisper model reload: (model_name: str)
    model_reload_requested = Signal(str)

    # Request live VAD threshold update: (vad_threshold: float, silence_duration_ms: int)
    vad_update_requested = Signal(float, int)

    # Request re-evaluation of an utterance from UI
    request_re_evaluate = Signal(str)

    # Starred bookmark toggled / synchronized: (text: str, is_starred: bool)
    starred_toggled = Signal(str, bool)


# Global shared instance
bridge = CoachSignalBridge()
