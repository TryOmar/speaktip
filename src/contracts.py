"""
Shared Data Contracts — LOCKED INTERFACE
========================================
All inter-thread data structures used across the pipeline.
These are the SOLE data types passed through queue.Queue boundaries.
Do NOT modify without updating all consumers.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

import numpy as np
from pydantic import BaseModel


@dataclass
class AudioSegment:
    """Emitted by AudioCaptureWorker → Consumed by TranscriberWorker.

    Attributes:
        pcm_data: 1-D float32 numpy array normalized to [-1.0, 1.0] @ 16 kHz mono.
        duration_sec: Duration of the audio segment in seconds.
        timestamp: Wall-clock time when the segment was captured.
    """

    pcm_data: np.ndarray
    duration_sec: float
    timestamp: datetime = field(default_factory=datetime.now)


@dataclass
class TranscriptSegment:
    """Emitted by TranscriberWorker → Consumed by CoachWorker.

    Attributes:
        text: Raw transcribed text (may contain mixed Arabic + English).
        detected_language: ISO 639-1 language code detected by Whisper (e.g. 'en', 'ar').
        language_probability: Whisper's confidence in the detected language [0.0–1.0].
        inference_latency_ms: Time taken for the Whisper inference call in milliseconds.
        timestamp: Wall-clock time of the original audio capture.
    """

    text: str
    detected_language: str
    language_probability: float
    inference_latency_ms: float
    timestamp: datetime = field(default_factory=datetime.now)


class CoachFeedback(BaseModel):
    """Structured LLM output schema & notification payload.

    This schema is enforced via Pydantic validation and used as the
    ``response_format`` / ``format`` parameter for both Ollama and Groq.
    """

    has_error: bool
    original: str
    corrected: str
    reason: str
    better_native_alternative: str
