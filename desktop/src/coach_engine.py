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
from src.contracts import AITelemetryRecord, CoachFeedback, TranscriptSegment
from src.journal import JournalWriter

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# System Prompt (exact wording — do not modify)
# ---------------------------------------------------------------------------

SYSTEM_PROMPT: str = (
    "You are an elite, concise Real-Time English Coach. You receive a single short spoken sentence or clause.\n"
    "1. Ignore STT punctuation quirks, capitalization, Arabic words, and harmless spoken fillers ('um', 'uh', 'like', 'you know'). "
    "NEVER flag missing periods, commas, run-on punctuation, or capitalization—the input comes from a microphone and has no spoken punctuation.\n"
    "2. Set has_error to true ONLY if there is a clear grammar, tense, preposition, article, or awkward phrasing error.\n"
    "3. Keep original and corrected focused strictly on the short clause (under 15 words).\n"
    "4. Populate error_span with the exact 1-5 wrong words from original, and corrected_span with the exact 1-5 fixed words in corrected.\n"
    "5. Set category to one of: 'Grammar', 'Verb Tense', 'Preposition', 'Word Choice', 'Phrasing'.\n"
    "6. Keep reason under 15 words. Output strictly valid JSON matching this schema: "
    '{"has_error": bool, "original": str, "corrected": str, "error_span": str, "corrected_span": str, '
    '"category": str, "reason": str, "better_native_alternative": str}'
)


def _is_punctuation_only_diff(original: str, corrected: str) -> bool:
    """Returns True if the only difference between original and corrected is punctuation or casing."""
    clean_orig = re.sub(r'[^a-zA-Z0-9\s]', '', original).lower().split()
    clean_corr = re.sub(r'[^a-zA-Z0-9\s]', '', corrected).lower().split()
    return clean_orig == clean_corr


def split_into_atomic_sentences(text: str, max_words: int = 18) -> list[str]:
    """Split a paragraph or long thought into individual atomic sentences/clauses.

    1. Splits on sentence-ending punctuation [.!?]+.
    2. If any resulting sentence exceeds max_words, splits on spoken discourse markers
       and conjunctions (e.g. ', and ', ', but ', ', so ', ' because ', ' which ', ' and then ', ' so basically ').
    """
    stripped = text.strip()
    if not stripped:
        return []

    # First pass: split on punctuation
    raw_sentences = [s.strip() for s in re.split(r'(?<=[.!?])\s+', stripped) if s.strip()]

    conjunction_pattern = re.compile(
        r'(?i)\s*(?:,\s*(?:and|but|so|however|because|or)|'
        r'\s+\b(?:and then|so basically|because of that|which means|however|therefore)\b)\s*'
    )

    atomic_sentences: list[str] = []
    for sentence in raw_sentences:
        words = sentence.split()
        if len(words) <= max_words:
            atomic_sentences.append(sentence)
        else:
            # Split by discourse markers/conjunctions
            clauses = [c.strip() for c in conjunction_pattern.split(sentence) if c.strip()]
            if not clauses:
                atomic_sentences.append(sentence)
            else:
                for clause in clauses:
                    if clause:
                        atomic_sentences.append(clause)

    return atomic_sentences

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

GROQ_FALLBACK_MODELS: tuple[str, ...] = (
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
    "allam-2-7b",
)


def _clean_json_str(raw: str) -> str:
    """Extract and isolate valid JSON content from markdown wrappers."""
    stripped = raw.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?\s*", "", stripped, flags=re.IGNORECASE)
        stripped = re.sub(r"\s*```$", "", stripped)
    start = stripped.find("{")
    end = stripped.rfind("}")
    if start != -1 and end != -1 and end > start:
        return stripped[start : end + 1]
    return stripped


def _call_ollama(model: str, text: str) -> tuple[CoachFeedback, str]:
    """Call the local Ollama server and return validated feedback + raw json."""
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
    cleaned = _clean_json_str(raw)
    fb = CoachFeedback.model_validate_json(cleaned)
    if fb.has_error and _is_punctuation_only_diff(fb.original, fb.corrected):
        fb.has_error = False
    return fb, raw


def _call_groq(model: str, text: str, api_key: str) -> tuple[CoachFeedback, str]:
    """Call the Groq cloud API and return validated feedback + raw json."""
    from groq import Groq  # lazy import

    client = Groq(api_key=api_key)
    try:
        response = client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": text},
            ],
            response_format={"type": "json_object"},
            temperature=0.1,
        )
        raw: str = response.choices[0].message.content or "{}"
    except Exception as exc:
        err_msg = str(exc).lower()
        if "json_validate_failed" in err_msg or "failed to validate json" in err_msg:
            logger.warning("Groq json_object mode failed for %s, retrying standard call...", model)
            response = client.chat.completions.create(
                model=model,
                messages=[
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": text},
                ],
                temperature=0.1,
            )
            raw = response.choices[0].message.content or "{}"
        else:
            raise

    cleaned = _clean_json_str(raw)
    fb = CoachFeedback.model_validate_json(cleaned)
    if fb.has_error and _is_punctuation_only_diff(fb.original, fb.corrected):
        fb.has_error = False
    return fb, raw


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
        on_telemetry_record: Optional[Callable[[AITelemetryRecord], None]] = None,
    ) -> None:
        super().__init__(daemon=True, name="CoachWorker")
        self.transcript_queue = transcript_queue
        self.stop_event = stop_event
        self.cfg = cfg
        self.notifier = notifier
        self.journal = journal
        self.groq_api_key = groq_api_key
        self.on_feedback = on_feedback
        self.on_telemetry_record = on_telemetry_record

        self._last_notification_time: float = 0.0

    def update_config(self, cfg: CoachConfig | dict) -> None:
        """Dynamically update coach configuration without thread restart."""
        if isinstance(cfg, dict):
            coach_data = cfg.get("coach", cfg)
            if isinstance(coach_data, dict):
                if "backend" in coach_data:
                    self.cfg.backend = coach_data["backend"]
                if "ollama_model" in coach_data:
                    self.cfg.ollama_model = coach_data["ollama_model"]
                if "groq_model" in coach_data:
                    self.cfg.groq_model = coach_data["groq_model"]
                if "min_english_words" in coach_data:
                    self.cfg.min_english_words = int(coach_data["min_english_words"])
                if "max_sentence_words" in coach_data:
                    self.cfg.max_sentence_words = int(coach_data["max_sentence_words"])
                if "notification_cooldown_sec" in coach_data:
                    self.cfg.notification_cooldown_sec = int(coach_data["notification_cooldown_sec"])
                if "coaching_mode" in coach_data:
                    self.cfg.coaching_mode = coach_data["coaching_mode"]
            if "audio" in cfg and isinstance(cfg["audio"], dict):
                if "coaching_mode" in cfg["audio"]:
                    self.cfg.coaching_mode = cfg["audio"]["coaching_mode"]
        elif hasattr(cfg, "coaching_mode"):
            self.cfg = cfg
        logger.info(
            "CoachWorker config dynamically updated (coaching_mode=%s, backend=%s)",
            getattr(self.cfg, "coaching_mode", "coach_you_only"),
            self.cfg.backend,
        )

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

    def evaluate_with_telemetry(self, text: str) -> tuple[CoachFeedback, str, int, str]:
        """Send *text* to the configured LLM backend; return feedback, raw output, latency, model."""
        primary = self.cfg.backend.lower()

        last_exc: Exception | None = None
        t0 = time.perf_counter()

        def _try_groq() -> tuple[CoachFeedback, str, int, str]:
            if not self.groq_api_key:
                raise ValueError("Groq API key is not configured")

            models_to_try = [self.cfg.groq_model]
            for candidate in GROQ_FALLBACK_MODELS:
                if candidate not in models_to_try:
                    models_to_try.append(candidate)

            last_groq_exc: Exception | None = None
            for model_candidate in models_to_try:
                try:
                    fb, raw = _call_groq(model_candidate, text, self.groq_api_key)
                    latency_ms = int((time.perf_counter() - t0) * 1000)
                    return fb, raw, latency_ms, f"groq/{model_candidate}"
                except Exception as exc:
                    last_groq_exc = exc
                    logger.warning("Groq model '%s' failed (%s), trying next fallback...", model_candidate, exc)

            raise RuntimeError(f"All Groq models failed. Last error: {last_groq_exc}") from last_groq_exc

        def _try_ollama() -> tuple[CoachFeedback, str, int, str]:
            fb, raw = _call_ollama(self.cfg.ollama_model, text)
            latency_ms = int((time.perf_counter() - t0) * 1000)
            return fb, raw, latency_ms, f"ollama/{self.cfg.ollama_model}"

        runners = [_try_ollama, _try_groq] if primary == "ollama" else [_try_groq, _try_ollama]

        for runner in runners:
            try:
                return runner()
            except Exception as exc:
                last_exc = exc
                logger.warning("Backend runner failed (%s), falling back…", exc)

        raise RuntimeError(f"All LLM backends failed. Last error: {last_exc}") from last_exc

    def evaluate(self, text: str) -> CoachFeedback:
        """Send *text* to the configured LLM backend; fall back on failure."""
        fb, _, _, _ = self.evaluate_with_telemetry(text)
        return fb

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

            # 1. Always log whole segment to journal
            try:
                self.journal.log_transcript(segment)
            except Exception:
                logger.exception("Failed to log transcript to journal")

            # ── Selective Coaching Scope Gatekeeper ──
            # If segment is from far-end discord and coaching_mode is "coach_you_only", bypass LLM
            coaching_mode = getattr(self.cfg, "coaching_mode", "coach_you_only")
            is_discord = getattr(segment, "track", "you") == "discord"
            if is_discord and coaching_mode == "coach_you_only":
                logger.debug("Skipping LLM coaching for DISCORD segment (Coach You Only mode)")
                if self.on_telemetry_record is not None:
                    try:
                        self.on_telemetry_record(
                            AITelemetryRecord(
                                utterance_id=segment.utterance_id,
                                raw_transcript=segment.text,
                                language_detected=segment.detected_language,
                                ai_status="SKIPPED",
                                skip_reason="Discord track context only (Coach You Only mode)",
                                model_name="none",
                                timestamp=time.time(),
                                track=segment.track,
                                speaker_label=segment.speaker_label,
                            )
                        )
                    except Exception:
                        pass
                continue

            # 2. Split into atomic sentences
            max_words = getattr(self.cfg, "max_sentence_words", 18)
            atomic_sentences = split_into_atomic_sentences(segment.text, max_words=max_words)
            if not atomic_sentences:
                atomic_sentences = [segment.text]

            active_model = f"groq/{self.cfg.groq_model}" if self.cfg.backend == "groq" else f"ollama/{self.cfg.ollama_model}"

            for sentence in atomic_sentences:
                # Gate — skip if not enough English
                if not self._should_evaluate(sentence, self.cfg.min_english_words):
                    skip_reason = "Arabic bypassed" if re.search(r"[\u0600-\u06FF]", sentence) else "Below min word count (<3 words)"
                    logger.debug("Skipping evaluation (%s): %s", skip_reason, sentence[:60])
                    if self.on_telemetry_record is not None:
                        try:
                            self.on_telemetry_record(
                                AITelemetryRecord(
                                    utterance_id=segment.utterance_id,
                                    raw_transcript=sentence,
                                    language_detected=segment.detected_language,
                                    ai_status="SKIPPED",
                                    skip_reason=skip_reason,
                                    model_name=active_model,
                                    timestamp=time.time(),
                                    track=getattr(segment, "track", "you"),
                                    speaker_label=getattr(segment, "speaker_label", "YOU"),
                                )
                            )
                        except Exception:
                            logger.exception("Failed to emit SKIPPED telemetry record")
                    continue

                # Emit PENDING telemetry
                if self.on_telemetry_record is not None:
                    try:
                        self.on_telemetry_record(
                            AITelemetryRecord(
                                utterance_id=segment.utterance_id,
                                raw_transcript=sentence,
                                language_detected=segment.detected_language,
                                ai_status="PENDING",
                                model_name=active_model,
                                system_prompt=SYSTEM_PROMPT,
                                user_prompt=sentence,
                                timestamp=time.time(),
                                track=getattr(segment, "track", "you"),
                                speaker_label=getattr(segment, "speaker_label", "YOU"),
                            )
                        )
                    except Exception:
                        pass

                # 3. Evaluate atomic sentence
                try:
                    feedback, raw_response, latency_ms, model_used = self.evaluate_with_telemetry(sentence)
                    feedback.utterance_id = segment.utterance_id
                    feedback.track = getattr(segment, "track", "you")
                    feedback.speaker_label = getattr(segment, "speaker_label", "YOU")
                except Exception as exc:
                    logger.exception("LLM evaluation failed for: %s", sentence)
                    if self.on_telemetry_record is not None:
                        try:
                            self.on_telemetry_record(
                                AITelemetryRecord(
                                    utterance_id=segment.utterance_id,
                                    raw_transcript=sentence,
                                    language_detected=segment.detected_language,
                                    ai_status="ERROR",
                                    model_name=active_model,
                                    system_prompt=SYSTEM_PROMPT,
                                    user_prompt=sentence,
                                    raw_response=str(exc),
                                    timestamp=time.time(),
                                    track=getattr(segment, "track", "you"),
                                    speaker_label=getattr(segment, "speaker_label", "YOU"),
                                )
                            )
                        except Exception:
                            pass
                    continue

                # Emit REVIEWED telemetry
                if self.on_telemetry_record is not None:
                    try:
                        self.on_telemetry_record(
                            AITelemetryRecord(
                                utterance_id=segment.utterance_id,
                                raw_transcript=sentence,
                                language_detected=segment.detected_language,
                                ai_status="REVIEWED",
                                model_name=model_used,
                                system_prompt=SYSTEM_PROMPT,
                                user_prompt=sentence,
                                raw_response=raw_response,
                                latency_ms=latency_ms,
                                timestamp=time.time(),
                                track=getattr(segment, "track", "you"),
                                speaker_label=getattr(segment, "speaker_label", "YOU"),
                            )
                        )
                    except Exception:
                        logger.exception("Failed to emit REVIEWED telemetry record")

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
