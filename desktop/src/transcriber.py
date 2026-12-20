"""
Transcriber Worker — CUDA-accelerated faster-whisper STT
=========================================================
Pulls AudioSegment objects from audio_queue, runs GPU-accelerated
Whisper inference via faster-whisper, applies hallucination guardrails,
and pushes clean TranscriptSegment objects to transcript_queue.

Supports runtime model hot-swap via reload_model() for tray-menu
switching between model sizes (e.g. "small" <-> "large-v3-turbo").
"""

from __future__ import annotations

import collections
from datetime import datetime
from difflib import SequenceMatcher
import logging
import queue
import re
import threading
import time
from typing import Any, Callable, Optional

from faster_whisper import WhisperModel
import numpy as np

from src.config_loader import STTConfig
from src.contracts import AudioSegment, PartialTranscriptSegment, TranscriptSegment

try:
    from src.gui.bridge import bridge
except Exception:
    bridge = None

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Hallucination filter constants
# ---------------------------------------------------------------------------

SINGLE_WORD_HALLUCINATIONS: frozenset[str] = frozenset({
    "hmm", "uh", "um", "ah", "you", "the", "and", "yeah", "toom"
})
SILENCE_HALLUCINATIONS: frozenset[str] = SINGLE_WORD_HALLUCINATIONS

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
    "thank you",
    "thank you very much",
    "see you in the next video",
    "subscribe to the channel",
})

PROMPT_AND_SILENCE_HALLUCINATIONS: tuple[str, ...] = (
    "clear conversation in english and egyptian arabic",
    "clear conversation in english",
    "thanks for watching",
    "thank you for watching",
    "see you in the next video",
    "subscribe to the channel",
    "subtitles by",
    "amara.org",
    "amaraorg",
    "thank you very much",
)

NO_SPEECH_PROB_THRESHOLD: float = 0.55


def _prepare_audio(pcm_in: np.ndarray) -> np.ndarray:
    """Pre-STT DC offset removal and peak normalization with noise guard."""
    if len(pcm_in) == 0:
        return np.empty(0, dtype=np.float32)
    pcm = pcm_in - float(np.mean(pcm_in))
    rms = float(np.sqrt(np.mean(pcm ** 2)))
    if rms < 0.008:
        return np.empty(0, dtype=np.float32)
    if rms >= 0.012:
        peak = float(np.max(np.abs(pcm)))
        if 0.0 < peak < 0.70:
            target_peak = 0.70  # -3.1 dBFS target
            gain = min(3.5, target_peak / peak)  # Max +10.9 dB gain cap
            pcm = pcm * gain
    return pcm.astype(np.float32)


def _is_hallucination(text: str, info: Any = None, rms: float = 0.0) -> bool:
    """Return True if text matches known Whisper hallucinations, prompt echoes, or low-energy noise."""
    stripped = text.strip()
    if not stripped:
        return True

    # Punctuation-only string guard
    if not any(c.isalnum() for c in stripped):
        return True

    # Check against known exact/case-insensitive hallucination strings (including Arabic)
    if stripped in HALLUCINATION_STRINGS or stripped.lower() in {h.lower() for h in HALLUCINATION_STRINGS}:
        return True

    text_clean = re.sub(r"[^a-z0-9\s]", "", text.lower()).strip()

    # Discard any transcript if text_clean contains or matches known Whisper silence/prompt hallucinations
    for phrase in PROMPT_AND_SILENCE_HALLUCINATIONS:
        clean_phrase = re.sub(r"[^a-z0-9\s]", "", phrase.lower()).strip()
        if clean_phrase and clean_phrase in text_clean:
            return True
        if phrase.lower() in text.lower():
            return True

    # Discard single-word filler/noise hallucinations
    # ({"hmm", "uh", "um", "ah", "you", "the", "and", "yeah", "toom"})
    # whenever rms < 0.020 or segment no_speech_prob > 0.45 or language_probability < 0.78
    words = text_clean.split()
    if len(words) == 1 and words[0] in SINGLE_WORD_HALLUCINATIONS:
        no_speech_prob: Optional[float] = None
        language_prob: Optional[float] = None
        if info is not None:
            if isinstance(info, dict):
                no_speech_prob = info.get("no_speech_prob")
                language_prob = info.get("language_probability")
            else:
                if hasattr(info, "no_speech_prob"):
                    no_speech_prob = getattr(info, "no_speech_prob")
                if hasattr(info, "language_probability"):
                    language_prob = getattr(info, "language_probability")

        if rms < 0.020:
            return True
        if no_speech_prob is not None and float(no_speech_prob) > 0.45:
            return True
        if language_prob is not None and float(language_prob) < 0.78:
            return True

    return False


def is_hallucination(text: str) -> bool:
    """Return True if *text* matches a known Whisper hallucination pattern (backward compatibility)."""
    return _is_hallucination(text)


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


class CrossTrackEchoDeduplicator:
    """
    Stage 3 Post-STT Defense:
    Prevents any residual speaker bleed that slipped past VAD from being emitted
    as a false [YOU] card if its words overlap with recent Track 2 speaker output.
    """

    def __init__(self, window_seconds: float = 10.0) -> None:
        self.window_seconds = window_seconds
        self._recent_speaker_utterances: collections.deque[tuple[datetime, str]] = (
            collections.deque(maxlen=40)
        )

    @staticmethod
    def _normalize(text: str) -> str:
        return re.sub(r"[^a-z0-9\s]", "", text.lower()).strip()

    def record_speaker_transcript(self, timestamp: Optional[datetime], text: Optional[str]) -> None:
        if not text:
            return
        ts = timestamp or datetime.now()
        norm = self._normalize(text)
        if norm:
            self._recent_speaker_utterances.append((ts, norm))

    def is_echo_duplicate(self, you_timestamp: Optional[datetime], you_text: Optional[str]) -> bool:
        if not you_text:
            return True
        you_norm = self._normalize(you_text)
        if not you_norm:
            return True

        ts = you_timestamp or datetime.now()
        you_words = set(you_norm.split())
        for spk_time, spk_norm in self._recent_speaker_utterances:
            if abs((ts - spk_time).total_seconds()) <= self.window_seconds:
                # 1. Substring check (e.g., mic picked up part of the video sentence)
                if len(you_norm) >= 6 and (you_norm in spk_norm or spk_norm in you_norm):
                    return True
                # 2. SequenceMatcher ratio check
                if SequenceMatcher(None, you_norm, spk_norm).ratio() >= 0.52:
                    return True
                # 3. Word-level containment check
                spk_words = set(spk_norm.split())
                if you_words and (len(you_words & spk_words) / len(you_words)) >= 0.60:
                    return True
        return False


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
        discord_audio_queue: Optional[queue.Queue[AudioSegment]] = None,
        partial_audio_queue: Optional[queue.Queue[AudioSegment]] = None,
        on_partial_transcript: Optional[Callable[[PartialTranscriptSegment], None]] = None,
    ) -> None:
        super().__init__(daemon=True, name="TranscriberWorker")
        self.audio_queue = audio_queue
        self.discord_audio_queue = discord_audio_queue
        self.partial_audio_queue = partial_audio_queue
        self.transcript_queue = transcript_queue
        self.stop_event = stop_event
        self.cfg = cfg
        self.on_transcript = on_transcript
        self.on_partial_transcript = on_partial_transcript
        self._prefer_you_next: bool = True
        self.echo_deduplicator = CrossTrackEchoDeduplicator(window_seconds=10.0)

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
        logger.info("Reload requested: %s -> %s", self.cfg.model_size, new_size)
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

    def _transcribe_partial(self, audio_segment: AudioSegment) -> None:
        """Fast decoding for real-time live preview (word-by-word streaming)."""
        if len(audio_segment.pcm_data) == 0:
            return
        raw_pcm = audio_segment.pcm_data - float(np.mean(audio_segment.pcm_data))
        rms = float(np.sqrt(np.mean(raw_pcm ** 2)))
        if rms < 0.008:
            return

        pcm = _prepare_audio(audio_segment.pcm_data)
        if len(pcm) == 0:
            return

        with self._model_lock:
            segments, info = self._model.transcribe(
                pcm,
                beam_size=1,
                without_timestamps=True,
                condition_on_previous_text=False,
                no_speech_threshold=0.55,
                log_prob_threshold=-0.80,
                compression_ratio_threshold=2.2,
                initial_prompt=None,
                vad_filter=False,
            )
            words = []
            max_no_speech_prob: float = 0.0
            for seg in segments:
                if seg.no_speech_prob > max_no_speech_prob:
                    max_no_speech_prob = seg.no_speech_prob
                if seg.no_speech_prob > NO_SPEECH_PROB_THRESHOLD:
                    continue
                txt = seg.text.strip()
                seg_info = {
                    "no_speech_prob": seg.no_speech_prob,
                    "language_probability": getattr(info, "language_probability", 1.0),
                }
                if txt and not _is_hallucination(txt, info=seg_info, rms=rms):
                    words.append(txt)

        partial_text = " ".join(words).strip()
        summary_info = {
            "no_speech_prob": max_no_speech_prob,
            "language_probability": getattr(info, "language_probability", 1.0),
        }
        if partial_text and not _is_hallucination(partial_text, info=summary_info, rms=rms):
            partial_obj = PartialTranscriptSegment(
                track=audio_segment.track,
                speaker_label=audio_segment.speaker_label,
                text=partial_text,
                timestamp=audio_segment.timestamp,
            )
            if self.on_partial_transcript is not None:
                try:
                    self.on_partial_transcript(partial_obj)
                except Exception:
                    pass
            elif bridge is not None:
                try:
                    bridge.partial_transcript_ready.emit(partial_obj)
                except Exception:
                    pass

    def _transcribe(self, audio_segment: AudioSegment) -> TranscriptSegment | None:
        """Run inference on a single AudioSegment and return a TranscriptSegment.

        Returns None if the audio contained no valid speech.
        """
        t0 = time.perf_counter()

        # Pre-STT Peak Normalization & DC Offset Removal
        if len(audio_segment.pcm_data) == 0 or audio_segment.duration_sec < 0.45:
            logger.debug("Skipping empty or undersized segment (%.2f s).", audio_segment.duration_sec)
            return None
        raw_pcm = audio_segment.pcm_data - float(np.mean(audio_segment.pcm_data))
        rms = float(np.sqrt(np.mean(raw_pcm ** 2)))
        if rms < 0.008:
            logger.debug("RMS below noise floor (%.5f), skipping segment.", rms)
            return None

        pcm = _prepare_audio(audio_segment.pcm_data)
        if len(pcm) == 0:
            return None

        lang_mode = getattr(self.cfg, "language_mode", "en_ar_only")
        forced_lang = "en" if lang_mode == "en_only" else None

        beam_size = max(2, int(getattr(self.cfg, "beam_size", 2)))
        best_of = 1
        temperature = float(getattr(self.cfg, "temperature", 0.0))
        repetition_penalty = float(getattr(self.cfg, "repetition_penalty", 1.15))
        no_repeat_ngram_size = int(getattr(self.cfg, "no_repeat_ngram_size", 3))

        with self._model_lock:
            segments, info = self._model.transcribe(
                pcm,
                language=forced_lang,
                initial_prompt=None,
                beam_size=beam_size,
                best_of=best_of,
                temperature=temperature,
                repetition_penalty=repetition_penalty,
                no_repeat_ngram_size=no_repeat_ngram_size,
                vad_filter=False,  # Silero VAD already handled upstream
                condition_on_previous_text=False,
                no_speech_threshold=0.55,
                log_prob_threshold=-0.80,
                compression_ratio_threshold=2.2,
            )

            # Strict Language Whitelist: If en_ar_only and language is foreign, force re-decode to English
            if lang_mode == "en_ar_only" and info.language not in ("en", "ar"):
                logger.warning(
                    "Detected non-target language '%s' (prob=%.2f). Enforcing re-decode to English...",
                    info.language,
                    info.language_probability,
                )
                segments, info = self._model.transcribe(
                    pcm,
                    language="en",
                    initial_prompt=None,
                    beam_size=beam_size,
                    best_of=best_of,
                    temperature=temperature,
                    repetition_penalty=repetition_penalty,
                    no_repeat_ngram_size=no_repeat_ngram_size,
                    vad_filter=False,
                    condition_on_previous_text=False,
                    no_speech_threshold=0.55,
                    log_prob_threshold=-0.80,
                    compression_ratio_threshold=2.2,
                )

            # Materialise the generator while we hold the lock
            valid_texts: list[str] = []
            max_no_speech_prob: float = 0.0
            for seg in segments:
                if seg.no_speech_prob > max_no_speech_prob:
                    max_no_speech_prob = seg.no_speech_prob

                # Guardrail 1: high no-speech probability
                if seg.no_speech_prob > NO_SPEECH_PROB_THRESHOLD:
                    logger.debug(
                        "Skipping segment (no_speech_prob=%.2f): %r",
                        seg.no_speech_prob,
                        seg.text,
                    )
                    continue

                # Guardrail 2: hallucination filter
                seg_info = {
                    "no_speech_prob": seg.no_speech_prob,
                    "language_probability": getattr(info, "language_probability", 1.0),
                }
                if _is_hallucination(seg.text, info=seg_info, rms=rms):
                    logger.debug("Skipping hallucination segment: %r", seg.text)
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

        # Guardrail 3: filter joined text for prompt echoes, hallucinations, or single-word noise
        summary_info = {
            "no_speech_prob": max_no_speech_prob,
            "language_probability": getattr(info, "language_probability", 1.0),
        }
        if _is_hallucination(joined, info=summary_info, rms=rms):
            logger.debug(
                "Discarded joined hallucination: %s (rms=%.4f, prob=%.2f)",
                joined,
                rms,
                getattr(info, "language_probability", 1.0),
            )
            return None

        return TranscriptSegment(
            text=joined,
            detected_language=info.language,
            language_probability=info.language_probability,
            inference_latency_ms=latency_ms,
            timestamp=audio_segment.timestamp,
            source="speaker" if getattr(audio_segment, "track", "you") == "discord" else "user",
            track=getattr(audio_segment, "track", "you"),
            speaker_label=getattr(audio_segment, "speaker_label", "YOU"),
            source_app=getattr(audio_segment, "source_app", "Microphone"),
        )

    # ------------------------------------------------------------------
    # Thread main loop
    # ------------------------------------------------------------------

    def run(self) -> None:
        """Main loop: pull audio, transcribe, push results."""
        logger.info("TranscriberWorker started.")
        while not self.stop_event.is_set():
            audio_seg: Optional[AudioSegment] = None

            # Prioritize speaker queue first to register reference speech for deduplication
            if self.discord_audio_queue is not None:
                if not self.discord_audio_queue.empty():
                    try:
                        audio_seg = self.discord_audio_queue.get_nowait()
                    except queue.Empty:
                        audio_seg = None

                if audio_seg is None and not self.audio_queue.empty():
                    try:
                        audio_seg = self.audio_queue.get_nowait()
                    except queue.Empty:
                        audio_seg = None

                # If no final segments waiting, poll real-time partial audio snapshot
                if audio_seg is None and self.partial_audio_queue is not None:
                    try:
                        partial_seg = self.partial_audio_queue.get_nowait()
                        self._transcribe_partial(partial_seg)
                        continue
                    except queue.Empty:
                        pass

                if audio_seg is None:
                    try:
                        audio_seg = self.audio_queue.get(timeout=0.15)
                    except queue.Empty:
                        continue
            else:
                if audio_seg is None and not self.audio_queue.empty():
                    try:
                        audio_seg = self.audio_queue.get_nowait()
                    except queue.Empty:
                        audio_seg = None

                if audio_seg is None and self.partial_audio_queue is not None:
                    try:
                        partial_seg = self.partial_audio_queue.get_nowait()
                        self._transcribe_partial(partial_seg)
                        continue
                    except queue.Empty:
                        pass

                if audio_seg is None:
                    try:
                        audio_seg = self.audio_queue.get(timeout=0.2)
                    except queue.Empty:
                        continue

            try:
                result = self._transcribe(audio_seg)
                if result is not None:
                    if result.track == "discord":
                        self.echo_deduplicator.record_speaker_transcript(
                            result.timestamp, result.text
                        )
                    elif result.track == "you":
                        if self.echo_deduplicator.is_echo_duplicate(
                            result.timestamp, result.text
                        ):
                            logger.info(
                                "Dropped echo duplicate [YOU]: '%s' overlaps with recent speaker output",
                                result.text,
                            )
                            continue

                    self.transcript_queue.put(result)
                    if self.on_transcript is not None:
                        try:
                            self.on_transcript(result)
                        except Exception:
                            logger.exception("on_transcript callback failed")

                    # Clear live streaming ticker for this track
                    clear_partial = PartialTranscriptSegment(
                        track=result.track,
                        speaker_label=result.speaker_label,
                        text="",
                        timestamp=result.timestamp,
                    )
                    if self.on_partial_transcript is not None:
                        try:
                            self.on_partial_transcript(clear_partial)
                        except Exception:
                            pass
                    elif bridge is not None:
                        try:
                            bridge.partial_transcript_ready.emit(clear_partial)
                        except Exception:
                            pass

                    logger.info(
                        "[%s %s p=%.2f %.0fms] %s",
                        result.speaker_label,
                        result.detected_language,
                        result.language_probability,
                        result.inference_latency_ms,
                        result.text[:120],
                    )
            except Exception:
                logger.exception("Transcription error — skipping segment.")

        logger.info("TranscriberWorker stopped.")
