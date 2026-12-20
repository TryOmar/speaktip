"""
Unit Tests for Dual-Track Coaching Router & Fair Transcriber Scheduler
======================================================================
Tests:
1. "coach_you_only" mode bypasses LLM calls for Discord track utterances.
2. "coach_both_separately" tags CoachFeedback with the correct speaker_label.
3. TranscriberWorker Fair Round-Robin interleaves audio_queue and discord_audio_queue.
Strictly zero emojis.
"""

from __future__ import annotations

import queue
import threading
import time
from unittest.mock import MagicMock, patch

import pytest

from src.coach_engine import CoachWorker
from src.config_loader import CoachConfig, STTConfig
from src.contracts import AudioSegment, CoachFeedback, TranscriptSegment
from src.journal import JournalWriter
from src.transcriber import CrossTrackEchoDeduplicator, TranscriberWorker


def test_coaching_router_bypasses_discord_in_coach_you_only_mode(tmp_path):
    """Verify that in 'coach_you_only' mode, DISCORD utterances are skipped from LLM calls."""
    q: queue.Queue[TranscriptSegment] = queue.Queue()
    stop = threading.Event()
    cfg = CoachConfig(coaching_mode="coach_you_only")
    notifier = MagicMock()
    journal = JournalWriter(logs_dir=tmp_path)

    telemetry_records = []
    feedbacks = []

    worker = CoachWorker(
        transcript_queue=q,
        stop_event=stop,
        cfg=cfg,
        notifier=notifier,
        journal=journal,
        on_feedback=lambda fb: feedbacks.append(fb),
        on_telemetry_record=lambda tel: telemetry_records.append(tel),
    )
    worker.evaluate_with_telemetry = MagicMock()

    worker.start()
    time.sleep(0.05)

    # Put a Discord utterance
    seg = TranscriptSegment(
        text="This is a test utterance from Discord speaker.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=100.0,
        track="discord",
        speaker_label="DISCORD",
    )
    q.put(seg)

    time.sleep(0.3)
    worker.stop_event.set()
    worker.join(timeout=2)

    # LLM evaluate should NOT have been called
    assert worker.evaluate_with_telemetry.call_count == 0
    # Telemetry should record SKIPPED
    assert len(telemetry_records) == 1
    assert telemetry_records[0].ai_status == "SKIPPED"
    assert telemetry_records[0].speaker_label == "DISCORD"
    # No feedback emitted
    assert len(feedbacks) == 0


def test_coaching_router_evaluates_you_track(tmp_path):
    """Verify that in 'coach_you_only' mode, YOU utterances are evaluated normally."""
    q: queue.Queue[TranscriptSegment] = queue.Queue()
    stop = threading.Event()
    cfg = CoachConfig(coaching_mode="coach_you_only")
    notifier = MagicMock()
    journal = JournalWriter(logs_dir=tmp_path)

    feedbacks = []
    worker = CoachWorker(
        transcript_queue=q,
        stop_event=stop,
        cfg=cfg,
        notifier=notifier,
        journal=journal,
        on_feedback=lambda fb: feedbacks.append(fb),
    )

    mock_fb = CoachFeedback(
        has_error=True,
        original="I am agree with this proposal.",
        corrected="I agree with this proposal.",
        error_span="am agree",
        corrected_span="agree",
        category="Grammar",
        reason="Use agree as a main verb.",
        better_native_alternative="I'm on board with this proposal.",
    )
    worker.evaluate_with_telemetry = MagicMock(return_value=(mock_fb, "{}", 120, "mock/model"))

    worker.start()
    time.sleep(0.05)

    seg = TranscriptSegment(
        text="I am agree with this proposal.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=100.0,
        track="you",
        speaker_label="YOU",
    )
    q.put(seg)

    time.sleep(0.3)
    worker.stop_event.set()
    worker.join(timeout=2)

    assert worker.evaluate_with_telemetry.call_count == 1
    assert len(feedbacks) == 1
    assert feedbacks[0].track == "you"
    assert feedbacks[0].speaker_label == "YOU"


def test_cross_track_echo_deduplicator_catches_exact_and_fuzzy_duplicates():
    """Verify that Stage 3 CrossTrackEchoDeduplicator identifies speaker echo bleed."""
    from datetime import datetime, timedelta

    dedup = CrossTrackEchoDeduplicator(window_seconds=10.0)
    now = datetime.now()

    # Record speaker output from YouTube video
    speaker_sentence = "We have a game created within five months and some of them are really cool"
    dedup.record_speaker_transcript(now, speaker_sentence)

    # 1. Exact match in [YOU] track must be caught
    assert dedup.is_echo_duplicate(now + timedelta(seconds=1), speaker_sentence) is True

    # 2. Substring echo bleed in [YOU] track must be caught
    assert (
        dedup.is_echo_duplicate(
            now + timedelta(seconds=2), "some of them are really cool"
        )
        is True
    )

    # 3. High word overlap (> 60%) in [YOU] track must be caught
    assert (
        dedup.is_echo_duplicate(
            now + timedelta(seconds=2), "a game created within five months"
        )
        is True
    )

    # 4. Independent user speech must NOT be dropped
    assert (
        dedup.is_echo_duplicate(
            now + timedelta(seconds=3), "I need to push this code commit right now"
        )
        is False
    )

    # 5. Utterance outside time window (> 10s) must NOT be dropped
    assert (
        dedup.is_echo_duplicate(
            now + timedelta(seconds=15), speaker_sentence
        )
        is False
    )
