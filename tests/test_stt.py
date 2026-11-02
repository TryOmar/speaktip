"""
STT Engine Tests
================
Validates CUDA availability, model loading, transcription pipeline,
and hallucination filtering for the faster-whisper transcription worker.

Run with:
    .\.venv\Scripts\python.exe -m pytest tests/test_stt.py -v
"""

from __future__ import annotations

import queue
import threading
from datetime import datetime

import numpy as np
import pytest
import torch

from src.config_loader import STTConfig
from src.contracts import AudioSegment, TranscriptSegment
from src.transcriber import (
    HALLUCINATION_STRINGS,
    TranscriberWorker,
    is_hallucination,
    is_repetition_loop,
    strip_repetition_loop,
)


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def stt_cfg() -> STTConfig:
    """Return an STTConfig using the tiny 'base' model for fast CI tests."""
    return STTConfig(
        model_size="base",
        device="cuda",
        compute_type="float16",
    )


@pytest.fixture
def synthetic_audio() -> AudioSegment:
    """Create a 3-second synthetic audio segment (sine wave, 16 kHz, float32)."""
    sample_rate = 16_000
    duration_sec = 3.0
    num_samples = int(sample_rate * duration_sec)
    # 440 Hz sine wave — not real speech, but exercises the full pipeline
    t = np.linspace(0, duration_sec, num_samples, dtype=np.float32)
    pcm = (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    return AudioSegment(
        pcm_data=pcm,
        duration_sec=duration_sec,
        timestamp=datetime.now(),
    )


# ---------------------------------------------------------------------------
# Test 1: CUDA Availability
# ---------------------------------------------------------------------------

class TestCUDA:
    """Verify that a CUDA GPU is visible to PyTorch."""

    def test_cuda_is_available(self) -> None:
        assert torch.cuda.is_available(), (
            "CUDA is not available — ensure NVIDIA drivers and "
            "torch+cu126 are installed correctly."
        )
        gpu_name = torch.cuda.get_device_name(0)
        print(f"\n[OK] CUDA GPU detected: {gpu_name}")
        print(f"  CUDA version: {torch.version.cuda}")
        print(f"  PyTorch version: {torch.__version__}")


# ---------------------------------------------------------------------------
# Test 2: Model Loading
# ---------------------------------------------------------------------------

@pytest.mark.skipif(not torch.cuda.is_available(), reason="No CUDA GPU")
class TestModelLoading:
    """Verify that faster-whisper loads a model on CUDA without errors."""

    def test_load_base_model(self, stt_cfg: STTConfig) -> None:
        from faster_whisper import WhisperModel

        model = WhisperModel(
            stt_cfg.model_size,
            device=stt_cfg.device,
            compute_type=stt_cfg.compute_type,
        )
        assert model is not None
        print(f"\n[OK] WhisperModel '{stt_cfg.model_size}' loaded on {stt_cfg.device}")


# ---------------------------------------------------------------------------
# Test 3: Transcription Pipeline
# ---------------------------------------------------------------------------

@pytest.mark.skipif(not torch.cuda.is_available(), reason="No CUDA GPU")
class TestTranscription:
    """End-to-end test: AudioSegment → TranscriberWorker → TranscriptSegment."""

    def test_transcribe_synthetic_audio(
        self,
        stt_cfg: STTConfig,
        synthetic_audio: AudioSegment,
    ) -> None:
        audio_q: queue.Queue[AudioSegment] = queue.Queue()
        transcript_q: queue.Queue[TranscriptSegment] = queue.Queue()
        stop_event = threading.Event()

        worker = TranscriberWorker(
            audio_queue=audio_q,
            transcript_queue=transcript_q,
            stop_event=stop_event,
            cfg=stt_cfg,
        )
        worker.start()

        # Feed synthetic audio
        audio_q.put(synthetic_audio)

        # Wait for the worker to process (generous timeout for first-run model load)
        stop_event.set()
        worker.join(timeout=30.0)
        assert not worker.is_alive(), "TranscriberWorker did not shut down in time."

        # For synthetic audio (sine wave), result may be None (no valid speech)
        # or a TranscriptSegment — either outcome is acceptable.
        # We're testing the pipeline completes without errors.
        if not transcript_q.empty():
            result = transcript_q.get_nowait()
            assert isinstance(result, TranscriptSegment)
            assert isinstance(result.text, str)
            assert result.inference_latency_ms > 0
            print(f"\n✓ Got transcript: {result.text!r}")
            print(f"  Language: {result.detected_language} (p={result.language_probability:.2f})")
            print(f"  Latency: {result.inference_latency_ms:.0f} ms")
        else:
            # No speech detected in synthetic audio — that's perfectly fine
            print("\n✓ Pipeline completed — no speech detected in synthetic audio (expected).")


# ---------------------------------------------------------------------------
# Test 4: Hallucination Filter
# ---------------------------------------------------------------------------

class TestHallucinationFilter:
    """Verify is_hallucination() catches known bad strings."""

    @pytest.mark.parametrize(
        "text",
        [
            "Thank you.",
            "Thanks for watching.",
            "Subtitles by",
            "اشتركوا في القناة",
            "  Thank you.  ",   # padded whitespace
            "",                 # empty
            "   ",              # whitespace only
            "\n\t",             # whitespace variants
        ],
    )
    def test_known_hallucinations_are_caught(self, text: str) -> None:
        assert is_hallucination(text) is True, f"Should be hallucination: {text!r}"

    @pytest.mark.parametrize(
        "text",
        [
            "Hello, how are you?",
            "I'm working on the API integration.",
            "أنا بشتغل على المشروع",
            "The function returns a boolean value.",
        ],
    )
    def test_real_speech_is_not_filtered(self, text: str) -> None:
        assert is_hallucination(text) is False, f"Should NOT be hallucination: {text!r}"

    def test_all_known_hallucinations_are_caught(self) -> None:
        """Ensure every string in HALLUCINATION_STRINGS is caught."""
        for h in HALLUCINATION_STRINGS:
            assert is_hallucination(h) is True, f"Missed hallucination: {h!r}"


class TestRepetitionLoop:
    """Verify repetition loop detection and stripping."""

    def test_detects_consecutive_phrase_loop(self) -> None:
        loop_text = "että se on tärkeää että se on tärkeää että se on tärkeää"
        assert is_repetition_loop(loop_text) is True

    def test_does_not_flag_normal_sentences(self) -> None:
        normal_text = "I think that this approach is very important for the team."
        assert is_repetition_loop(normal_text) is False

    def test_strips_repetition_loop_tail(self) -> None:
        repeated = "I need to discuss this issue I need to discuss this issue I need to discuss this issue"
        cleaned = strip_repetition_loop(repeated)
        assert cleaned == "I need to discuss this issue"
