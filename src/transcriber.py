"""
Transcriber Worker — CUDA-accelerated faster-whisper STT
=========================================================
Pulls AudioSegment objects from audio_queue, runs GPU-accelerated
Whisper inference via faster-whisper, applies hallucination guardrails,
and pushes clean TranscriptSegment objects to transcript_queue.

Supports runtime model hot-swap via reload_model() for tray-menu
switching between model sizes (e.g. "small" ↔ "large-v3-turbo").
"""

from __future__ import annotations

import logging
import queue
import threading
import time
from typing import Callable, Optional
from datetime import datetime

from faster_whisper import WhisperModel

from src.config_loader import STTConfig
from src.contracts import AudioSegment, TranscriptSegment

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Hallucination filter constants
# ---------------------------------------------------------------------------

HALLUCINATION_STRINGS: frozenset[str] = frozenset({
    "Thank you.",
    "Thanks for watching.",
    "Subtitles by",
    "اشتركوا في القناة",
    "Thank you for watching.",
    "Please subscribe.",
    "like and subscribe",
    "thanks for watching",
    "thank you.",
})

NO_SPEECH_PROB_THRESHOLD: float = 0.6


def is_hallucination(text: str) -> bool:
    """Return True if *text* matches a known Whisper hallucination pattern."""
    stripped = text.strip()
    if not stripped:
        return True
    if stripped in HALLUCINATION_STRINGS:
        return True
    # Case-insensitive check for robustness
    if stripped.lower() in {h.lower() for h in HALLUCINATION_STRINGS}:
        return True
    return False


def is_repetition_loop(text: str) -> bool:
    """Return True if text contains repeating n-gram loops (e.g. 3+ words repeated 3+ times)."""
    words = text.strip().split()
    n = len(words)
    if n < 6:
        return False
    for k in range(2, min(9, n // 3 + 1)):
        for i in range(n - 3 * k + 1):
            chunk1 = words[i : i + k]
            chunk2 = words[i + k : i + 2 * k]
            chunk3 = words[i + 2 * k : i + 3 * k]
            if chunk1 == chunk2 == chunk3:
                return True
    return False


def strip_repetition_loop(text: str) -> str:
    """Remove trailing repetition loops from text."""
    words = text.strip().split()
    n = len(words)
    if n < 6:
        return text
    for k in range(2, min(9, n // 3 + 1)):
        for i in range(n - 3 * k + 1):
            chunk1 = words[i : i + k]
            chunk2 = words[i + k : i + 2 * k]
            chunk3 = words[i + 2 * k : i + 3 * k]
            if chunk1 == chunk2 == chunk3:
                # Keep first occurrence, drop subsequent repeats
                return " ".join(words[: i + k])
    return text


# ---------------------------------------------------------------------------
# TranscriberWorker
# ---------------------------------------------------------------------------

class TranscriberWorker(threading.Thread):
    """Background thread that consumes AudioSegments and produces TranscriptSegments.

    Args:
        audio_queue: Queue of AudioSegment objects from the capture pipeline.
        transcript_queue: Queue where TranscriptSegment results are pushed.
        stop_event: Threading event signalling the worker to shut down.
        cfg: STTConfig with model_size, device, compute_type, initial_prompt.
    """

    def __init__(
        self,
        audio_queue: queue.Queue[AudioSegment],
        transcript_queue: queue.Queue[TranscriptSegment],
        stop_event: threading.Event,
        cfg: STTConfig,
        on_transcript: Optional[Callable[[TranscriptSegment], None]] = None,
    ) -> None:
        super().__init__(daemon=True, name="TranscriberWorker")
        self.audio_queue = audio_queue
        self.transcript_queue = transcript_queue
        self.stop_event = stop_event
        self.cfg = cfg
        self.on_transcript = on_transcript

        # Lock guards model access during hot-swap via reload_model()
        self._model_lock = threading.Lock()
        self._model: WhisperModel = self._load_model(cfg.model_size)

    # ------------------------------------------------------------------
    # Model lifecycle
    # ------------------------------------------------------------------

    def _load_model(self, model_size: str) -> WhisperModel:
        """Instantiate a WhisperModel on the configured device."""
        logger.info(
            "Loading faster-whisper model '%s' on %s (%s)…",
            model_size,
            self.cfg.device,
            self.cfg.compute_type,
        )
        model = WhisperModel(
            model_size,
            device=self.cfg.device,
            compute_type=self.cfg.compute_type,
        )
        logger.info("Model '%s' loaded successfully.", model_size)
        return model

    def reload_model(self, new_size: str) -> None:
        """Hot-swap the Whisper model at runtime (thread-safe).

        Called from the tray-menu thread to switch between model sizes
        such as ``"small"`` and ``"large-v3-turbo"`` without restarting
        the worker.
        """
        logger.info("Reload requested: %s → %s", self.cfg.model_size, new_size)
        new_model = self._load_model(new_size)
        with self._model_lock:
            old_model = self._model
            self._model = new_model
            self.cfg.model_size = new_size
        # Allow old model to be garbage-collected (frees VRAM)
        del old_model
        logger.info("Model reload complete — now using '%s'.", new_size)

    # ------------------------------------------------------------------
    # Transcription core
    # ------------------------------------------------------------------

    def _transcribe(self, audio_segment: AudioSegment) -> TranscriptSegment | None:
        """Run inference on a single AudioSegment and return a TranscriptSegment.

        Returns None if the audio contained no valid speech.
        """
        t0 = time.perf_counter()

        lang_mode = getattr(self.cfg, "language_mode", "en_ar_only")
        forced_lang = "en" if lang_mode == "en_only" else None

        beam_size = getattr(self.cfg, "beam_size", 1)
        best_of = 1
        temperature = float(getattr(self.cfg, "temperature", 0.0))
        repetition_penalty = float(getattr(self.cfg, "repetition_penalty", 1.15))
        no_repeat_ngram_size = int(getattr(self.cfg, "no_repeat_ngram_size", 3))

        with self._model_lock:
            segments, info = self._model.transcribe(
                audio_segment.pcm_data,
                language=forced_lang,
                initial_prompt=self.cfg.initial_prompt,
                beam_size=beam_size,
                best_of=best_of,
                temperature=temperature,
                repetition_penalty=repetition_penalty,
                no_repeat_ngram_size=no_repeat_ngram_size,
                vad_filter=False,  # Silero VAD already handled upstream
                condition_on_previous_text=False,  # Prevents hallucination loops in 24/7 operation
            )

            # Strict Language Whitelist: If en_ar_only and language is foreign, force re-decode to English
            if lang_mode == "en_ar_only" and info.language not in ("en", "ar"):
                logger.warning(
                    "Detected non-target language '%s' (prob=%.2f). Enforcing re-decode to English...",
                    info.language,
                    info.language_probability,
                )
                segments, info = self._model.transcribe(
                    audio_segment.pcm_data,
                    language="en",
                    initial_prompt=self.cfg.initial_prompt,
                    beam_size=beam_size,
                    best_of=best_of,
                    temperature=temperature,
                    repetition_penalty=repetition_penalty,
                    no_repeat_ngram_size=no_repeat_ngram_size,
                    vad_filter=False,
                    condition_on_previous_text=False,
                )

            # Materialise the generator while we hold the lock
            valid_texts: list[str] = []
            for seg in segments:
                # Guardrail 1: high no-speech probability
                if seg.no_speech_prob > NO_SPEECH_PROB_THRESHOLD:
                    logger.debug(
                        "Skipping segment (no_speech_prob=%.2f): %r",
                        seg.no_speech_prob,
                        seg.text,
                    )
                    continue

                # Guardrail 2: known hallucination strings
                if is_hallucination(seg.text):
                    logger.debug("Skipping hallucination: %r", seg.text)
                    continue

                valid_texts.append(seg.text.strip())

        latency_ms = (time.perf_counter() - t0) * 1000.0

        raw_joined = " ".join(valid_texts).strip()
        joined = strip_repetition_loop(raw_joined).strip()
        if not joined:
            logger.debug(
                "No valid speech in %.1f s audio (latency %.0f ms).",
                audio_segment.duration_sec,
                latency_ms,
            )
            return None

        return TranscriptSegment(
            text=joined,
            detected_language=info.language,
            language_probability=info.language_probability,
            inference_latency_ms=latency_ms,
            timestamp=audio_segment.timestamp,
        )

    # ------------------------------------------------------------------
    # Thread main loop
    # ------------------------------------------------------------------

    def run(self) -> None:
        """Main loop: pull audio, transcribe, push results."""
        logger.info("TranscriberWorker started.")
        while not self.stop_event.is_set():
            try:
                audio_seg: AudioSegment = self.audio_queue.get(timeout=1.0)
            except queue.Empty:
                continue

            try:
                result = self._transcribe(audio_seg)
                if result is not None:
                    self.transcript_queue.put(result)
                    if self.on_transcript is not None:
                        try:
                            self.on_transcript(result)
                        except Exception:
                            logger.exception("on_transcript callback failed")
                    logger.info(
                        "[%s p=%.2f %.0fms] %s",
                        result.detected_language,
                        result.language_probability,
                        result.inference_latency_ms,
                        result.text[:120],
                    )
            except Exception:
                logger.exception("Transcription error — skipping segment.")

        logger.info("TranscriberWorker stopped.")
