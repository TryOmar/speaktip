"""
Acoustic Echo Cancellation (AEC) & Delay Synchronization Engine
================================================================
Production real-time AEC pipeline for external desktop/laptop speakers:
1. GCC-PHAT Delay Estimator: Tracks bulk acoustic + buffer latency (15ms - 120ms).
2. Far-End Reference Ring Buffer: Thread-safe circular buffer with WASAPI
   silence-starvation guard (returns zero-filled frames when Windows output is idle).
3. SubbandNLMSAEC: Partitioned Overlap-Save Frequency-Domain NLMS (PBFDAF) with
   spectral coherence-based Double-Talk Detection (DTD) and Non-Linear Residual
   Echo Suppression (NLP/RES).
4. HybridAECProcessor: Unified facade supporting Google WebRTC AEC3 via livekit-rtc
   or the built-in pure NumPy/SciPy SubbandNLMSAEC engine.
Strictly zero emojis.
"""

from __future__ import annotations

import logging
import threading
import time
from typing import Literal

import numpy as np
from scipy.signal import butter, sosfilt, sosfilt_zi

logger = logging.getLogger(__name__)

SAMPLE_RATE = 16000
FRAME_SAMPLES = 160  # 10ms at 16kHz


class GCCPhatDelayEstimator:
    """Estimates bulk acoustic and buffer delay between Far-End Loopback x(t)
    and Near-End Microphone y(t) using Generalized Cross-Correlation with
    Phase Transform (GCC-PHAT).
    """

    def __init__(
        self,
        window_samples: int = 8192,  # 512ms analysis window
        max_delay_samples: int = 3200,  # 200ms max causal delay
        initial_delay_samples: int = 640,  # 40ms initial guess
        confidence_threshold: float = 4.5,
    ) -> None:
        self.window_samples = window_samples
        self.max_delay_samples = max_delay_samples
        self.confidence_threshold = confidence_threshold

        self._x_buf = np.zeros(window_samples, dtype=np.float32)
        self._y_buf = np.zeros(window_samples, dtype=np.float32)
        self._estimated_delay: float = float(initial_delay_samples)
        self._frames_since_update: int = 0
        self._hanning = np.hanning(window_samples).astype(np.float32)

    @property
    def delay_samples(self) -> int:
        return int(round(self._estimated_delay))

    @property
    def delay_ms(self) -> float:
        return (self._estimated_delay / SAMPLE_RATE) * 1000.0

    def push_and_estimate(
        self, x_frame: np.ndarray, y_frame: np.ndarray, is_double_talk: bool = False
    ) -> int:
        n = len(x_frame)
        self._x_buf = np.roll(self._x_buf, -n)
        self._x_buf[-n:] = x_frame
        self._y_buf = np.roll(self._y_buf, -n)
        self._y_buf[-n:] = y_frame

        self._frames_since_update += 1
        # Update delay estimate every 10 frames (100ms) when far-end is active and NOT in double-talk
        if self._frames_since_update < 10:
            return self.delay_samples

        self._frames_since_update = 0
        if is_double_talk:
            return self.delay_samples

        x_rms = float(np.sqrt(np.mean(self._x_buf[-1600:] ** 2)))
        if x_rms < 0.008:  # Far-end is silent; hold current delay estimate
            return self.delay_samples

        xw = self._x_buf * self._hanning
        yw = self._y_buf * self._hanning

        X = np.fft.rfft(xw)
        Y = np.fft.rfft(yw)
        cross_spectrum = Y * np.conj(X)
        phat = cross_spectrum / (np.abs(cross_spectrum) + 1e-8)
        cc = np.fft.irfft(phat, n=self.window_samples)

        causal_cc = np.abs(cc[: self.max_delay_samples])
        peak_idx = int(np.argmax(causal_cc))
        peak_val = float(causal_cc[peak_idx])
        mean_val = float(np.mean(causal_cc)) + 1e-8

        confidence = peak_val / mean_val
        if confidence >= 7.0 and abs(self._estimated_delay - peak_idx) > 50:
            self._estimated_delay = 0.65 * self._estimated_delay + 0.35 * peak_idx
        elif confidence >= self.confidence_threshold:
            self._estimated_delay = 0.85 * self._estimated_delay + 0.15 * peak_idx

        return self.delay_samples


class FarEndReferenceRingBuffer:
    """Thread-safe circular buffer storing far-end speaker loopback samples at 16kHz.

    Handles Windows WASAPI loopback silence starvation gracefully by synthesizing
    zeros when the audio render endpoint is idle.
    """

    def __init__(self, capacity_seconds: float = 2.0) -> None:
        self.capacity = int(SAMPLE_RATE * capacity_seconds)
        self._buf = np.zeros(self.capacity, dtype=np.float32)
        self._lock = threading.Lock()
        self._last_write_monotonic: float = 0.0

    def write(self, pcm_16k: np.ndarray) -> None:
        n = len(pcm_16k)
        if n == 0:
            return
        with self._lock:
            if n >= self.capacity:
                self._buf[:] = pcm_16k[-self.capacity :]
            else:
                self._buf = np.roll(self._buf, -n)
                self._buf[-n:] = pcm_16k
            self._last_write_monotonic = time.monotonic()

    def read_aligned_frame(
        self, frame_size: int = FRAME_SAMPLES, delay_samples: int = 0
    ) -> tuple[np.ndarray, np.ndarray]:
        """Returns:
        - unshifted_recent_frame: Most recent 160 samples (for GCC-PHAT estimator)
        - delayed_frame: 160 samples shifted back by `delay_samples` (for AEC filter)
        """
        with self._lock:
            idle_sec = time.monotonic() - self._last_write_monotonic
            if self._last_write_monotonic == 0.0 or idle_sec > 0.045:
                zeros = np.zeros(frame_size, dtype=np.float32)
                return zeros, zeros

            recent = self._buf[-frame_size:].copy()
            end_idx = self.capacity - max(0, delay_samples)
            start_idx = max(0, end_idx - frame_size)
            delayed = self._buf[start_idx:end_idx].copy()
            if len(delayed) < frame_size:
                delayed = np.pad(delayed, (frame_size - len(delayed), 0))
            return recent, delayed


class SubbandNLMSAEC:
    """Production Overlap-Save Frequency-Domain Normalized Least Mean Squares (PBFDAF)
    Acoustic Echo Canceller with Coherence-Based Double-Talk Detection (DTD) and
    Non-Linear Residual Echo Suppression (NLP/RES).
    Operates on 160-sample (10ms) frames at 16kHz with zero external C++ dependencies.
    """

    def __init__(
        self,
        num_partitions: int = 16,  # 16 * 10ms = 160ms reverberation tail
        aggressiveness: Literal["mild", "moderate", "aggressive"] = "moderate",
        double_talk_sensitivity: float = 0.50,
        nlp_aggressiveness: Literal["mild", "moderate", "aggressive"] | str = "moderate",
    ) -> None:
        self.B = FRAME_SAMPLES  # 160 samples block size
        self.N = 2 * self.B     # 320-point FFT (50% overlap-save)
        self.F = self.N // 2 + 1  # 161 frequency bins
        self.M = num_partitions

        # Partitioned frequency-domain weights W[m, k]
        self.W = np.zeros((self.M, self.F), dtype=np.complex64)
        # Delay line of far-end FFT spectra X_hist[m, k]
        self.X_hist = np.zeros((self.M, self.F), dtype=np.complex64)

        self._x_overlap = np.zeros(self.N, dtype=np.float32)
        self._y_overlap = np.zeros(self.N, dtype=np.float32)

        # Power spectral density trackers
        self.P_x0 = np.full(self.F, 1e-4, dtype=np.float32)
        self.P_xx = np.full(self.F, 1e-4, dtype=np.float32)
        self.P_yy = np.full(self.F, 1e-4, dtype=np.float32)
        self.P_ee = np.full(self.F, 1e-4, dtype=np.float32)
        self.P_xy = np.zeros(self.F, dtype=np.complex64)
        self.P_ye = np.zeros(self.F, dtype=np.complex64)

        # Backward compatibility aliases
        self.P_x = self.P_xx
        self.P_e = self.P_ee

        self.mu = 0.45
        self.st_over_subtraction = 2.40
        self.st_gain_floor = 0.005  # -46 dB floor in single-talk
        self.dt_over_subtraction = 0.70
        self.dt_gain_floor = 0.32   # -10 dB soft floor in double-talk
        self.over_subtraction = self.st_over_subtraction
        self.gain_floor = self.st_gain_floor

        self.double_talk_sensitivity = float(double_talk_sensitivity)
        self.set_aggressiveness(aggressiveness)
        self.set_nlp_aggressiveness(nlp_aggressiveness)

        self._last_erle_db: float = 0.0
        self._is_double_talk: bool = False
        self._dt_hangover: int = 0

    def set_aggressiveness(
        self, level: Literal["mild", "moderate", "aggressive"] | str
    ) -> None:
        lvl = str(level).lower()
        if lvl == "mild":
            self.mu = 0.30
            self.st_over_subtraction = 1.60
            self.st_gain_floor = 0.015  # -36 dB
        elif lvl == "aggressive":
            self.mu = 0.45
            self.st_over_subtraction = 2.80
            self.st_gain_floor = 0.002  # -54 dB
        else:  # moderate
            self.mu = 0.38
            self.st_over_subtraction = 2.20
            self.st_gain_floor = 0.005  # -46 dB
        self.over_subtraction = self.st_over_subtraction
        self.gain_floor = self.st_gain_floor

    def set_nlp_aggressiveness(
        self, level: Literal["mild", "moderate", "aggressive"] | str
    ) -> None:
        lvl = str(level).lower()
        if lvl == "mild":
            self.dt_over_subtraction = 0.50
            self.dt_gain_floor = 0.40  # -8 dB
        elif lvl == "aggressive":
            self.dt_over_subtraction = 0.90
            self.dt_gain_floor = 0.25  # -12 dB
        else:  # moderate
            self.dt_over_subtraction = 0.70
            self.dt_gain_floor = 0.32  # -10 dB

    def set_double_talk_sensitivity(self, sensitivity: float) -> None:
        self.double_talk_sensitivity = float(np.clip(sensitivity, 0.05, 0.95))

    @property
    def is_double_talk(self) -> bool:
        return self._is_double_talk

    @property
    def erle_db(self) -> float:
        return self._last_erle_db

    def process_frame(self, near_end: np.ndarray, far_end: np.ndarray) -> np.ndarray:
        """Subtracts acoustic echo of `far_end` (160 samples) from `near_end` (160 samples).

        Full-Duplex Double-Talk handling:
        1. State A (Single-Talk): Full adaptation + aggressive NLP to eliminate room reverb.
        2. State B (Double-Talk): Step size frozen (mu = 0) to avoid distortion, NLP relaxed (-10dB)
           to pass user voice cleanly to Silero VAD and Whisper.
        Returns cleaned `near_end` (160 samples, float32).
        """
        # 1. Update 50% overlap buffers (320 samples)
        self._x_overlap[: self.B] = self._x_overlap[self.B :]
        self._x_overlap[self.B :] = far_end

        self._y_overlap[: self.B] = self._y_overlap[self.B :]
        self._y_overlap[self.B :] = near_end

        # 2. Shift far-end frequency history
        X_cur = np.fft.rfft(self._x_overlap).astype(np.complex64)
        Y_cur = np.fft.rfft(self._y_overlap).astype(np.complex64)

        self.X_hist = np.roll(self.X_hist, 1, axis=0)
        self.X_hist[0] = X_cur

        far_inst_rms = float(np.sqrt(np.mean(far_end**2)))
        near_inst_rms = float(np.sqrt(np.mean(near_end**2)))
        far_power = float(np.mean(np.abs(self.X_hist) ** 2))

        if far_power < 1e-7 and far_inst_rms < 1e-4:
            self._last_erle_db = 0.0
            self._is_double_talk = False
            self._dt_hangover = 0
            return near_end.copy()

        # 3. Compute linear echo estimate in frequency domain: Y_hat(k) = sum_m W_m(k) * X_m(k)
        Y_hat_freq = np.sum(self.W * self.X_hist, axis=0)
        y_hat_time = np.fft.irfft(Y_hat_freq, n=self.N)[self.B :]

        # Linear error signal e(t) = y(t) - y_hat(t)
        e_time = near_end - y_hat_time

        # 4. Overlap-save zero-padded frequency representation
        e_padded = np.zeros(self.N, dtype=np.float32)
        e_padded[self.B :] = e_time
        E_freq = np.fft.rfft(e_padded).astype(np.complex64)

        # 5. Update smoothed PSD estimates
        alpha = 0.85
        X_norm_sq = np.sum(np.abs(self.X_hist) ** 2, axis=0)
        self.P_x0 = alpha * self.P_x0 + (1.0 - alpha) * (np.abs(X_cur) ** 2)
        self.P_xx = alpha * self.P_xx + (1.0 - alpha) * X_norm_sq
        self.P_yy = alpha * self.P_yy + (1.0 - alpha) * (np.abs(Y_cur) ** 2)
        self.P_ee = alpha * self.P_ee + (1.0 - alpha) * (np.abs(E_freq) ** 2)
        self.P_xy = alpha * self.P_xy + (1.0 - alpha) * (np.conj(X_cur) * Y_cur)
        self.P_ye = alpha * self.P_ye + (1.0 - alpha) * (Y_cur * np.conj(E_freq))

        self.P_x = self.P_xx
        self.P_e = self.P_ee

        # 6. Spectral Coherence & Double-Talk Detection (DTD)
        gamma_xy_sq = (np.abs(self.P_xy) ** 2) / ((self.P_x0 + 1e-6) * (self.P_yy + 1e-6))
        gamma_ye_sq = (np.abs(self.P_ye) ** 2) / ((self.P_yy + 1e-6) * (self.P_ee + 1e-6))

        # Human speech formant band: 300 Hz - 3400 Hz (bins 6..68 at 16kHz)
        formant_slice = slice(6, 68)
        coherence_xy_mean = float(np.mean(gamma_xy_sq[formant_slice]))
        min_formant_coh = float(np.min(gamma_xy_sq[formant_slice]))
        low_coh_bins = int(np.sum(gamma_xy_sq[formant_slice] < 0.55))

        coherence_threshold = 0.65 + 0.10 * (self.double_talk_sensitivity - 0.50)
        min_coh_threshold = 0.45 + 0.10 * (self.double_talk_sensitivity - 0.50)

        is_dt_instant = False
        if far_inst_rms > 0.004 and near_inst_rms > 0.006:
            if (low_coh_bins >= 2) or (min_formant_coh < min_coh_threshold) or (coherence_xy_mean < coherence_threshold):
                is_dt_instant = True

        if is_dt_instant:
            self._dt_hangover = 8  # 80ms hangover to cover inter-word pauses
        elif self._dt_hangover > 0:
            self._dt_hangover -= 1

        self._is_double_talk = is_dt_instant or (self._dt_hangover > 0)

        # 7. Adaptive Filter Weight Update
        if self._is_double_talk:
            # FREEZE weights completely: step-size mu = 0 so user speech doesn't distort filter
            pass
        else:
            # State A: Single-Talk — update weights with circular constraint
            dtd_mask = np.clip(1.0 - gamma_ye_sq, 0.10, 1.0)
            step = (self.mu * dtd_mask) / (self.P_xx + 1e-3)
            grad_freq = step[None, :] * E_freq[None, :] * np.conj(self.X_hist)
            grad_time = np.fft.irfft(grad_freq, n=self.N, axis=1)
            grad_time[:, self.B :] = 0.0  # Overlap-save circular convolution constraint
            self.W += np.fft.rfft(grad_time, n=self.N, axis=1).astype(np.complex64)

        # 8. Non-Linear Residual Echo Suppressor (Wiener Post-Filter / RES)
        echo_psd = np.abs(Y_hat_freq) ** 2
        error_psd = np.abs(E_freq) ** 2 + 1e-8

        if self._is_double_talk:
            # RELAX suppression floor during double talk: soft -10dB mask preserves vocal formants
            wiener_gain = np.maximum(
                1.0 - self.dt_over_subtraction * (echo_psd / (error_psd + 1e-6)),
                self.dt_gain_floor,
            )
        else:
            # Aggressive suppression during single-talk: wipes out residual echo & room reverb
            wiener_gain = np.maximum(
                1.0 - self.st_over_subtraction * (echo_psd / (error_psd + echo_psd + 1e-6)),
                self.st_gain_floor,
            )

        E_clean_freq = E_freq * wiener_gain
        cleaned_out = np.fft.irfft(E_clean_freq, n=self.N)[self.B :].astype(np.float32)

        # 9. Compute ERLE (Echo Return Loss Enhancement) in dB
        mic_energy = float(np.sum(near_end ** 2)) + 1e-9
        clean_energy = float(np.sum(cleaned_out ** 2)) + 1e-9
        if not self._is_double_talk and far_inst_rms > 0.004:
            if mic_energy > clean_energy:
                inst_erle = 10.0 * np.log10(mic_energy / clean_energy)
                self._last_erle_db = 0.90 * self._last_erle_db + 0.10 * min(inst_erle, 45.0)

        return np.clip(cleaned_out, -1.0, 1.0)


class HybridAECProcessor:
    """Unified AEC facade supporting:
    1. Google WebRTC AEC3 via livekit.rtc.AudioProcessingModule (if installed)
    2. Built-in SubbandNLMSAEC (zero-dependency pure NumPy/SciPy full-duplex engine)
    Automatically aligns bulk delay via GCC-PHAT before passing 10ms frames.
    """

    def __init__(
        self,
        engine_preference: Literal["webrtc_aec3", "subband_nlms"] = "webrtc_aec3",
        aggressiveness: Literal["mild", "moderate", "aggressive"] = "moderate",
        double_talk_sensitivity: float = 0.50,
        nlp_aggressiveness: Literal["mild", "moderate", "aggressive"] | str = "moderate",
    ) -> None:
        self.delay_estimator = GCCPhatDelayEstimator()
        self.fallback_aec = SubbandNLMSAEC(
            aggressiveness=aggressiveness,
            double_talk_sensitivity=double_talk_sensitivity,
            nlp_aggressiveness=nlp_aggressiveness,
        )
        self.active_engine_name = "subband_nlms"
        self._webrtc_apm = None
        self._rtc_module = None

        if engine_preference == "webrtc_aec3":
            try:
                from livekit import rtc

                self._rtc_module = rtc
                self._webrtc_apm = rtc.AudioProcessingModule(
                    echo_cancellation=True,
                    noise_suppression=True,
                    high_pass_filter=True,
                    auto_gain_control=False,
                )
                self.active_engine_name = "webrtc_aec3"
                logger.info("Initialized Google WebRTC AEC3 via livekit.rtc.AudioProcessingModule")
            except ImportError:
                logger.info(
                    "livekit-rtc not installed; using built-in SubbandNLMSAEC engine."
                )

    @property
    def is_double_talk(self) -> bool:
        return self.fallback_aec.is_double_talk

    def set_aggressiveness(
        self, level: Literal["mild", "moderate", "aggressive"] | str
    ) -> None:
        self.fallback_aec.set_aggressiveness(level)

    def set_double_talk_sensitivity(self, val: float) -> None:
        self.fallback_aec.set_double_talk_sensitivity(val)

    def set_nlp_aggressiveness(
        self, val: Literal["mild", "moderate", "aggressive"] | str
    ) -> None:
        self.fallback_aec.set_nlp_aggressiveness(val)

    def process_10ms(
        self,
        near_end_16k: np.ndarray,
        far_end_recent_16k: np.ndarray,
        far_end_ring: FarEndReferenceRingBuffer,
    ) -> tuple[np.ndarray, float, float]:
        """Returns (cleaned_mic_160_samples, erle_db, delay_ms)."""
        delay_samples = self.delay_estimator.push_and_estimate(
            far_end_recent_16k, near_end_16k, is_double_talk=self.fallback_aec.is_double_talk
        )
        _, far_aligned = far_end_ring.read_aligned_frame(
            frame_size=FRAME_SAMPLES, delay_samples=delay_samples
        )

        if self._webrtc_apm is not None and self._rtc_module is not None:
            try:
                far_i16 = (np.clip(far_aligned, -1.0, 1.0) * 32767.0).astype(np.int16)
                near_i16 = (np.clip(near_end_16k, -1.0, 1.0) * 32767.0).astype(np.int16)

                far_frame = self._rtc_module.AudioFrame(
                    data=far_i16.tobytes(),
                    sample_rate=SAMPLE_RATE,
                    num_channels=1,
                    samples_per_channel=FRAME_SAMPLES,
                )
                near_frame = self._rtc_module.AudioFrame(
                    data=near_i16.tobytes(),
                    sample_rate=SAMPLE_RATE,
                    num_channels=1,
                    samples_per_channel=FRAME_SAMPLES,
                )
                self._webrtc_apm.set_stream_delay_ms(0)  # Bulk delay already removed
                self._webrtc_apm.process_reverse_stream(far_frame)
                self._webrtc_apm.process_stream(near_frame)

                cleaned = (
                    np.frombuffer(near_frame.data, dtype=np.int16).astype(np.float32)
                    / 32768.0
                )
                mic_e = float(np.sum(near_end_16k ** 2)) + 1e-9
                cln_e = float(np.sum(cleaned ** 2)) + 1e-9
                erle = max(0.0, min(45.0, 10.0 * np.log10(mic_e / cln_e))) if mic_e > cln_e else 0.0
                return cleaned, erle, self.delay_estimator.delay_ms
            except Exception as exc:
                logger.warning("WebRTC APM error (%s), falling back to SubbandNLMSAEC", exc)
                self._webrtc_apm = None

        cleaned = self.fallback_aec.process_frame(near_end_16k, far_aligned)
        return cleaned, self.fallback_aec.erle_db, self.delay_estimator.delay_ms


class LoopbackResamplerFIFO:
    """Stateful, phase-continuous downsampler and 160-sample FIFO framer for
    Windows WASAPI Loopback streams.
    Fixes the bug where variable-sized WASAPI packets were truncated at 160 samples
    or distorted by stateless per-chunk resampling.
    """

    def __init__(self, native_sr: int, native_channels: int) -> None:
        self.native_sr = native_sr
        self.native_channels = max(1, native_channels)
        self._fifo_16k = np.zeros(0, dtype=np.float32)

        # Stateful 8th-order Butterworth anti-aliasing filter at 7.2 kHz cutoff
        if native_sr != SAMPLE_RATE:
            self._sos = butter(
                8, 7200.0 / (0.5 * native_sr), btype="low", output="sos"
            )
            self._zi = sosfilt_zi(self._sos).astype(np.float32) * 0.0
        else:
            self._sos = None
            self._zi = None

        self._phase_accum: float = 0.0
        self._step: float = float(native_sr) / float(SAMPLE_RATE)

    def push_raw_bytes(self, in_data: bytes) -> list[np.ndarray]:
        """Converts raw float32 WASAPI loopback bytes into a list of exact,
        phase-continuous 160-sample (10ms) mono 16kHz frames without dropping a single sample.
        """
        raw = np.frombuffer(in_data, dtype=np.float32)
        if len(raw) == 0:
            return []

        if self.native_channels > 1:
            valid_len = (len(raw) // self.native_channels) * self.native_channels
            mono = raw[:valid_len].reshape(-1, self.native_channels).mean(axis=1)
        else:
            mono = raw

        if self.native_sr == SAMPLE_RATE:
            resampled = mono.astype(np.float32)
        elif self.native_sr == 48000:
            # Exact 3:1 stateful anti-aliased decimation (standard Windows 11 48kHz mixer)
            filtered, self._zi = sosfilt(self._sos, mono, zi=self._zi)
            resampled = filtered[::3].astype(np.float32)
        else:
            # General stateful anti-aliased linear interpolation for 44.1kHz / 96kHz
            filtered, self._zi = sosfilt(self._sos, mono, zi=self._zi)
            out_indices = np.arange(self._phase_accum, len(filtered), self._step)
            if len(out_indices) == 0:
                self._phase_accum -= len(filtered)
                return []
            resampled = np.interp(
                out_indices, np.arange(len(filtered)), filtered
            ).astype(np.float32)
            self._phase_accum = float(out_indices[-1] + self._step - len(filtered))

        self._fifo_16k = np.concatenate((self._fifo_16k, resampled))
        frames: list[np.ndarray] = []
        while len(self._fifo_16k) >= FRAME_SAMPLES:
            frames.append(self._fifo_16k[:FRAME_SAMPLES].copy())
            self._fifo_16k = self._fifo_16k[FRAME_SAMPLES:]
        return frames


class AcousticBleedGate:
    """Stage 2 Pre-VAD Cross-Channel Acoustic Bleed Suppressor & Double-Talk Discriminator.
    Determines whether energy in the Microphone channel during speaker playback is:
      (A) Pure speaker acoustic bleed / room reverb -> Attenuates to digital silence
      (B) Genuine Double-Talk (User speaking over the speaker) -> Passes cleaned voice
    Retained for backwards compatibility with legacy tests.
    """

    def __init__(self) -> None:
        self._coupling_gain: float = 0.35
        self._spk_reverb_rms: float = 0.0
        self._holdover_frames: int = 0
        self._window = np.hanning(FRAME_SAMPLES).astype(np.float32)

    def apply_gate(
        self,
        raw_mic_160: np.ndarray,
        cleaned_mic_160: np.ndarray,
        aligned_spk_160: np.ndarray,
        recent_spk_160: np.ndarray,
    ) -> tuple[np.ndarray, bool]:
        """Returns (gated_mic_160, is_bleed_suppressed)."""
        spk_inst_rms = max(
            float(np.sqrt(np.mean(aligned_spk_160 ** 2))),
            float(np.sqrt(np.mean(recent_spk_160 ** 2))),
        )
        if spk_inst_rms > self._spk_reverb_rms:
            self._spk_reverb_rms = 0.40 * self._spk_reverb_rms + 0.60 * spk_inst_rms
        else:
            self._spk_reverb_rms = 0.94 * self._spk_reverb_rms

        if spk_inst_rms > 0.004:
            self._holdover_frames = 35
        elif self._holdover_frames > 0:
            self._holdover_frames -= 1

        if self._holdover_frames == 0 and self._spk_reverb_rms < 0.002:
            return cleaned_mic_160, False

        raw_mic_rms = float(np.sqrt(np.mean(raw_mic_160 ** 2)))
        clean_mic_rms = float(np.sqrt(np.mean(cleaned_mic_160 ** 2)))

        M_spec = np.abs(np.fft.rfft(raw_mic_160 * self._window))[2:36]
        S_spec = np.abs(np.fft.rfft(aligned_spk_160 * self._window))[2:36]
        spec_norm = (np.linalg.norm(M_spec) * np.linalg.norm(S_spec)) + 1e-8
        spectral_similarity = float(np.dot(M_spec, S_spec) / spec_norm)

        if spk_inst_rms > 0.01 and spectral_similarity > 0.50:
            inst_ratio = min(2.5, raw_mic_rms / (spk_inst_rms + 1e-6))
            self._coupling_gain = 0.96 * self._coupling_gain + 0.04 * inst_ratio

        expected_echo_rms = self._coupling_gain * self._spk_reverb_rms

        is_user_double_talk = (
            raw_mic_rms > max(0.025, 2.2 * expected_echo_rms)
            and clean_mic_rms > max(0.018, 1.4 * expected_echo_rms)
            and spectral_similarity < 0.68
        )

        if is_user_double_talk:
            return cleaned_mic_160, False

        return np.zeros_like(cleaned_mic_160), True
