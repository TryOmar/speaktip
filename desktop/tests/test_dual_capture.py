"""
Unit Tests for Dual-Track Audio Capture ([YOU] vs [DISCORD]) & AEC Integration
=============================================================================
Tests:
1. Verification of track attribution ("you" vs "discord").
2. Independent queues: you_audio_queue vs discord_audio_queue.
3. Dynamic config update at runtime.
Strictly zero emojis.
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


def _fake_vad(tensor, sr):
    rms = float(tensor.float().pow(2).mean().sqrt())
    return 0.9 if rms > 0.01 else 0.0


@pytest.fixture()
def _mock_sounddevice():
    mock_stream = MagicMock()
    mock_stream.__enter__ = MagicMock(return_value=mock_stream)
    mock_stream.__exit__ = MagicMock(return_value=False)
    with patch("src.audio_capture.sd.InputStream", return_value=mock_stream):
        yield


@pytest.mark.usefixtures("_mock_sounddevice")
def test_dual_track_queues_and_attribution():
    """Verify you_audio_queue and discord_audio_queue receive strictly attributed segments."""
    cfg = AudioConfig(
        sample_rate=16000,
        chunk_ms=30,
        vad_threshold=0.5,
        silence_duration_ms=150,
        pre_roll_ms=150,
        max_segment_sec=10,
        enable_speaker_loopback=True,
        enable_aec=False,
    )
    chunk_samples = int(16000 * 30 / 1000)

    you_q: queue.Queue[AudioSegment] = queue.Queue()
    discord_q: queue.Queue[AudioSegment] = queue.Queue()
    stop = threading.Event()
    pause = threading.Event()
    level_samples = []

    worker = AudioCaptureWorker(
        audio_queue=you_q,
        stop_event=stop,
        pause_event=pause,
        cfg=cfg,
        discord_audio_queue=discord_q,
        on_level_sample=lambda s: level_samples.append(s),
    )
    worker._load_vad_model = MagicMock()
    worker._start_wasapi_loopback = MagicMock()
    worker._close_wasapi_loopback = MagicMock()
    worker._vad_model = _fake_vad
    worker._spk_vad_model = _fake_vad

    # Mock source detector to ensure deterministic label in unit test
    worker.source_detector.get_active_source = MagicMock(
        return_value=MagicMock(
            badge_label="DISCORD",
            subtitle_label="Received via Discord",
            process_name="discord.exe",
        )
    )

    worker.start()
    time.sleep(0.05)

    # 1. Feed near-end mic sine wave
    t = np.arange(chunk_samples, dtype=np.float32) / 16000
    sine = (np.sin(2 * np.pi * 440 * t) * 0.5).astype(np.float32)
    silence = np.zeros(chunk_samples, dtype=np.float32)

    for _ in range(15):  # 450ms speech
        worker._internal_queue.put_nowait(sine)
    for _ in range(8):   # 240ms silence to finalize
        worker._internal_queue.put_nowait(silence)

    # 2. Feed far-end discord loopback frames (160 samples = 10ms)
    t10 = np.arange(160, dtype=np.float32) / 16000
    sine10 = (np.sin(2 * np.pi * 880 * t10) * 0.6).astype(np.float32)
    silence10 = np.zeros(160, dtype=np.float32)

    for _ in range(45):  # 450ms far-end speech
        worker._discord_chunk_queue.put_nowait(sine10)
    for _ in range(25):  # 250ms silence to finalize
        worker._discord_chunk_queue.put_nowait(silence10)

    time.sleep(0.5)
    worker.stop_event.set()
    worker.join(timeout=3)

    # Verify Track 1 [YOU]
    you_segs = []
    while not you_q.empty():
        you_segs.append(you_q.get_nowait())

    assert len(you_segs) >= 1
    for seg in you_segs:
        assert seg.track == "you"
        assert seg.speaker_label == "YOU"

    # Verify Track 2 [DISCORD]
    discord_segs = []
    while not discord_q.empty():
        discord_segs.append(discord_q.get_nowait())

    assert len(discord_segs) >= 1
    for seg in discord_segs:
        assert seg.track == "discord"
        assert seg.speaker_label == "DISCORD"

    # Verify Dual-Lane AudioLevelSample telemetry emission
    assert len(level_samples) >= 1
    sample = level_samples[-1]
    assert hasattr(sample, "raw_mic_rms")
    assert hasattr(sample, "bleed_gate_closed")
    assert sample.active_speaker_label == "DISCORD"


@pytest.mark.usefixtures("_mock_sounddevice")
def test_speaker_complete_sentence_continuity_and_no_dropped_frames():
    """Verify speaker loopback bridges clause pauses and does not chop speech into small fragments."""
    cfg = AudioConfig(
        sample_rate=16000,
        chunk_ms=30,
        vad_threshold=0.5,
        silence_duration_ms=650,
        pre_roll_ms=300,
        max_segment_sec=12,
        enable_speaker_loopback=True,
        enable_aec=False,
    )

    you_q: queue.Queue[AudioSegment] = queue.Queue()
    discord_q: queue.Queue[AudioSegment] = queue.Queue()
    stop = threading.Event()
    pause = threading.Event()

    worker = AudioCaptureWorker(
        audio_queue=you_q,
        stop_event=stop,
        pause_event=pause,
        cfg=cfg,
        discord_audio_queue=discord_q,
    )
    worker._load_vad_model = MagicMock()
    worker._start_wasapi_loopback = MagicMock()
    worker._close_wasapi_loopback = MagicMock()
    worker._vad_model = _fake_vad
    worker._spk_vad_model = _fake_vad

    worker.source_detector.get_active_source = MagicMock(
        return_value=MagicMock(
            badge_label="YOUTUBE",
            subtitle_label="Received via YouTube",
            process_name="chrome.exe",
        )
    )

    worker.start()
    time.sleep(0.05)

    t10 = np.arange(160, dtype=np.float32) / 16000
    sine10 = (np.sin(2 * np.pi * 600 * t10) * 0.5).astype(np.float32)
    silence10 = np.zeros(160, dtype=np.float32)

    # Clause 1: "I'm going to show you how to..." (600ms = 60 frames)
    for _ in range(60):
        worker._discord_chunk_queue.put_nowait(sine10)

    # Mid-sentence clause pause (350ms = 35 frames of silence — should NOT split sentence!)
    for _ in range(35):
        worker._discord_chunk_queue.put_nowait(silence10)

    # Clause 2: "...in the next video" (600ms = 60 frames)
    for _ in range(60):
        worker._discord_chunk_queue.put_nowait(sine10)

    # Final sentence termination (1000ms = 100 frames of true silence)
    for _ in range(100):
        worker._discord_chunk_queue.put_nowait(silence10)

    time.sleep(0.6)
    worker.stop_event.set()
    worker.join(timeout=3)

    discord_segs = []
    while not discord_q.empty():
        discord_segs.append(discord_q.get_nowait())

    # Must produce exactly ONE complete sentence segment, NOT chopped fragments
    assert len(discord_segs) == 1, f"Expected 1 complete sentence, got {len(discord_segs)} fragmented segments"
    seg = discord_segs[0]
    assert seg.track == "discord"
    assert seg.speaker_label == "YOUTUBE"
    # Total duration should include clause 1 + mid-pause + clause 2 (+ pre-roll)
    assert seg.duration_sec >= 1.5, f"Segment too short: {seg.duration_sec:.2f}s"


@pytest.mark.usefixtures("_mock_sounddevice")
def test_speaker_soft_cut_prevents_giant_run_on_segments():
    """Verify speaker loopback triggers soft-cut on breath pause (280ms) after 5.5s of speech."""
    cfg = AudioConfig(
        sample_rate=16000,
        chunk_ms=30,
        vad_threshold=0.5,
        silence_duration_ms=650,
        pre_roll_ms=300,
        max_segment_sec=12,
        enable_speaker_loopback=True,
        enable_aec=False,
    )

    you_q: queue.Queue[AudioSegment] = queue.Queue()
    discord_q: queue.Queue[AudioSegment] = queue.Queue()
    stop = threading.Event()
    pause = threading.Event()

    worker = AudioCaptureWorker(
        audio_queue=you_q,
        stop_event=stop,
        pause_event=pause,
        cfg=cfg,
        discord_audio_queue=discord_q,
    )
    worker._load_vad_model = MagicMock()
    worker._start_wasapi_loopback = MagicMock()
    worker._close_wasapi_loopback = MagicMock()
    worker._vad_model = _fake_vad
    worker._spk_vad_model = _fake_vad

    worker.source_detector.get_active_source = MagicMock(
        return_value=MagicMock(
            badge_label="YOUTUBE",
            subtitle_label="Received via YouTube",
            process_name="chrome.exe",
        )
    )

    worker.start()
    time.sleep(0.05)

    t10 = np.arange(160, dtype=np.float32) / 16000
    sine10 = (np.sin(2 * np.pi * 500 * t10) * 0.5).astype(np.float32)
    silence10 = np.zeros(160, dtype=np.float32)

    # 1. First sentence: 5.6s of continuous speech (560 frames of 10ms)
    for _ in range(560):
        worker._discord_chunk_queue.put_nowait(sine10)

    # 2. Breath pause: 280ms (28 frames of 10ms — soft cut should trigger here!)
    for _ in range(28):
        worker._discord_chunk_queue.put_nowait(silence10)

    # 3. Second sentence: 1.5s of speech (150 frames)
    for _ in range(150):
        worker._discord_chunk_queue.put_nowait(sine10)

    # 4. Final silence: 700ms (70 frames)
    for _ in range(70):
        worker._discord_chunk_queue.put_nowait(silence10)

    time.sleep(0.6)
    worker.stop_event.set()
    worker.join(timeout=3)

    discord_segs = []
    while not discord_q.empty():
        discord_segs.append(discord_q.get_nowait())

    # Must produce 2 medium-sized segments split at the 280ms breath pause, NOT 1 giant run-on paragraph
    assert len(discord_segs) == 2, f"Expected 2 medium segments, got {len(discord_segs)}"
    assert 4.5 <= discord_segs[0].duration_sec <= 6.5, f"Segment 1 out of bounds: {discord_segs[0].duration_sec:.2f}s"
    assert 1.2 <= discord_segs[1].duration_sec <= 2.5, f"Segment 2 out of bounds: {discord_segs[1].duration_sec:.2f}s"


@pytest.mark.usefixtures("_mock_sounddevice")
def test_discard_undersized_speaker_fragments():
    """Verify audio fragments shorter than 450ms are discarded and not emitted."""
    cfg = AudioConfig(
        sample_rate=16000,
        chunk_ms=30,
        vad_threshold=0.5,
        silence_duration_ms=650,
        pre_roll_ms=100,
        max_segment_sec=10,
        enable_speaker_loopback=True,
        enable_aec=False,
    )

    you_q: queue.Queue[AudioSegment] = queue.Queue()
    discord_q: queue.Queue[AudioSegment] = queue.Queue()
    stop = threading.Event()
    pause = threading.Event()

    worker = AudioCaptureWorker(
        audio_queue=you_q,
        stop_event=stop,
        pause_event=pause,
        cfg=cfg,
        discord_audio_queue=discord_q,
    )
    worker._load_vad_model = MagicMock()
    worker._start_wasapi_loopback = MagicMock()
    worker._close_wasapi_loopback = MagicMock()
    worker._vad_model = _fake_vad
    worker._spk_vad_model = _fake_vad

    worker.start()
    time.sleep(0.05)

    t10 = np.arange(160, dtype=np.float32) / 16000
    sine10 = (np.sin(2 * np.pi * 500 * t10) * 0.5).astype(np.float32)
    silence10 = np.zeros(160, dtype=np.float32)

    # Undersized speech: only 150ms of speech + 600ms silence
    for _ in range(15):
        worker._discord_chunk_queue.put_nowait(sine10)
    for _ in range(60):
        worker._discord_chunk_queue.put_nowait(silence10)

    time.sleep(0.5)
    worker.stop_event.set()
    worker.join(timeout=3)

    discord_segs = []
    while not discord_q.empty():
        discord_segs.append(discord_q.get_nowait())

    # Undersized fragment (< 450ms) must be dropped
    assert len(discord_segs) == 0, f"Expected 0 segments, got {len(discord_segs)}"


@pytest.mark.usefixtures("_mock_sounddevice")
def test_full_duplex_double_talk_pipeline():
    """Verify that during simultaneous speaker playback and user speech (Double-Talk),
    the Near-End mic channel is NOT muted/zeroed (no hard gate block), and both tracks
    emit their respective AudioSegments."""
    cfg = AudioConfig(
        sample_rate=16000,
        chunk_ms=30,
        vad_threshold=0.5,
        silence_duration_ms=180,
        pre_roll_ms=120,
        max_segment_sec=10,
        enable_speaker_loopback=True,
        enable_aec=True,
    )
    chunk_samples = int(16000 * 30 / 1000)

    you_q: queue.Queue[AudioSegment] = queue.Queue()
    discord_q: queue.Queue[AudioSegment] = queue.Queue()
    stop = threading.Event()
    pause = threading.Event()
    samples = []

    worker = AudioCaptureWorker(
        audio_queue=you_q,
        stop_event=stop,
        pause_event=pause,
        cfg=cfg,
        discord_audio_queue=discord_q,
        on_level_sample=lambda s: samples.append(s),
    )
    worker._load_vad_model = MagicMock()
    worker._start_wasapi_loopback = MagicMock()
    worker._close_wasapi_loopback = MagicMock()
    worker._vad_model = _fake_vad
    worker._spk_vad_model = _fake_vad

    worker.start()
    time.sleep(0.05)

    t30 = np.arange(chunk_samples, dtype=np.float32) / 16000
    user_sine = (np.sin(2 * np.pi * 350 * t30) * 0.45).astype(np.float32)
    silence30 = np.zeros(chunk_samples, dtype=np.float32)

    t10 = np.arange(160, dtype=np.float32) / 16000
    spk_sine10 = (np.sin(2 * np.pi * 880 * t10) * 0.50).astype(np.float32)
    spk_silence10 = np.zeros(160, dtype=np.float32)

    # Simultaneous Double-Talk: 600ms of speaker + 600ms of user speech
    for _ in range(20):  # 20 * 30ms = 600ms user speech
        worker._internal_queue.put_nowait(user_sine)
        # Simultaneously feed speaker chunks (3 x 10ms per 30ms)
        for _ in range(3):
            worker._discord_chunk_queue.put_nowait(spk_sine10)

    # Trailing silence to trigger segment finalization
    for _ in range(12):  # 360ms silence
        worker._internal_queue.put_nowait(silence30)
        for _ in range(3):
            worker._discord_chunk_queue.put_nowait(spk_silence10)

    time.sleep(0.6)
    worker.stop_event.set()
    worker.join(timeout=3)

    you_segments = []
    while not you_q.empty():
        you_segments.append(you_q.get_nowait())

    discord_segments = []
    while not discord_q.empty():
        discord_segments.append(discord_q.get_nowait())

    # User mic segment MUST NOT be dropped or zeroed by speaker playback
    assert len(you_segments) >= 1, "Expected user AudioSegment to be captured during double-talk"
    assert you_segments[0].track == "you"
    assert you_segments[0].duration_sec >= 0.5
    assert not np.allclose(you_segments[0].pcm_data, 0.0), "User audio must not be digital zeros"

    # Discord track must also emit
    assert len(discord_segments) >= 1, "Expected speaker AudioSegment to be captured"
    assert discord_segments[0].track == "discord"

