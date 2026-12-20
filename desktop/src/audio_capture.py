"""
Audio Capture Worker — Dual-Track Microphone + WASAPI Loopback Pipeline
=======================================================================
Captures 16 kHz mono audio via sounddevice (Near-End Mic) and PyAudioWPatch
(Far-End Speaker WASAPI Loopback), runs Acoustic Echo Cancellation (AEC) to
subtract external speaker bleed from the microphone, and processes both streams
through independent Silero VAD state tracking.

Emits:
- Track 1: AudioSegment(track="you", speaker_label="YOU") -> audio_queue
- Track 2: AudioSegment(track="discord", speaker_label="DISCORD") -> discord_audio_queue

Thread-safe design:
- sounddevice callback -> internal Queue (Microphone)
- PyAudioWPatch callback -> Far-End Ring Buffer + Discord Queue (WASAPI Loopback)
- Worker loop synchronizes delay via GCC-PHAT, runs AEC, evaluates VAD, and emits.
Strictly zero emojis.
"""

from __future__ import annotations

import collections
import copy
from datetime import datetime
import logging
from math import gcd
import queue
import threading
import time
from typing import Callable, Literal, Optional

import numpy as np
from scipy.signal import resample_poly
import sounddevice as sd
import torch

from src.aec_engine import (
    FRAME_SAMPLES,
    SAMPLE_RATE,
    AcousticBleedGate,
    FarEndReferenceRingBuffer,
    HybridAECProcessor,
    LoopbackResamplerFIFO,
)
from src.audio_source_detector import (
    DEFAULT_SPEAKER_SOURCE,
    WindowsAudioSourceDetector,
)
from src.config_loader import AudioConfig
from src.contracts import AudioLevelSample, AudioSegment, TrackId

logger = logging.getLogger(__name__)


class AudioCaptureWorker(threading.Thread):
    """Dual-Track Microphone + WASAPI Loopback Capture Worker with AEC."""

    def __init__(
        self,
        audio_queue: queue.Queue[AudioSegment],
        stop_event: threading.Event,
        pause_event: threading.Event,
        cfg: AudioConfig,
        on_level_sample: Optional[Callable[..., None]] = None,
        discord_audio_queue: Optional[queue.Queue[AudioSegment]] = None,
        partial_audio_queue: Optional[queue.Queue[AudioSegment]] = None,
    ) -> None:
        super().__init__(daemon=True, name="AudioCaptureWorker")

        self.audio_queue = audio_queue
        # Default discord queue to audio_queue if not provided
        self.discord_audio_queue = (
            discord_audio_queue if discord_audio_queue is not None else audio_queue
        )
        self.partial_audio_queue = (
            partial_audio_queue if partial_audio_queue is not None else queue.Queue(maxsize=4)
        )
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
        self.min_speech_frames: int = max(3, int(350 / cfg.chunk_ms))

        # Internal queue for near-end mic chunks
        self._internal_queue: queue.Queue[np.ndarray] = queue.Queue()
        self._discord_chunk_queue: queue.Queue[np.ndarray] = queue.Queue(maxsize=10000)

        # Speaker loopback specific VAD tuning (medium sentences matching the mic)
        if cfg.silence_duration_ms <= 300:
            self.spk_silence_frames_needed = self.silence_frames_needed
            self.spk_soft_cut_sec = self.soft_cut_sec
            self.spk_soft_silence_frames = self.soft_silence_frames
            self.spk_max_frames = self.max_frames
        else:
            spk_silence_ms = min(580, max(450, cfg.silence_duration_ms))
            self.spk_silence_frames_needed = int(spk_silence_ms / cfg.chunk_ms)
            self.spk_soft_cut_sec = min(5.5, self.soft_cut_sec)
            self.spk_soft_silence_frames = max(2, int(260 / cfg.chunk_ms))
            self.spk_max_frames = int(min(8.5, cfg.max_segment_sec) * 1000 / cfg.chunk_ms)

        # Far-end speaker reference buffer for AEC
        self._far_end_ring = FarEndReferenceRingBuffer(capacity_seconds=2.0)

        # AEC processor & Stage 2 Acoustic Bleed Gate
        aec_engine = getattr(cfg, "aec_engine", "webrtc_aec3")
        aec_agg = getattr(cfg, "aec_aggressiveness", "moderate")
        aec_dt_sens = getattr(cfg, "double_talk_sensitivity", 0.50)
        aec_nlp_agg = getattr(cfg, "nlp_aggressiveness", "moderate")
        self.aec = HybridAECProcessor(
            engine_preference=aec_engine,
            aggressiveness=aec_agg,
            double_talk_sensitivity=aec_dt_sens,
            nlp_aggressiveness=aec_nlp_agg,
        )
        self.bleed_gate = AcousticBleedGate()
        self.source_detector = WindowsAudioSourceDetector()
        self._loopback_resampler = LoopbackResamplerFIFO(48000, 2)

        # Flags from cfg
        self.enable_speaker_loopback = getattr(cfg, "enable_speaker_loopback", False)
        self.enable_aec = getattr(cfg, "enable_aec", False)
        self.coaching_mode = getattr(cfg, "coaching_mode", "coach_you_only")
        self.mic_device_index = getattr(cfg, "mic_device_index", None)
        self.loopback_device_index = getattr(cfg, "loopback_device_index", None)

        # VAD instances
        self._vad_model: Optional[object] = None
        self._spk_vad_model: Optional[object] = None

        # Loopback stream objects
        self._pa_instance = None
        self._loopback_stream = None

    def update_config(self, new_cfg: AudioConfig | dict) -> None:
        """Dynamically update parameters at runtime."""
        old_loopback = self.enable_speaker_loopback

        if isinstance(new_cfg, dict):
            audio_dict = new_cfg.get("audio", new_cfg)
            if "vad_threshold" in audio_dict:
                self.cfg.vad_threshold = float(audio_dict["vad_threshold"])
            if "silence_duration_ms" in audio_dict:
                self.cfg.silence_duration_ms = int(audio_dict["silence_duration_ms"])
                self.silence_frames_needed = int(self.cfg.silence_duration_ms / self.cfg.chunk_ms)
            if "enable_speaker_loopback" in audio_dict:
                self.enable_speaker_loopback = bool(audio_dict["enable_speaker_loopback"])
            if "enable_aec" in audio_dict:
                self.enable_aec = bool(audio_dict["enable_aec"])
            if "coaching_mode" in audio_dict:
                self.coaching_mode = audio_dict["coaching_mode"]
            elif "coaching_mode" in new_cfg.get("coach", {}):
                self.coaching_mode = new_cfg["coach"]["coaching_mode"]
            if "aec_aggressiveness" in audio_dict:
                self.aec.set_aggressiveness(audio_dict["aec_aggressiveness"])
            if "double_talk_sensitivity" in audio_dict:
                self.cfg.double_talk_sensitivity = float(audio_dict["double_talk_sensitivity"])
                self.aec.set_double_talk_sensitivity(self.cfg.double_talk_sensitivity)
            if "nlp_aggressiveness" in audio_dict:
                self.cfg.nlp_aggressiveness = str(audio_dict["nlp_aggressiveness"])
                self.aec.set_nlp_aggressiveness(self.cfg.nlp_aggressiveness)
        else:
            self.cfg = new_cfg
            self.chunk_samples = int(new_cfg.sample_rate * new_cfg.chunk_ms / 1000)
            self.silence_frames_needed = int(new_cfg.silence_duration_ms / new_cfg.chunk_ms)
            self.soft_silence_frames = max(2, int(240 / new_cfg.chunk_ms))
            self.max_frames = int(new_cfg.max_segment_sec * 1000 / new_cfg.chunk_ms)
            self.min_speech_frames = max(3, int(350 / new_cfg.chunk_ms))
            self.soft_cut_sec = getattr(new_cfg, "soft_cut_sec", 7.0)

            self.enable_speaker_loopback = getattr(new_cfg, "enable_speaker_loopback", self.enable_speaker_loopback)
            self.enable_aec = getattr(new_cfg, "enable_aec", self.enable_aec)
            self.coaching_mode = getattr(new_cfg, "coaching_mode", self.coaching_mode)
            aec_agg = getattr(new_cfg, "aec_aggressiveness", "moderate")
            self.aec.set_aggressiveness(aec_agg)
            aec_dt_sens = getattr(new_cfg, "double_talk_sensitivity", 0.50)
            aec_nlp_agg = getattr(new_cfg, "nlp_aggressiveness", "moderate")
            self.aec.set_double_talk_sensitivity(aec_dt_sens)
            self.aec.set_nlp_aggressiveness(aec_nlp_agg)

        # Update speaker-specific sentence thresholds
        if self.cfg.silence_duration_ms <= 300:
            self.spk_silence_frames_needed = self.silence_frames_needed
            self.spk_soft_cut_sec = self.soft_cut_sec
            self.spk_soft_silence_frames = self.soft_silence_frames
            self.spk_max_frames = self.max_frames
        else:
            spk_silence_ms = min(580, max(450, self.cfg.silence_duration_ms))
            self.spk_silence_frames_needed = int(spk_silence_ms / self.cfg.chunk_ms)
            self.spk_soft_cut_sec = min(5.5, self.soft_cut_sec)
            self.spk_soft_silence_frames = max(2, int(260 / self.cfg.chunk_ms))
            self.spk_max_frames = int(min(8.5, self.cfg.max_segment_sec) * 1000 / self.cfg.chunk_ms)

        # Hot-plug loopback stream if state changed
        if not old_loopback and self.enable_speaker_loopback:
            self._start_wasapi_loopback()
        elif old_loopback and not self.enable_speaker_loopback:
            self._close_wasapi_loopback()

        logger.info(
            "AudioCaptureWorker updated: aec=%s, loopback=%s, mode=%s",
            self.enable_aec,
            self.enable_speaker_loopback,
            self.coaching_mode,
        )

    def _emit_partial_snapshot(
        self,
        pre_roll: collections.deque[np.ndarray],
        speech_frames: list[np.ndarray],
        track: TrackId,
        speaker_label: str,
        source_app: str,
    ) -> None:
        """Emit real-time partial audio snapshot for live word-by-word streaming STT."""
        if self.partial_audio_queue is None:
            return
        all_frames = list(pre_roll) + speech_frames
        if not all_frames:
            return
        pcm = np.concatenate(all_frames).astype(np.float32)
        dur = len(pcm) / self.cfg.sample_rate
        if dur < 0.38:  # Minimum duration threshold for stable decode
            return

        partial_seg = AudioSegment(
            pcm_data=pcm,
            duration_sec=dur,
            timestamp=datetime.now(),
            source="cleaned_mic" if track == "you" else "speaker",
            track=track,
            speaker_label=speaker_label,
            source_app=source_app,
            aec_applied=self.enable_aec if track == "you" else False,
            is_partial=True,
        )
        try:
            # Drop older partial if full to prevent stale playback lag
            if self.partial_audio_queue.full():
                try:
                    self.partial_audio_queue.get_nowait()
                except queue.Empty:
                    pass
            self.partial_audio_queue.put_nowait(partial_seg)
        except Exception:
            pass

    def _load_vad_model(self) -> None:
        if self._vad_model is not None:
            return
        logger.info("Loading Silero VAD model …")
        model, _utils = torch.hub.load(
            "snakers4/silero-vad", "silero_vad", trust_repo=True
        )
        self._vad_model = model
        try:
            self._spk_vad_model = copy.deepcopy(model)
        except Exception:
            self._spk_vad_model = model
        logger.info("Silero VAD model loaded successfully.")

    def _audio_callback(
        self,
        indata: np.ndarray,
        frames: int,
        time_info: object,
        status: sd.CallbackFlags,
    ) -> None:
        if status:
            logger.warning("sounddevice status: %s", status)
        self._internal_queue.put_nowait(indata[:, 0].copy())

    def _start_wasapi_loopback(self) -> None:
        if not self.enable_speaker_loopback and not self.enable_aec:
            return
        try:
            import pyaudiowpatch as pyaudio

            self._pa_instance = pyaudio.PyAudio()
            if self.loopback_device_index is not None:
                loopback_info = self._pa_instance.get_device_info_by_index(
                    self.loopback_device_index
                )
            else:
                loopback_info = self._pa_instance.get_default_wasapi_loopback()

            native_sr = int(loopback_info["defaultSampleRate"])
            native_ch = int(loopback_info["maxInputChannels"])
            frames_10ms = int(native_sr * 0.010)
            self._loopback_resampler = LoopbackResamplerFIFO(native_sr, native_ch)

            def _loopback_cb(in_data, frame_count, time_info_obj, status_flags):
                if self.stop_event.is_set():
                    return (None, pyaudio.paComplete)
                if self.pause_event.is_set():
                    return (None, pyaudio.paContinue)

                frames_160 = self._loopback_resampler.push_raw_bytes(in_data)
                for frame_160 in frames_160:
                    self._far_end_ring.write(frame_160)
                    if self.enable_speaker_loopback:
                        try:
                            self._discord_chunk_queue.put_nowait(frame_160)
                        except queue.Full:
                            pass
                return (None, pyaudio.paContinue)

            self._loopback_stream = self._pa_instance.open(
                format=pyaudio.paFloat32,
                channels=native_ch,
                rate=native_sr,
                input=True,
                input_device_index=loopback_info["index"],
                frames_per_buffer=frames_10ms,
                stream_callback=_loopback_cb,
            )
            self._loopback_stream.start_stream()
            logger.info(
                "WASAPI Loopback started: %s (%d Hz)", loopback_info["name"], native_sr
            )
        except Exception as exc:
            logger.warning("WASAPI Loopback unavailable (%s); running in Mic-only mode.", exc)

    def _close_wasapi_loopback(self) -> None:
        try:
            if self._loopback_stream is not None:
                self._loopback_stream.stop_stream()
                self._loopback_stream.close()
            if self._pa_instance is not None:
                self._pa_instance.terminate()
        except Exception:
            pass

    def _get_speech_probability(self, chunk: np.ndarray, model: Optional[object] = None) -> float:
        """Run Silero VAD on a chunk."""
        vad_m = model if model is not None else self._vad_model
        if vad_m is None:
            return 0.0

        window_size = 512
        if len(chunk) < window_size:
            padded = np.zeros(window_size, dtype=np.float32)
            padded[: len(chunk)] = chunk
            tensor = torch.from_numpy(padded)
            return float(vad_m(tensor, self.cfg.sample_rate))

        max_prob = 0.0
        for start in range(0, len(chunk) - window_size + 1, window_size):
            window = chunk[start : start + window_size]
            tensor = torch.from_numpy(window)
            prob = float(vad_m(tensor, self.cfg.sample_rate))
            max_prob = max(max_prob, prob)
        return max_prob

    def _finalize_segment(
        self,
        pre_roll: collections.deque[np.ndarray],
        speech_frames: list[np.ndarray],
        track: TrackId = "you",
        speaker_label: str = "YOU",
        source_app: str = "Microphone",
        target_queue: Optional[queue.Queue[AudioSegment]] = None,
        aec_applied: bool = False,
    ) -> None:
        """Concatenate pre-roll + speech frames into an AudioSegment, push to queue."""
        all_frames = list(pre_roll) + speech_frames
        if not all_frames:
            return

        pcm = np.concatenate(all_frames).astype(np.float32)
        duration = len(pcm) / self.cfg.sample_rate

        # Guard against undersized residual fragments (< 450ms) or single severed syllables
        if duration < 0.45 or len(speech_frames) < getattr(self, "min_speech_frames", 4):
            logger.debug("Discarding undersized audio fragment: %.2f s (%d frames)", duration, len(speech_frames))
            return
        source_tag = "cleaned_mic" if (track == "you" and aec_applied) else ("mic" if track == "you" else "speaker")

        segment = AudioSegment(
            pcm_data=pcm,
            duration_sec=duration,
            source=source_tag,
            track=track,
            speaker_label=speaker_label,
            source_app=source_app,
            aec_applied=aec_applied,
        )

        q = target_queue if target_queue is not None else self.audio_queue
        try:
            q.put_nowait(segment)
            logger.info("Emitted AudioSegment [%s - %s]: %.2f s (%d samples)", speaker_label, source_app, duration, len(pcm))
        except queue.Full:
            logger.warning("Queue full — dropping segment (%.2f s)", duration)

    def run(self) -> None:
        """Main worker loop: read chunks, run VAD, emit segments."""
        self._load_vad_model()
        self._start_wasapi_loopback()

        # Near-end state machine
        pre_roll_buffer: collections.deque[np.ndarray] = collections.deque(
            maxlen=self.pre_roll_frames
        )
        speech_frames: list[np.ndarray] = []
        is_speaking: bool = False
        silence_counter: int = 0
        you_frames_since_partial: int = 0

        # Far-end Discord state machine
        spk_pre_roll: collections.deque[np.ndarray] = collections.deque(
            maxlen=self.pre_roll_frames
        )
        spk_speech_frames: list[np.ndarray] = []
        spk_pending_frames: list[np.ndarray] = []
        spk_is_speaking: bool = False
        spk_silence_counter: int = 0
        spk_frames_since_partial: int = 0
        last_spk_rms: float = 0.0
        last_spk_prob: float = 0.0

        stream = sd.InputStream(
            samplerate=self.cfg.sample_rate,
            channels=1,
            dtype="float32",
            blocksize=self.chunk_samples,
            device=self.mic_device_index,
            callback=self._audio_callback,
        )

        with stream:
            logger.info(
                "Audio capture started (chunk=%d samples, sr=%d Hz, aec=%s)",
                self.chunk_samples,
                self.cfg.sample_rate,
                self.enable_aec,
            )
            while not self.stop_event.is_set() or not self._internal_queue.empty():
                # ── Drain far-end Discord loopback queue ─────────────
                if self.enable_speaker_loopback:
                    while not self._discord_chunk_queue.empty():
                        try:
                            spk_pending_frames.append(self._discord_chunk_queue.get_nowait())
                        except queue.Empty:
                            break

                    while len(spk_pending_frames) >= 3:
                        spk_chunk = np.concatenate([spk_pending_frames.pop(0) for _ in range(3)]).astype(np.float32)
                        last_spk_rms = float(np.sqrt(np.mean(spk_chunk**2)))
                        last_spk_prob = self._get_speech_probability(spk_chunk, self._spk_vad_model)

                        if not spk_is_speaking:
                            spk_pre_roll.append(spk_chunk)
                            if last_spk_prob >= self.cfg.vad_threshold:
                                spk_is_speaking = True
                                spk_silence_counter = 0
                                spk_speech_frames = [spk_chunk]
                        else:
                            spk_speech_frames.append(spk_chunk)
                            spk_frames_since_partial += 1
                            if spk_frames_since_partial >= 13 and len(spk_speech_frames) >= 13:
                                spk_frames_since_partial = 0
                                detected_p = self.source_detector.get_active_source()
                                self._emit_partial_snapshot(
                                    spk_pre_roll,
                                    spk_speech_frames,
                                    track="discord",
                                    speaker_label=detected_p.badge_label,
                                    source_app=detected_p.subtitle_label,
                                )

                            spk_dur_sec = len(spk_speech_frames) * self.cfg.chunk_ms / 1000.0
                            spk_soft_cut = spk_dur_sec >= self.spk_soft_cut_sec
                            spk_thresh = (
                                self.cfg.vad_threshold * 0.85 if spk_soft_cut else self.cfg.vad_threshold
                            )
                            spk_req_silence = (
                                self.spk_soft_silence_frames if spk_soft_cut else self.spk_silence_frames_needed
                            )

                            if last_spk_prob < spk_thresh:
                                spk_silence_counter += 1
                            else:
                                spk_silence_counter = 0

                            spk_total_frames = len(spk_speech_frames)
                            if (
                                spk_silence_counter >= spk_req_silence
                                or spk_total_frames >= self.spk_max_frames
                            ):
                                is_max_spk = spk_total_frames >= self.spk_max_frames
                                actual_spk_speech = spk_total_frames - (spk_silence_counter if not is_max_spk else 0)
                                if actual_spk_speech >= self.min_speech_frames:
                                    detected_source = self.source_detector.get_active_source()
                                    self._finalize_segment(
                                        spk_pre_roll,
                                        spk_speech_frames,
                                        track="discord",
                                        speaker_label=detected_source.badge_label,
                                        source_app=detected_source.subtitle_label,
                                        target_queue=self.discord_audio_queue,
                                        aec_applied=False,
                                    )
                                else:
                                    logger.debug(
                                        "Discarded undersized speaker speech (%d frames < %d min)",
                                        actual_spk_speech,
                                        self.min_speech_frames,
                                    )
                                spk_frames_since_partial = 0
                                spk_overlap = (
                                    spk_speech_frames[-self.overlap_frames :]
                                    if is_max_spk
                                    else []
                                )
                                spk_speech_frames = []
                                spk_is_speaking = False
                                spk_silence_counter = 0
                                spk_pre_roll.clear()
                                if spk_overlap:
                                    spk_pre_roll.extend(spk_overlap)

                # ── Drain near-end Mic internal queue ────────────────
                mic_timeout = 0.001 if (self.enable_speaker_loopback and not self._discord_chunk_queue.empty()) else 0.01
                try:
                    chunk = self._internal_queue.get(timeout=mic_timeout)
                except queue.Empty:
                    if self.stop_event.is_set():
                        break
                    if self.on_level_sample is not None and (last_spk_rms > 0.001 or self.enable_speaker_loopback):
                        now_detected = self.source_detector.get_active_source()
                        sample = AudioLevelSample(
                            rms=0.0,
                            vad_probability=0.0,
                            discord_rms=last_spk_rms,
                            discord_vad_probability=last_spk_prob,
                            erle_db=0.0,
                            aec_active=self.enable_aec and last_spk_rms > 0.005,
                            raw_mic_rms=0.0,
                            bleed_gate_closed=False,
                            active_speaker_label=now_detected.badge_label,
                        )
                        try:
                            self.on_level_sample(sample)
                        except Exception:
                            pass
                    continue

                if self.pause_event.is_set():
                    if is_speaking:
                        speech_frames.clear()
                        is_speaking = False
                        silence_counter = 0
                        you_frames_since_partial = 0
                        pre_roll_buffer.clear()
                    continue

                # ── AEC filtering on near-end mic chunk (Full-Duplex Double-Talk) ──
                erle_db = 0.0
                raw_mic_rms = float(np.sqrt(np.mean(chunk**2))) if len(chunk) > 0 else 0.0
                far_recent_probe, _ = self._far_end_ring.read_aligned_frame(FRAME_SAMPLES, 0)
                far_has_signal = float(np.max(np.abs(far_recent_probe))) > 1e-4

                if (self.enable_aec or self.enable_speaker_loopback) and far_has_signal:
                    cleaned_subframes = []
                    for i in range(0, len(chunk), FRAME_SAMPLES):
                        sub = chunk[i : i + FRAME_SAMPLES]
                        if len(sub) == FRAME_SAMPLES:
                            far_recent, _ = self._far_end_ring.read_aligned_frame(
                                frame_size=FRAME_SAMPLES, delay_samples=0
                            )
                            if self.enable_aec:
                                cln, erle, _ = self.aec.process_10ms(
                                    near_end_16k=sub,
                                    far_end_recent_16k=far_recent,
                                    far_end_ring=self._far_end_ring,
                                )
                                erle_db = max(erle_db, erle)
                            else:
                                cln = sub
                            cleaned_subframes.append(cln)
                        else:
                            cleaned_subframes.append(sub)
                    cleaned_chunk = (
                        np.concatenate(cleaned_subframes).astype(np.float32)
                        if cleaned_subframes
                        else chunk
                    )
                else:
                    cleaned_chunk = chunk

                # ── Near-end VAD inference (ALWAYS on post-AEC cleaned audio) ──
                prob = self._get_speech_probability(cleaned_chunk, self._vad_model)

                if self.on_level_sample is not None:
                    try:
                        is_dt = bool(getattr(self.aec, "is_double_talk", False))
                        mic_rms = float(np.sqrt(np.mean(cleaned_chunk**2))) if len(cleaned_chunk) > 0 else 0.0
                        spk_ref_rms = float(np.sqrt(np.mean(far_recent_probe**2)))
                        effective_spk_rms = max(last_spk_rms, spk_ref_rms)
                        detected_source = self.source_detector.get_active_source()

                        sample = AudioLevelSample(
                            rms=mic_rms,
                            vad_probability=prob,
                            discord_rms=effective_spk_rms,
                            discord_vad_probability=last_spk_prob,
                            erle_db=erle_db,
                            aec_active=self.enable_aec and (effective_spk_rms > 0.005 or erle_db > 0.5),
                            raw_mic_rms=raw_mic_rms,
                            bleed_gate_closed=False,
                            active_speaker_label=detected_source.badge_label,
                            is_double_talk=is_dt,
                        )
                        try:
                            self.on_level_sample(sample)
                        except TypeError:
                            self.on_level_sample(mic_rms, prob)
                    except Exception:
                        pass

                if not is_speaking:
                    pre_roll_buffer.append(cleaned_chunk)
                    if prob >= self.cfg.vad_threshold:
                        is_speaking = True
                        silence_counter = 0
                        speech_frames = [cleaned_chunk]
                        logger.debug("Speech onset detected (prob=%.3f)", prob)
                else:
                    speech_frames.append(cleaned_chunk)
                    you_frames_since_partial += 1
                    if you_frames_since_partial >= 13 and len(speech_frames) >= 13:
                        you_frames_since_partial = 0
                        self._emit_partial_snapshot(
                            pre_roll_buffer,
                            speech_frames,
                            track="you",
                            speaker_label="YOU",
                            source_app="Microphone",
                        )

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

                    total_frames = len(speech_frames)
                    if (
                        silence_counter >= required_silence
                        or total_frames >= self.max_frames
                    ):
                        is_max_length = total_frames >= self.max_frames
                        actual_mic_speech = total_frames - (silence_counter if not is_max_length else 0)
                        if actual_mic_speech >= self.min_speech_frames:
                            reason = (
                                "max length"
                                if is_max_length
                                else ("soft cut pause" if in_soft_cut_zone else "silence timeout")
                            )
                            logger.debug(
                                "Finalizing segment (%s, %d frames)", reason, total_frames
                            )
                            self._finalize_segment(
                                pre_roll_buffer,
                                speech_frames,
                                track="you",
                                speaker_label="YOU",
                                source_app="Microphone",
                                target_queue=self.audio_queue,
                                aec_applied=self.enable_aec,
                            )
                        else:
                            logger.debug(
                                "Discarded undersized mic speech (%d frames < %d min)",
                                actual_mic_speech,
                                self.min_speech_frames,
                            )
                        you_frames_since_partial = 0

                        tail_overlap = (
                            speech_frames[-self.overlap_frames :] if is_max_length else []
                        )
                        speech_frames = []
                        is_speaking = False
                        silence_counter = 0
                        pre_roll_buffer.clear()
                        if tail_overlap:
                            pre_roll_buffer.extend(tail_overlap)

        # Flush any in-progress speaker speech segment upon shutdown
        if spk_is_speaking and len(spk_speech_frames) >= 6:
            actual_spk_speech = len(spk_speech_frames) - spk_silence_counter
            if actual_spk_speech >= self.min_speech_frames:
                detected_source = self.source_detector.get_active_source()
                self._finalize_segment(
                    spk_pre_roll,
                    spk_speech_frames,
                    track="discord",
                    speaker_label=detected_source.badge_label,
                    source_app=detected_source.subtitle_label,
                    target_queue=self.discord_audio_queue,
                    aec_applied=False,
                )

        self._close_wasapi_loopback()
        logger.info("AudioCaptureWorker stopped.")


DualTrackAudioCaptureWorker = AudioCaptureWorker
