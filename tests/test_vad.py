"""
Tests for the Audio Capture / VAD Pipeline
===========================================
All tests run without a real microphone by mocking ``sounddevice.InputStream``
and injecting synthetic audio through the worker's internal queue.
"""

from __future__ import annotations

import queue
import threading
import time
from unittest.mock import MagicMock, patch

import numpy as np
import pytest

from src.audio_capture import AudioCaptureWorker
from src.config_loader import AudioConfig
from src.contracts import AudioSegment


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _default_cfg(**overrides) -> AudioConfig:
    """Return an AudioConfig with fast-test-friendly defaults."""
    defaults = dict(
        sample_rate=16000,
        chunk_ms=30,
        vad_threshold=0.5,
        silence_duration_ms=300,   # shorter for test speed
        pre_roll_ms=450,
        max_segment_sec=30,
    )
    defaults.update(overrides)
    return AudioConfig(**defaults)


def _make_sine_chunks(
    freq: float,
    duration_sec: float,
    sample_rate: int = 16000,
    chunk_samples: int = 480,
) -> list[np.ndarray]:
    """Generate a sine wave split into chunk-sized 1-D float32 arrays."""
    total_samples = int(sample_rate * duration_sec)
    t = np.arange(total_samples, dtype=np.float32) / sample_rate
    wave = (np.sin(2 * np.pi * freq * t) * 0.8).astype(np.float32)
    return [
        wave[i : i + chunk_samples]
        for i in range(0, total_samples, chunk_samples)
        if i + chunk_samples <= total_samples
    ]


def _make_silence_chunks(
    duration_sec: float,
    sample_rate: int = 16000,
    chunk_samples: int = 480,
) -> list[np.ndarray]:
    """Generate silence split into chunk-sized 1-D float32 arrays."""
    total_samples = int(sample_rate * duration_sec)
    silence = np.zeros(total_samples, dtype=np.float32)
    return [
        silence[i : i + chunk_samples]
        for i in range(0, total_samples, chunk_samples)
        if i + chunk_samples <= total_samples
    ]


def _build_fake_vad_model(speech_chunks: set[int] | None = None, threshold: float = 0.5):
    """Return a callable that mimics Silero VAD's __call__.

    If *speech_chunks* is provided, those chunk indices (counted globally
    across all calls) return a probability above *threshold*; everything
    else returns a low probability.

    When *speech_chunks* is ``None`` the model returns ``threshold + 0.3``
    for any non-silent frame (RMS > 0.01) and ``0.0`` for silence.
    """
    call_counter = {"n": 0}

    def fake_vad(tensor, sr):
        idx = call_counter["n"]
        call_counter["n"] += 1

        if speech_chunks is not None:
            return threshold + 0.3 if idx in speech_chunks else 0.0

        # Heuristic: loud audio → speech
        rms = float(tensor.float().pow(2).mean().sqrt())
        return threshold + 0.3 if rms > 0.01 else 0.0

    return fake_vad


@pytest.fixture()
def _patch_sounddevice():
    """Mock ``sounddevice.InputStream`` so no real audio device is needed.

    The mock context-manager does nothing; audio is fed directly into the
    worker's ``_internal_queue``.
    """
    mock_stream = MagicMock()
    mock_stream.__enter__ = MagicMock(return_value=mock_stream)
    mock_stream.__exit__ = MagicMock(return_value=False)

    with patch("src.audio_capture.sd.InputStream", return_value=mock_stream):
        yield


def _feed_and_collect(
    worker: AudioCaptureWorker,
    chunks: list[np.ndarray],
    output_queue: queue.Queue,
    *,
    inter_chunk_delay: float = 0.0,
    settle_time: float = 0.3,
) -> list[AudioSegment]:
    """Feed *chunks* into the worker's internal queue, wait, then stop it.

    Returns all AudioSegment objects collected from *output_queue*.
    """
    worker.start()
    # Give the run-loop a moment to initialise
    time.sleep(0.05)

    for chunk in chunks:
        worker._internal_queue.put_nowait(chunk)
        if inter_chunk_delay:
            time.sleep(inter_chunk_delay)

    # Allow time for the worker to process all queued chunks
    time.sleep(settle_time)

    worker.stop_event.set()
    worker.join(timeout=3)

    segments: list[AudioSegment] = []
    while not output_queue.empty():
        segments.append(output_queue.get_nowait())
    return segments


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

class TestSpeechDetection:
    """Synthetic speech (sine wave) followed by silence should emit exactly
    one AudioSegment."""

    @pytest.mark.usefixtures("_patch_sounddevice")
    def test_sine_then_silence_produces_one_segment(self):
        cfg = _default_cfg(silence_duration_ms=300)
        chunk_samples = int(cfg.sample_rate * cfg.chunk_ms / 1000)  # 480

        speech = _make_sine_chunks(440, 3.0, cfg.sample_rate, chunk_samples)
        silence = _make_silence_chunks(2.0, cfg.sample_rate, chunk_samples)
        all_chunks = speech + silence

        out_q: queue.Queue[AudioSegment] = queue.Queue()
        stop = threading.Event()
        pause = threading.Event()

        worker = AudioCaptureWorker(out_q, stop, pause, cfg)
        # Bypass real VAD model loading
        worker._load_vad_model = MagicMock()
        worker._vad_model = _build_fake_vad_model()

        segments = _feed_and_collect(worker, all_chunks, out_q)

        assert len(segments) == 1, (
            f"Expected exactly 1 segment, got {len(segments)}"
        )
        seg = segments[0]
        assert seg.pcm_data.dtype == np.float32
        assert seg.duration_sec > 0
        assert seg.pcm_data.ndim == 1


class TestSilenceOnly:
    """Pure silence should produce zero AudioSegments."""

    @pytest.mark.usefixtures("_patch_sounddevice")
    def test_silence_produces_no_segments(self):
        cfg = _default_cfg()
        chunk_samples = int(cfg.sample_rate * cfg.chunk_ms / 1000)

        silence = _make_silence_chunks(5.0, cfg.sample_rate, chunk_samples)

        out_q: queue.Queue[AudioSegment] = queue.Queue()
        stop = threading.Event()
        pause = threading.Event()

        worker = AudioCaptureWorker(out_q, stop, pause, cfg)
        worker._load_vad_model = MagicMock()
        worker._vad_model = _build_fake_vad_model()

        segments = _feed_and_collect(worker, silence, out_q)

        assert len(segments) == 0, (
            f"Expected 0 segments from pure silence, got {len(segments)}"
        )


class TestPreRollBuffer:
    """The emitted segment should be LONGER than just the speech portion
    because the pre-roll buffer is prepended."""

    @pytest.mark.usefixtures("_patch_sounddevice")
    def test_preroll_extends_segment(self):
        cfg = _default_cfg(pre_roll_ms=450, silence_duration_ms=300)
        chunk_samples = int(cfg.sample_rate * cfg.chunk_ms / 1000)

        # 1 second of silence (fills pre-roll), then 1 second of speech,
        # then 1 second of silence (triggers finalization).
        silence_before = _make_silence_chunks(1.0, cfg.sample_rate, chunk_samples)
        speech = _make_sine_chunks(440, 1.0, cfg.sample_rate, chunk_samples)
        silence_after = _make_silence_chunks(1.0, cfg.sample_rate, chunk_samples)
        all_chunks = silence_before + speech + silence_after

        out_q: queue.Queue[AudioSegment] = queue.Queue()
        stop = threading.Event()
        pause = threading.Event()

        worker = AudioCaptureWorker(out_q, stop, pause, cfg)
        worker._load_vad_model = MagicMock()
        worker._vad_model = _build_fake_vad_model()

        segments = _feed_and_collect(worker, all_chunks, out_q)

        assert len(segments) == 1, (
            f"Expected exactly 1 segment, got {len(segments)}"
        )
        seg = segments[0]

        # The speech portion alone is ~1.0 s. With pre-roll (~0.45 s)
        # and trailing silence frames before finalization, the segment
        # should be noticeably longer than 1.0 s.
        speech_only_duration = 1.0
        assert seg.duration_sec > speech_only_duration, (
            f"Segment duration {seg.duration_sec:.3f}s should exceed "
            f"speech-only duration {speech_only_duration}s due to pre-roll"
        )

        # Pre-roll should contribute at least a few hundred ms
        pre_roll_expected_sec = cfg.pre_roll_ms / 1000.0
        # The segment should be at least speech + some fraction of pre-roll
        assert seg.duration_sec >= speech_only_duration + pre_roll_expected_sec * 0.5, (
            f"Pre-roll not contributing enough: segment={seg.duration_sec:.3f}s, "
            f"expected ≥ {speech_only_duration + pre_roll_expected_sec * 0.5:.3f}s"
        )


class TestPauseEvent:
    """When pause_event is set, no segments should be emitted even with
    speech-like audio."""

    @pytest.mark.usefixtures("_patch_sounddevice")
    def test_paused_produces_no_segments(self):
        cfg = _default_cfg(silence_duration_ms=300)
        chunk_samples = int(cfg.sample_rate * cfg.chunk_ms / 1000)

        speech = _make_sine_chunks(440, 3.0, cfg.sample_rate, chunk_samples)
        silence = _make_silence_chunks(2.0, cfg.sample_rate, chunk_samples)
        all_chunks = speech + silence

        out_q: queue.Queue[AudioSegment] = queue.Queue()
        stop = threading.Event()
        pause = threading.Event()
        pause.set()  # ← PAUSED from the start

        worker = AudioCaptureWorker(out_q, stop, pause, cfg)
        worker._load_vad_model = MagicMock()
        worker._vad_model = _build_fake_vad_model()

        segments = _feed_and_collect(worker, all_chunks, out_q)

        assert len(segments) == 0, (
            f"Expected 0 segments while paused, got {len(segments)}"
        )


class TestMaxSegmentLength:
    """Segments should be finalized when they reach max_segment_sec,
    even without a silence gap."""

    @pytest.mark.usefixtures("_patch_sounddevice")
    def test_max_length_triggers_finalization(self):
        cfg = _default_cfg(
            max_segment_sec=2,
            silence_duration_ms=60000,  # effectively disabled
        )
        chunk_samples = int(cfg.sample_rate * cfg.chunk_ms / 1000)

        # 5 seconds of continuous speech — should trigger at least 2 segments
        speech = _make_sine_chunks(440, 5.0, cfg.sample_rate, chunk_samples)

        out_q: queue.Queue[AudioSegment] = queue.Queue()
        stop = threading.Event()
        pause = threading.Event()

        worker = AudioCaptureWorker(out_q, stop, pause, cfg)
        worker._load_vad_model = MagicMock()
        worker._vad_model = _build_fake_vad_model()

        segments = _feed_and_collect(worker, speech, out_q, settle_time=0.5)

        assert len(segments) >= 2, (
            f"Expected ≥2 segments from 5s speech with max_segment_sec=2, "
            f"got {len(segments)}"
        )
        # Each segment should be ≤ max_segment_sec + pre-roll
        for seg in segments:
            max_allowed = cfg.max_segment_sec + cfg.pre_roll_ms / 1000.0 + 0.1
            assert seg.duration_sec <= max_allowed, (
                f"Segment too long: {seg.duration_sec:.3f}s > {max_allowed:.3f}s"
            )


class TestSoftCut:
    """When speech exceeds soft_cut_sec, a shorter pause (240ms) should trigger finalization."""

    @pytest.mark.usefixtures("_patch_sounddevice")
    def test_soft_cut_triggers_on_micro_pause(self):
        cfg = _default_cfg(
            soft_cut_sec=1.0,           # Lowered for fast testing
            silence_duration_ms=1000,    # Normal silence is 1.0s
            max_segment_sec=10,
        )
        chunk_samples = int(cfg.sample_rate * cfg.chunk_ms / 1000)

        # 1.2s of speech + 300ms micro-pause + 500ms speech + 1.2s silence
        speech1 = _make_sine_chunks(440, 1.2, cfg.sample_rate, chunk_samples)
        micro_pause = _make_silence_chunks(0.30, cfg.sample_rate, chunk_samples)
        speech2 = _make_sine_chunks(440, 0.5, cfg.sample_rate, chunk_samples)
        final_silence = _make_silence_chunks(1.2, cfg.sample_rate, chunk_samples)

        all_chunks = speech1 + micro_pause + speech2 + final_silence

        out_q: queue.Queue[AudioSegment] = queue.Queue()
        stop = threading.Event()
        pause = threading.Event()

        worker = AudioCaptureWorker(out_q, stop, pause, cfg)
        worker._load_vad_model = MagicMock()
        worker._vad_model = _build_fake_vad_model()

        segments = _feed_and_collect(worker, all_chunks, out_q, settle_time=0.4)

        # Because speech1 > 1.0s, micro_pause (0.3s >= 0.24s) should trigger finalization of segment 1!
        # Then speech2 is finalized by final_silence -> 2 segments total!
        assert len(segments) == 2, (
            f"Expected 2 segments via soft-cut micro-pause, got {len(segments)}"
        )
