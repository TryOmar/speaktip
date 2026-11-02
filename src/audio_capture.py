"""
Audio Capture Worker — Real-Time Microphone → VAD → AudioSegment Pipeline
=========================================================================
Captures 16 kHz mono audio via sounddevice, runs Silero VAD per chunk,
and emits trimmed AudioSegment objects (with pre-roll) to a shared queue.

Thread-safe design:
    - sounddevice callback → internal Queue (thread boundary)
    - Worker loop reads internal Queue, runs VAD, manages state machine
    - Emitted AudioSegments go to the external audio_queue
"""

from __future__ import annotations

import collections
import logging
import queue
import threading
from typing import Callable, Optional

import numpy as np
import sounddevice as sd
import torch

from src.config_loader import AudioConfig
from src.contracts import AudioSegment

logger = logging.getLogger(__name__)


class AudioCaptureWorker(threading.Thread):
    """Threaded audio capture with Silero VAD gating.

    Args:
        audio_queue: External queue to push completed AudioSegment objects.
        stop_event: When set, the worker exits its run loop and cleans up.
        pause_event: When set, frames are discarded (muted mode).
        cfg: Audio configuration with VAD thresholds and timing params.
        on_level_sample: Optional callback invoked with (rms: float, vad_prob: float)
            for real-time GUI waveform visualization.
    """

    def __init__(
        self,
        audio_queue: queue.Queue,
        stop_event: threading.Event,
        pause_event: threading.Event,
        cfg: AudioConfig,
        on_level_sample: Optional[Callable[[float, float], None]] = None,
    ) -> None:
        super().__init__(daemon=True, name="AudioCaptureWorker")

        self.audio_queue = audio_queue
        self.stop_event = stop_event
        self.pause_event = pause_event
        self.cfg = cfg
        self.on_level_sample = on_level_sample

        # Derived constants
        self.chunk_samples: int = int(cfg.sample_rate * cfg.chunk_ms / 1000)
        self.pre_roll_frames: int = int(cfg.pre_roll_ms / cfg.chunk_ms)
        self.silence_frames_needed: int = int(cfg.silence_duration_ms / cfg.chunk_ms)
        self.soft_cut_sec: float = getattr(cfg, "soft_cut_sec", 7.0)
        self.soft_silence_frames: int = max(2, int(240 / cfg.chunk_ms))
        self.overlap_frames: int = max(1, int(150 / cfg.chunk_ms))
        self.max_frames: int = int(cfg.max_segment_sec * 1000 / cfg.chunk_ms)

        # Internal thread-safe channel from sounddevice callback → run loop
        self._internal_queue: queue.Queue[np.ndarray] = queue.Queue()

        # VAD model (loaded in run() to stay on the worker thread)
        self._vad_model: Optional[object] = None

    def update_config(self, new_cfg: AudioConfig) -> None:
        """Dynamically update audio capture parameters at runtime without restarting."""
        self.cfg = new_cfg
        self.silence_frames_needed = int(new_cfg.silence_duration_ms / new_cfg.chunk_ms)
        self.soft_silence_frames = max(2, int(240 / new_cfg.chunk_ms))
        self.max_frames = int(new_cfg.max_segment_sec * 1000 / new_cfg.chunk_ms)
        self.soft_cut_sec = getattr(new_cfg, "soft_cut_sec", 7.0)
        logger.info(
            "AudioCaptureWorker config updated: vad_threshold=%.2f, silence_ms=%d",
            new_cfg.vad_threshold,
            new_cfg.silence_duration_ms,
        )

    def _load_vad_model(self) -> None:
        """Load Silero VAD model via torch hub."""
        logger.info("Loading Silero VAD model …")
        model, _utils = torch.hub.load(
            "snakers4/silero-vad", "silero_vad", trust_repo=True
        )
        self._vad_model = model
        logger.info("Silero VAD model loaded successfully.")

    def _audio_callback(
        self,
        indata: np.ndarray,
        frames: int,
        time_info: object,
        status: sd.CallbackFlags,
    ) -> None:
        """sounddevice InputStream callback — runs on PortAudio thread.

        Simply copies the audio chunk into the internal queue. All heavy
        processing happens on the worker thread in ``run()``.
        """
        if status:
            logger.warning("sounddevice status: %s", status)
        # indata shape: (frames, 1) — squeeze to 1-D and copy
        self._internal_queue.put_nowait(indata[:, 0].copy())

    def _get_speech_probability(self, chunk: np.ndarray) -> float:
        """Run the Silero VAD model on a single chunk.

        Silero VAD expects 512-sample windows at 16 kHz.  If our chunk is a
        different size we process it in 512-sample windows and return the
        maximum probability across all windows.
        """
        window_size = 512
        if len(chunk) < window_size:
            # Pad short chunks with silence
            padded = np.zeros(window_size, dtype=np.float32)
            padded[: len(chunk)] = chunk
            tensor = torch.from_numpy(padded)
            return float(self._vad_model(tensor, self.cfg.sample_rate))

        max_prob = 0.0
        for start in range(0, len(chunk) - window_size + 1, window_size):
            window = chunk[start : start + window_size]
            tensor = torch.from_numpy(window)
            prob = float(self._vad_model(tensor, self.cfg.sample_rate))
            max_prob = max(max_prob, prob)
        return max_prob

    def _finalize_segment(
        self,
        pre_roll: collections.deque,
        speech_frames: list[np.ndarray],
    ) -> None:
        """Concatenate pre-roll + speech frames into an AudioSegment, push to queue."""
        all_frames = list(pre_roll) + speech_frames
        if not all_frames:
            return

        pcm = np.concatenate(all_frames).astype(np.float32)
        duration = len(pcm) / self.cfg.sample_rate
        segment = AudioSegment(pcm_data=pcm, duration_sec=duration)

        try:
            self.audio_queue.put_nowait(segment)
            logger.info(
                "Emitted AudioSegment: %.2f s (%d samples)", duration, len(pcm)
            )
        except queue.Full:
            logger.warning("audio_queue full — dropping segment (%.2f s)", duration)

    def run(self) -> None:
        """Main worker loop: read chunks, run VAD, emit segments."""
        self._load_vad_model()

        # State machine
        pre_roll_buffer: collections.deque[np.ndarray] = collections.deque(
            maxlen=self.pre_roll_frames
        )
        speech_frames: list[np.ndarray] = []
        is_speaking: bool = False
        silence_counter: int = 0

        stream = sd.InputStream(
            samplerate=self.cfg.sample_rate,
            channels=1,
            dtype="float32",
            blocksize=self.chunk_samples,
            callback=self._audio_callback,
        )

        with stream:
            logger.info(
                "Audio capture started (chunk=%d samples, sr=%d Hz)",
                self.chunk_samples,
                self.cfg.sample_rate,
            )
            while not self.stop_event.is_set():
                # Drain internal queue with a short timeout so we can
                # re-check stop_event periodically.
                try:
                    chunk = self._internal_queue.get(timeout=0.1)
                except queue.Empty:
                    continue

                # ── Pause gate ──────────────────────────────────────
                if self.pause_event.is_set():
                    # Discard data; reset state so we don't carry stale
                    # speech across a pause/unpause cycle.
                    if is_speaking:
                        speech_frames.clear()
                        is_speaking = False
                        silence_counter = 0
                        pre_roll_buffer.clear()
                    continue

                # ── VAD inference ───────────────────────────────────
                prob = self._get_speech_probability(chunk)

                if self.on_level_sample is not None:
                    try:
                        rms = float(np.sqrt(np.mean(chunk**2))) if len(chunk) > 0 else 0.0
                        self.on_level_sample(rms, prob)
                    except Exception:
                        pass

                if not is_speaking:
                    # Accumulate pre-roll regardless of VAD result
                    pre_roll_buffer.append(chunk)

                    if prob >= self.cfg.vad_threshold:
                        # Speech onset — start accumulating
                        is_speaking = True
                        silence_counter = 0
                        speech_frames = []
                        speech_frames.append(chunk)
                        logger.debug("Speech onset detected (prob=%.3f)", prob)
                else:
                    # Currently in speech
                    speech_frames.append(chunk)

                    current_duration_sec = len(speech_frames) * self.cfg.chunk_ms / 1000.0
                    in_soft_cut_zone = current_duration_sec >= self.soft_cut_sec
                    effective_vad_threshold = (
                        self.cfg.vad_threshold * 0.85 if in_soft_cut_zone else self.cfg.vad_threshold
                    )
                    required_silence = (
                        self.soft_silence_frames if in_soft_cut_zone else self.silence_frames_needed
                    )

                    if prob < effective_vad_threshold:
                        silence_counter += 1
                    else:
                        silence_counter = 0

                    # Check finalization conditions
                    total_frames = len(speech_frames)
                    if (
                        silence_counter >= required_silence
                        or total_frames >= self.max_frames
                    ):
                        is_max_length = total_frames >= self.max_frames
                        reason = (
                            "max length"
                            if is_max_length
                            else ("soft cut pause" if in_soft_cut_zone else "silence timeout")
                        )
                        logger.debug(
                            "Finalizing segment (%s, %d frames)", reason, total_frames
                        )
                        self._finalize_segment(pre_roll_buffer, speech_frames)

                        # If ending due to hard max-length cut, preserve tail overlap in pre-roll
                        tail_overlap = speech_frames[-self.overlap_frames:] if is_max_length else []

                        # Reset state
                        speech_frames = []
                        is_speaking = False
                        silence_counter = 0
                        pre_roll_buffer.clear()
                        if tail_overlap:
                            pre_roll_buffer.extend(tail_overlap)

        logger.info("AudioCaptureWorker stopped.")
