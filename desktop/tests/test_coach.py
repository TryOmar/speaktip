"""
Unit Tests — Coach Engine & Journal
=====================================
Tests the language gatekeeper, journal I/O, and CoachFeedback parsing.
No LLM calls are made.
"""

from __future__ import annotations

import json
import tempfile
from datetime import datetime
from pathlib import Path

import pytest
from pydantic import ValidationError

from src.contracts import CoachFeedback, TranscriptSegment
from src.coach_engine import CoachWorker, split_into_atomic_sentences
from src.journal import JournalWriter


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


def _make_segment(text: str = "hello world test", **kwargs) -> TranscriptSegment:
    """Create a TranscriptSegment with sensible defaults."""
    defaults = dict(
        text=text,
        detected_language="en",
        language_probability=0.95,
        inference_latency_ms=42.0,
        timestamp=datetime(2026, 11, 2, 14, 30, 0),
    )
    defaults.update(kwargs)
    return TranscriptSegment(**defaults)


def _make_feedback(**kwargs) -> CoachFeedback:
    """Create a CoachFeedback with sensible defaults."""
    defaults = dict(
        has_error=True,
        original="I am agree with you",
        corrected="I agree with you",
        reason="Incorrect verb form after 'am'.",
        better_native_alternative="I'm on the same page.",
    )
    defaults.update(kwargs)
    return CoachFeedback(**defaults)


# ===========================================================================
# A) Language Gatekeeper — _should_evaluate
# ===========================================================================


class TestShouldEvaluate:
    """Verify the English-word counting gate that prevents unnecessary LLM calls."""

    def test_pure_arabic_returns_false(self):
        """Case A: Pure Arabic text should NOT be evaluated."""
        text = "أنا رايح أعمل قهوة دلوقتي"
        assert CoachWorker._should_evaluate(text) is False

    def test_mixed_below_threshold_returns_false(self):
        """Case B: Mixed text with only 1 English word (below default threshold of 3)."""
        text = "أنا عملت push"
        assert CoachWorker._should_evaluate(text) is False

    def test_english_above_threshold_returns_true(self):
        """Case C: English text with enough words returns True."""
        text = "I am agree with your opinion about this architecture."
        assert CoachWorker._should_evaluate(text) is True

    def test_custom_threshold(self):
        """Honour a non-default min_english_words value."""
        text = "just two"
        assert CoachWorker._should_evaluate(text, min_english_words=2) is True
        assert CoachWorker._should_evaluate(text, min_english_words=3) is False

    def test_single_letter_words_ignored(self):
        """Single-letter tokens like 'I' or 'a' are NOT counted (regex requires 2+ chars)."""
        text = "I a b"  # three tokens but none has len >= 2
        assert CoachWorker._should_evaluate(text) is False

    def test_empty_string(self):
        """Empty string should return False."""
        assert CoachWorker._should_evaluate("") is False


# ===========================================================================
# B) Journal Writer
# ===========================================================================


class TestJournalWriter:
    """Test thread-safe Markdown journal creation and content structure."""

    def test_log_transcript_creates_file_and_appends_row(self, tmp_path: Path):
        journal = JournalWriter(logs_dir=tmp_path)
        segment = _make_segment(
            text="I want to refactor the service layer",
            detected_language="en",
        )

        journal.log_transcript(segment)

        expected_file = tmp_path / "english_learning_log_2026-11-02.md"
        assert expected_file.exists(), "Journal file was not created"

        content = expected_file.read_text(encoding="utf-8")

        # Header present (emoji-free)
        assert "# English Learning Journal" in content
        assert "## Chronological Transcript" in content

        # Transcript row present
        assert "14:30:00" in content
        assert "I want to refactor the service layer" in content
        assert "| en |" in content

    def test_log_correction_appends_corrections_section(self, tmp_path: Path):
        journal = JournalWriter(logs_dir=tmp_path)
        segment = _make_segment(text="I am agree with you")
        feedback = _make_feedback()

        # Must log transcript first to create the file
        journal.log_transcript(segment)
        journal.log_correction(segment, feedback)

        file_path = tmp_path / "english_learning_log_2026-11-02.md"
        content = file_path.read_text(encoding="utf-8")

        assert "## Coaching Corrections & Native Upgrades" in content
        assert "I am agree with you" in content
        assert "I agree with you" in content
        assert "I'm on the same page." in content

    def test_multiple_transcripts_appended(self, tmp_path: Path):
        journal = JournalWriter(logs_dir=tmp_path)

        for i in range(3):
            seg = _make_segment(text=f"utterance number {i}")
            journal.log_transcript(seg)

        file_path = tmp_path / "english_learning_log_2026-11-02.md"
        content = file_path.read_text(encoding="utf-8")

        assert content.count("utterance number") == 3

    def test_corrections_header_written_once(self, tmp_path: Path):
        """The corrections header should appear only once even after multiple corrections."""
        journal = JournalWriter(logs_dir=tmp_path)
        segment = _make_segment()
        feedback = _make_feedback()

        journal.log_transcript(segment)
        journal.log_correction(segment, feedback)
        journal.log_correction(segment, feedback)

        file_path = tmp_path / "english_learning_log_2026-11-02.md"
        content = file_path.read_text(encoding="utf-8")

        assert content.count("## Coaching Corrections") == 1


# ===========================================================================
# C) CoachFeedback Pydantic Parsing
# ===========================================================================


class TestCoachFeedbackParsing:
    """Validate CoachFeedback Pydantic model serialisation / deserialisation."""

    def test_valid_json_parsed_correctly(self):
        raw = json.dumps(
            {
                "has_error": True,
                "original": "I am agree",
                "corrected": "I agree",
                "reason": "Remove 'am' before 'agree'.",
                "better_native_alternative": "I concur.",
            }
        )
        fb = CoachFeedback.model_validate_json(raw)

        assert fb.has_error is True
        assert fb.original == "I am agree"
        assert fb.corrected == "I agree"
        assert fb.reason == "Remove 'am' before 'agree'."
        assert fb.better_native_alternative == "I concur."

    def test_missing_field_raises_validation_error(self):
        raw = json.dumps(
            {
                "has_error": True,
                # 'original' is missing
                "corrected": "fixed",
                "reason": "grammar",
                "better_native_alternative": "alt",
            }
        )
        with pytest.raises(ValidationError):
            CoachFeedback.model_validate_json(raw)

    def test_wrong_type_raises_validation_error(self):
        raw = json.dumps(
            {
                "has_error": "not_a_bool",  # should be bool
                "original": "text",
                "corrected": "text",
                "reason": "reason",
                "better_native_alternative": "alt",
            }
        )
        # Pydantic v2 coerces "not_a_bool" string → fails for strict, but
        # default mode may coerce.  Use model_validate with strict=True.
        with pytest.raises(ValidationError):
            CoachFeedback.model_validate(json.loads(raw), strict=True)

    def test_no_error_feedback(self):
        fb = CoachFeedback(
            has_error=False,
            original="This looks great.",
            corrected="This looks great.",
            reason="",
            better_native_alternative="",
        )
        assert fb.has_error is False
        assert fb.original == fb.corrected


class TestAtomicSentenceSplitting:
    """Verify split_into_atomic_sentences splits paragraphs and discourse markers."""

    def test_splits_on_punctuation(self):
        paragraph = "I was speaking with the client today. They were very happy with our progress! What do you think?"
        sentences = split_into_atomic_sentences(paragraph)
        assert len(sentences) == 3
        assert sentences[0] == "I was speaking with the client today."
        assert sentences[1] == "They were very happy with our progress!"
        assert sentences[2] == "What do you think?"

    def test_splits_long_run_on_sentence(self):
        long_run_on = (
            "We have completed the database migration yesterday, "
            "and then we started to test the backend API endpoints, "
            "so basically everything is running smoothly."
        )
        atomic = split_into_atomic_sentences(long_run_on, max_words=10)
        assert len(atomic) >= 2

    def test_short_sentence_intact(self):
        short = "This is a clean sentence."
        atomic = split_into_atomic_sentences(short, max_words=18)
        assert len(atomic) == 1
        assert atomic[0] == "This is a clean sentence."


class TestPinpointFeedback:
    """Verify CoachFeedback supports error_span, corrected_span, and category."""

    def test_pinpoint_fields_populated(self):
        fb = CoachFeedback(
            has_error=True,
            original="I am agree with your proposal",
            corrected="I agree with your proposal",
            error_span="am agree",
            corrected_span="agree",
            category="Grammar",
            reason="Do not use 'am' before 'agree'",
            better_native_alternative="I am on board with your proposal",
        )
        assert fb.error_span == "am agree"
        assert fb.corrected_span == "agree"
        assert fb.category == "Grammar"


class TestGroqModelFallback:
    """Verify CoachWorker automatically falls back to secondary Groq models on failure."""

    def test_fallback_on_primary_model_error(self, tmp_path):
        from unittest.mock import patch, MagicMock
        from src.config_loader import CoachConfig

        cfg = CoachConfig(backend="groq", groq_model="failing-model")
        worker = CoachWorker(
            transcript_queue=MagicMock(),
            stop_event=MagicMock(),
            cfg=cfg,
            notifier=MagicMock(),
            journal=MagicMock(),
            groq_api_key="gsk_test_key",
        )

        success_fb = CoachFeedback(
            has_error=False,
            original="Testing sentences",
            corrected="Testing sentences",
            reason="",
            better_native_alternative="Testing sentences",
        )

        calls = []

        def mock_call_groq(model, text, api_key):
            calls.append(model)
            if model == "failing-model":
                raise RuntimeError("Rate limit reached: 429")
            return success_fb, "{}"

        with patch("src.coach_engine._call_groq", side_effect=mock_call_groq):
            fb, raw, latency, model_used = worker.evaluate_with_telemetry("Testing sentences")

        assert fb.has_error is False
        assert "failing-model" in calls
        assert "openai/gpt-oss-20b" in calls
        assert model_used == "groq/openai/gpt-oss-20b"
