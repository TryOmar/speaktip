"""
Shared Data Contracts — LOCKED INTERFACE
========================================
All inter-thread data structures used across the pipeline.
These are the SOLE data types passed through queue.Queue boundaries.
Do NOT modify without updating all consumers.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

import numpy as np
from pydantic import BaseModel


@dataclass
class AudioSegment:
    """Emitted by AudioCaptureWorker -> Consumed by TranscriberWorker.

    Attributes:
        pcm_data: 1-D float32 numpy array normalized to [-1.0, 1.0] @ 16 kHz mono.
        duration_sec: Duration of the audio segment in seconds.
        timestamp: Wall-clock time when the segment was captured.
    """

    pcm_data: np.ndarray
    duration_sec: float
    timestamp: datetime = field(default_factory=datetime.now)


@dataclass
class AudioLevelSample:
    """Emitted by AudioCaptureWorker audio callback for real-time waveform visualization.

    Attributes:
        rms: Root Mean Square audio energy [0.0 - 1.0].
        vad_probability: Silero VAD speech confidence [0.0 - 1.0].
        timestamp: Wall-clock capture timestamp.
    """

    rms: float
    vad_probability: float
    timestamp: datetime = field(default_factory=datetime.now)


@dataclass
class TranscriptSegment:
    """Emitted by TranscriberWorker -> Consumed by CoachWorker.

    Attributes:
        text: Raw transcribed text (may contain mixed Arabic + English).
        detected_language: ISO 639-1 language code detected by Whisper (e.g. 'en', 'ar').
        language_probability: Whisper's confidence in the detected language [0.0-1.0].
        inference_latency_ms: Time taken for the Whisper inference call in milliseconds.
        timestamp: Wall-clock time of the original audio capture.
    """

    text: str
    detected_language: str
    language_probability: float
    inference_latency_ms: float
    timestamp: datetime = field(default_factory=datetime.now)
    utterance_id: str = field(default_factory=lambda: uuid.uuid4().hex[:10])
    is_starred: bool = False


class CoachFeedback(BaseModel):
    """Structured LLM output schema & notification payload.

    This schema is enforced via Pydantic validation and used as the
    ``response_format`` / ``format`` parameter for both Ollama and Groq.
    """

    has_error: bool
    original: str
    corrected: str
    error_span: str = ""
    corrected_span: str = ""
    category: str = "Grammar"
    reason: str
    better_native_alternative: str
    utterance_id: str = ""


@dataclass
class AITelemetryRecord:
    """Per-utterance AI evaluation audit & inspection record."""

    utterance_id: str
    raw_transcript: str
    language_detected: str
    ai_status: str                     # "SKIPPED" | "PENDING" | "REVIEWED" | "ERROR"
    skip_reason: Optional[str] = None  # e.g., "Arabic bypassed", "Too short (<3 words)"
    model_name: str = ""
    system_prompt: str = ""
    user_prompt: str = ""
    raw_response: str = ""
    latency_ms: int = 0
    tokens_used: Optional[int] = None
    timestamp: float = field(default_factory=time.time)


@dataclass
class SystemTelemetry:
    """Live hardware and pipeline metrics for GUI dashboard.

    Attributes:
        cpu_percent: Current host CPU usage percentage.
        ram_mb: Process physical memory consumption in MB.
        vram_allocated_gb: NVIDIA GPU VRAM used by PyTorch/CTranslate2 in GB.
        vram_total_gb: Total NVIDIA GPU VRAM capacity in GB.
        active_backend: Configured coach backend ('groq' or 'ollama').
        active_whisper: Configured STT model size ('base', 'small', 'large-v3-turbo').
        average_stt_latency_ms: Rolling average STT latency in ms.
        english_accuracy_percent: Real-time fluency accuracy rate.
        timestamp: Wall-clock timestamp of the sample.
    """

    cpu_percent: float = 0.0
    ram_mb: float = 0.0
    vram_allocated_gb: float = 0.0
    vram_total_gb: float = 8.15
    active_backend: str = "groq"
    active_whisper: str = "small"
    average_stt_latency_ms: float = 0.0
    english_accuracy_percent: float = 100.0
    timestamp: datetime = field(default_factory=datetime.now)
