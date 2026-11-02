"""
Bilingual LLM Coaching Engine
==============================
Pulls ``TranscriptSegment`` objects from a shared queue, evaluates
English portions with an LLM (Ollama local or Groq cloud), and
dispatches ``CoachFeedback`` via a notifier + daily journal.

Supports automatic fallback between backends.
"""

from __future__ import annotations

import json
import logging
import queue
import re
import threading
import time
from typing import Any, Callable, Optional, Protocol, runtime_checkable

from src.config_loader import CoachConfig
from src.contracts import CoachFeedback, TranscriptSegment
from src.journal import JournalWriter

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# System Prompt (exact wording — do not modify)
# ---------------------------------------------------------------------------

SYSTEM_PROMPT: str = (
    "You are an elite, concise Real-Time English Communication Coach "
    "for a bilingual Arabic/English speaker. Analyze the English portions "
    "of the spoken transcript. Ignore Arabic words, STT punctuation quirks, "
    "and natural spoken fillers ('um', 'uh', 'like'). Set has_error to true "
    "ONLY if there is a genuine grammatical mistake (verb tense, preposition, "
    "subject-verb agreement, wrong word form) or unnatural non-native phrasing. "
    "Keep reason under 18 words. Output strictly valid JSON matching this "
    'schema: {"has_error": bool, "original": str, "corrected": str, '
    '"reason": str, "better_native_alternative": str}'
)

# ---------------------------------------------------------------------------
# Notifier protocol
# ---------------------------------------------------------------------------


@runtime_checkable
class Notifier(Protocol):
    """Minimal interface the CoachWorker expects for push notifications."""

    def notify(self, feedback: CoachFeedback) -> None: ...  # pragma: no cover


# ---------------------------------------------------------------------------
# Backend helpers
# ---------------------------------------------------------------------------


def _call_ollama(model: str, text: str) -> CoachFeedback:
    """Call the local Ollama server and return validated feedback."""
    import ollama  # lazy import — not needed when using Groq only

    response = ollama.chat(
        model=model,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": text},
        ],
        format=CoachFeedback.model_json_schema(),
        options={"temperature": 0.1},
    )
    raw: str = response["message"]["content"]
    return CoachFeedback.model_validate_json(raw)


def _call_groq(model: str, text: str, api_key: str) -> CoachFeedback:
    """Call the Groq cloud API and return validated feedback."""
    from groq import Groq  # lazy import

    client = Groq(api_key=api_key)
    response = client.chat.completions.create(
        model=model,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": text},
        ],
        response_format={"type": "json_object"},
        temperature=0.1,
    )
    raw: str = response.choices[0].message.content  # type: ignore[union-attr]
    return CoachFeedback.model_validate_json(raw)


# ---------------------------------------------------------------------------
# CoachWorker
# ---------------------------------------------------------------------------


class CoachWorker(threading.Thread):
    """Consumer thread that evaluates transcripts and dispatches coaching feedback.

    Parameters
    ----------
    transcript_queue:
        Shared queue fed by the transcription worker.
    stop_event:
        Signals the thread to finish its run loop gracefully.
    cfg:
        ``CoachConfig`` section of the application configuration.
    notifier:
        Any object implementing ``.notify(feedback)`` (e.g. toast UI).
    journal:
        ``JournalWriter`` instance for persisting transcripts & corrections.
    groq_api_key:
        Optional API key for the Groq backend (read from ``AppConfig``).
    """

    def __init__(
        self,
        transcript_queue: queue.Queue[TranscriptSegment],
        stop_event: threading.Event,
        cfg: CoachConfig,
        notifier: Notifier,
        journal: JournalWriter,
        groq_api_key: str | None = None,
        on_feedback: Optional[Callable[[CoachFeedback], None]] = None,
    ) -> None:
        super().__init__(daemon=True, name="CoachWorker")
        self.transcript_queue = transcript_queue
        self.stop_event = stop_event
        self.cfg = cfg
        self.notifier = notifier
        self.journal = journal
        self.groq_api_key = groq_api_key
        self.on_feedback = on_feedback

        self._last_notification_time: float = 0.0

    # -- Language gatekeeper ------------------------------------------------

    @staticmethod
    def _should_evaluate(text: str, min_english_words: int = 3) -> bool:
        """Return ``True`` only if *text* contains enough English words.

        English words are sequences of two or more ASCII letters.
        This prevents wasting LLM calls on pure-Arabic utterances.
        """
        english_word_count = len(re.findall(r"[a-zA-Z]{2,}", text))
        return english_word_count >= min_english_words

    # -- LLM evaluation with fallback --------------------------------------

    def evaluate(self, text: str) -> CoachFeedback:
        """Send *text* to the configured LLM backend; fall back on failure."""
        primary = self.cfg.backend.lower()

        backends: list[tuple[str, Any]] = []
        if primary == "ollama":
            backends = [("ollama", None), ("groq", None)]
        else:
            backends = [("groq", None), ("ollama", None)]

        last_exc: Exception | None = None
        for backend_name, _ in backends:
            try:
                if backend_name == "ollama":
                    return _call_ollama(self.cfg.ollama_model, text)
                else:
                    if not self.groq_api_key:
                        raise ValueError("Groq API key is not configured")
                    return _call_groq(
                        self.cfg.groq_model, text, self.groq_api_key
                    )
            except Exception as exc:
                last_exc = exc
                logger.warning(
                    "Backend '%s' failed (%s), falling back…",
                    backend_name,
                    exc,
                )

        # Both backends failed — reraise the last exception
        raise RuntimeError(
            f"All LLM backends failed. Last error: {last_exc}"
        ) from last_exc

    # -- Main loop ----------------------------------------------------------

    def run(self) -> None:
        """Pull transcripts from the queue until *stop_event* is set."""
        logger.info("CoachWorker started (backend=%s)", self.cfg.backend)

        while not self.stop_event.is_set():
            try:
                segment: TranscriptSegment = self.transcript_queue.get(
                    timeout=1.0,
                )
            except queue.Empty:
                continue

            # 1. Always log to journal
            try:
                self.journal.log_transcript(segment)
            except Exception:
                logger.exception("Failed to log transcript to journal")

            # 2. Gate — skip if not enough English
            if not self._should_evaluate(
                segment.text, self.cfg.min_english_words
            ):
                logger.debug(
                    "Skipping evaluation (insufficient English): %s",
                    segment.text[:60],
                )
                continue

            # 3. Evaluate
            try:
                feedback = self.evaluate(segment.text)
            except Exception:
                logger.exception("LLM evaluation failed for: %s", segment.text)
                continue

            if self.on_feedback is not None:
                try:
                    self.on_feedback(feedback)
                except Exception:
                    logger.exception("on_feedback callback failed")

            # 4. Log correction if the LLM found an error
            if feedback.has_error:
                try:
                    self.journal.log_correction(segment, feedback)
                except Exception:
                    logger.exception("Failed to log correction to journal")

                # 5. Notify (with cooldown)
                now = time.time()
                if (
                    now - self._last_notification_time
                    >= self.cfg.notification_cooldown_sec
                ):
                    try:
                        self.notifier.notify(feedback)
                        self._last_notification_time = now
                    except Exception:
                        logger.exception("Notifier failed")

        logger.info("CoachWorker stopped")
