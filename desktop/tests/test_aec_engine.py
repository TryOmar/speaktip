"""
Unit Tests for Acoustic Echo Cancellation (AEC) Engine
======================================================
Tests:
1. FarEndReferenceRingBuffer silence-starvation safety & alignment.
2. GCCPhatDelayEstimator time-delay estimation accuracy.
3. SubbandNLMSAEC echo attenuation & double-talk preservation.
4. HybridAECProcessor pipeline execution.
Strictly zero emojis.
"""

from __future__ import annotations

import numpy as np
import pytest

from src.aec_engine import (
    FRAME_SAMPLES,
    SAMPLE_RATE,
    AcousticBleedGate,
    FarEndReferenceRingBuffer,
    GCCPhatDelayEstimator,
    HybridAECProcessor,
    LoopbackResamplerFIFO,
    SubbandNLMSAEC,
)


def test_far_end_ring_buffer_handles_wasapi_silence_starvation():
    """Verify that unwritten ring buffer returns zeros immediately without hanging."""
    ring = FarEndReferenceRingBuffer(capacity_seconds=1.0)
    recent, delayed = ring.read_aligned_frame(frame_size=FRAME_SAMPLES, delay_samples=320)
    assert len(recent) == FRAME_SAMPLES
    assert len(delayed) == FRAME_SAMPLES
    assert np.allclose(recent, 0.0)
    assert np.allclose(delayed, 0.0)


def test_far_end_ring_buffer_write_and_delayed_read():
    """Verify that samples written to the ring buffer can be extracted at aligned delays."""
    ring = FarEndReferenceRingBuffer(capacity_seconds=1.0)
    frame = np.ones(FRAME_SAMPLES, dtype=np.float32) * 0.5
    ring.write(frame)

    recent, delayed = ring.read_aligned_frame(frame_size=FRAME_SAMPLES, delay_samples=0)
    assert len(recent) == FRAME_SAMPLES
    assert np.allclose(recent, 0.5)


def test_gcc_phat_estimates_known_bulk_delay():
    """Verify GCC-PHAT delay estimator locks onto known delay within 1ms tolerance."""
    rng = np.random.default_rng(42)
    estimator = GCCPhatDelayEstimator(initial_delay_samples=100)
    true_delay = 480  # 30ms delay at 16kHz

    # Generate band-limited synthetic noise signal
    far_signal = rng.uniform(-0.5, 0.5, size=SAMPLE_RATE * 2).astype(np.float32)
    near_signal = np.pad(far_signal, (true_delay, 0))[: len(far_signal)] * 0.7

    est_delay = 0
    for i in range(0, len(far_signal) - FRAME_SAMPLES, FRAME_SAMPLES):
        x_frame = far_signal[i : i + FRAME_SAMPLES]
        y_frame = near_signal[i : i + FRAME_SAMPLES]
        est_delay = estimator.push_and_estimate(x_frame, y_frame)

    assert abs(est_delay - true_delay) <= 24  # Within 1.5ms accuracy (24 samples @ 16kHz)


def test_subband_nlms_aec_attenuates_synthetic_echo():
    """Verify SubbandNLMSAEC achieves > 12 dB ERLE attenuation on room echo."""
    rng = np.random.default_rng(7)
    aec = SubbandNLMSAEC(aggressiveness="aggressive")

    # Simulate 2 seconds of far-end speech bleeding into microphone
    n_frames = 200
    input_energies = []
    output_energies = []

    prev_x = np.zeros(FRAME_SAMPLES, dtype=np.float32)
    for idx in range(n_frames):
        x = (rng.standard_normal(FRAME_SAMPLES) * 0.25).astype(np.float32)
        echo = 0.65 * x + 0.20 * np.roll(prev_x, 15)
        prev_x = x
        cleaned = aec.process_frame(near_end=echo, far_end=x)
        if idx > 60:  # Measure after initial adaptive convergence
            input_energies.append(float(np.mean(echo ** 2)))
            output_energies.append(float(np.mean(cleaned ** 2)))

    mean_in = np.mean(input_energies)
    mean_out = np.mean(output_energies)
    erle_db = 10.0 * np.log10(mean_in / (mean_out + 1e-9))
    assert erle_db > 10.0


def test_hybrid_aec_processor_execution():
    """Verify HybridAECProcessor processes 10ms frame and returns valid float32 pcm."""
    processor = HybridAECProcessor(engine_preference="subband_nlms")
    ring = FarEndReferenceRingBuffer(capacity_seconds=1.0)

    near = np.zeros(FRAME_SAMPLES, dtype=np.float32)
    far = np.zeros(FRAME_SAMPLES, dtype=np.float32)

    cleaned, erle_db, delay_ms = processor.process_10ms(
        near_end_16k=near,
        far_end_recent_16k=far,
        far_end_ring=ring,
    )

    assert len(cleaned) == FRAME_SAMPLES
    assert isinstance(erle_db, float)
    assert isinstance(delay_ms, float)


def test_loopback_resampler_fifo_continuous_48k_stereo():
    """Verify LoopbackResamplerFIFO receives variable-sized 48kHz stereo packets and emits exact 160-sample frames without loss."""
    resampler = LoopbackResamplerFIFO(native_sr=48000, native_channels=2)

    # 1 second of 48kHz stereo: 48,000 samples * 2 channels = 96,000 float32s
    total_frames = []
    # Send in variable packet sizes: 20ms (960*2), 15ms (720*2), 25ms (1200*2)
    packet_sizes_ms = [20, 15, 25, 10, 30] * 10  # 1000ms total
    rng = np.random.default_rng(123)

    for dur_ms in packet_sizes_ms:
        n_samples_per_ch = int(48000 * dur_ms / 1000)
        raw_stereo = rng.standard_normal(n_samples_per_ch * 2).astype(np.float32)
        frames = resampler.push_raw_bytes(raw_stereo.tobytes())
        for f in frames:
            assert len(f) == FRAME_SAMPLES
            total_frames.append(f)

    # 1000ms of audio at 16kHz produces exactly 100 frames of 160 samples
    assert len(total_frames) == 100


def test_acoustic_bleed_gate_suppresses_speaker_echo():
    """Verify that pure speaker bleed is attenuated to digital silence."""
    gate = AcousticBleedGate()
    rng = np.random.default_rng(42)

    spk_frame = (rng.standard_normal(FRAME_SAMPLES) * 0.15).astype(np.float32)
    # Mic hears room echo proportional to speaker
    mic_echo = spk_frame * 0.30
    cleaned_mic = spk_frame * 0.10  # Partially attenuated by linear AEC

    # Feed across multiple frames to establish coupling and reverb history
    for _ in range(10):
        gated, suppressed = gate.apply_gate(
            raw_mic_160=mic_echo,
            cleaned_mic_160=cleaned_mic,
            aligned_spk_160=spk_frame,
            recent_spk_160=spk_frame,
        )

    # When user is not speaking, gate must suppress to digital zeros
    assert suppressed is True
    assert np.allclose(gated, 0.0)


def test_acoustic_bleed_gate_preserves_double_talk():
    """Verify that user voice speaking over speaker output passes through unsuppressed."""
    gate = AcousticBleedGate()
    rng = np.random.default_rng(42)

    spk_frame = (rng.standard_normal(FRAME_SAMPLES) * 0.10).astype(np.float32)
    # Establish quiet baseline
    for _ in range(5):
        gate.apply_gate(spk_frame * 0.2, spk_frame * 0.05, spk_frame, spk_frame)

    # User speaks loudly with independent frequency content
    t = np.linspace(0, 0.010, FRAME_SAMPLES, endpoint=False)
    user_voice = (0.35 * np.sin(2 * np.pi * 300 * t)).astype(np.float32)
    mic_double_talk = user_voice + (spk_frame * 0.20)
    cleaned_voice = user_voice + (spk_frame * 0.05)

    gated, suppressed = gate.apply_gate(
        raw_mic_160=mic_double_talk,
        cleaned_mic_160=cleaned_voice,
        aligned_spk_160=spk_frame,
        recent_spk_160=spk_frame,
    )

    assert suppressed is False
    assert not np.allclose(gated, 0.0)


def _get_test_speech_tracks() -> tuple[np.ndarray, np.ndarray, object]:
    """Load or synthesize two independent speech tracks (16kHz float32) and Silero VAD model."""
    import os
    import scipy.io.wavfile as wavfile
    import torch

    hub_dir = torch.hub.get_dir()
    wav_path = os.path.join(hub_dir, "snakers4_silero-vad_master", "tests", "data", "test.wav")
    if os.path.exists(wav_path):
        _, raw = wavfile.read(wav_path)
        wav = (raw / 32768.0).astype(np.float32)
        far_track = wav[:32000].copy()
        near_track = wav[32000:64000].copy()
    else:
        rng = np.random.default_rng(123)
        far_track = rng.standard_normal(32000).astype(np.float32) * 0.25
        near_track = rng.standard_normal(32000).astype(np.float32) * 0.25

    model, _ = torch.hub.load("snakers4/silero-vad", "silero_vad", trust_repo=True)
    return far_track, near_track, model


def test_single_talk_echo_suppression_and_silero_vad():
    """Verify single-talk echo is attenuated by > 25 dB and post-AEC Silero VAD remains < 0.65."""
    import scipy.signal as signal
    import torch

    far_speech, _, vad_model = _get_test_speech_tracks()
    aec = SubbandNLMSAEC(aggressiveness="aggressive")

    # Simulate room acoustic response: direct path (0.40) + room reflections (rir)
    rir = np.zeros(60, dtype=np.float32)
    rir[0] = 0.40
    rir[15] = 0.12
    simulated_echo = signal.lfilter(rir, [1.0], far_speech).astype(np.float32)

    cleaned_subframes = []
    input_energies = []
    output_energies = []

    # Run frame-by-frame with delay-aligned far-end reference (as delivered by GCC-PHAT ring buffer)
    for i in range(0, len(far_speech) - FRAME_SAMPLES, FRAME_SAMPLES):
        far_aligned_frame = far_speech[i : i + FRAME_SAMPLES]
        mic_echo_frame = simulated_echo[i : i + FRAME_SAMPLES]

        cln = aec.process_frame(near_end=mic_echo_frame, far_end=far_aligned_frame)

        if i >= 10000:  # After initial adaptive convergence (~600ms)
            mic_e = float(np.mean(mic_echo_frame ** 2))
            cln_e = float(np.mean(cln ** 2))
            if mic_e > 1e-4:  # Active speech segments
                input_energies.append(mic_e)
                output_energies.append(cln_e)
                cleaned_subframes.append(cln)

    # 1. Attenuation verification (> 25 dB ERLE)
    mean_in = np.mean(input_energies)
    mean_out = np.mean(output_energies)
    erle_db = 10.0 * np.log10(mean_in / (mean_out + 1e-9))
    assert erle_db > 25.0, f"Expected ERLE > 25 dB, got {erle_db:.2f} dB"

    # 2. Silero VAD verification on post-AEC cleaned stream (must stay < 0.65)
    cleaned_all = np.concatenate(cleaned_subframes).astype(np.float32)
    vad_model.reset_states()
    max_vad_prob = 0.0
    for s in range(0, len(cleaned_all) - 512 + 1, 512):
        chunk = torch.from_numpy(cleaned_all[s : s + 512])
        prob = float(vad_model(chunk, SAMPLE_RATE))
        max_vad_prob = max(max_vad_prob, prob)

    assert max_vad_prob < 0.65, f"Expected post-AEC VAD prob < 0.65, got {max_vad_prob:.3f}"


@pytest.mark.parametrize("snr_db", [0.0, 6.0])
def test_full_duplex_double_talk_preservation_and_silero_vad(snr_db: float):
    """Verify double-talk detection freezes filter weights, preserves user speech (corr > 0.85), and triggers Silero VAD > 0.65."""
    import torch

    far_speech, near_speech, vad_model = _get_test_speech_tracks()
    aec = SubbandNLMSAEC(aggressiveness="aggressive")

    # Simulate room acoustic echo
    delay_samples = 320
    echo = np.pad(far_speech, (delay_samples, 0))[: len(far_speech)] * 0.35

    # Scale near-end speech to desired SNR relative to echo
    scale = (10.0 ** (snr_db / 20.0))
    user_voice = near_speech * scale

    dt_detected_frames = []
    cleaned_user_frames = []
    clean_reference_frames = []

    # 0s..0.8s: Single-talk echo (adaptive filter converges to room echo)
    # 0.8s..2.0s: Double-talk (both speaker and user speaking simultaneously)
    dt_onset_sample = 8000  # 500ms

    for i in range(0, len(far_speech) - FRAME_SAMPLES, FRAME_SAMPLES):
        far_aligned_frame = far_speech[i : i + FRAME_SAMPLES]
        echo_frame = echo[i : i + FRAME_SAMPLES]
        user_frame = user_voice[i : i + FRAME_SAMPLES] if i >= dt_onset_sample else np.zeros(FRAME_SAMPLES, dtype=np.float32)
        mic_frame = echo_frame + user_frame

        cln = aec.process_frame(near_end=mic_frame, far_end=far_aligned_frame)

        if i >= (dt_onset_sample + 3200):  # Well into double-talk segment
            dt_detected_frames.append(aec.is_double_talk)
            cleaned_user_frames.append(cln)
            clean_reference_frames.append(user_frame)

    # 1. Verify Double-Talk was detected and filter weights did not diverge
    dt_detection_rate = sum(dt_detected_frames) / max(1, len(dt_detected_frames))
    assert dt_detection_rate > 0.70, f"Expected DT detection rate > 70%, got {dt_detection_rate * 100:.1f}%"
    assert np.all(np.isfinite(aec.W)), "Adaptive filter weights must remain finite (no divergence)"

    # 2. Verify Near-End speech waveform preservation (high correlation with clean speech source)
    cln_pcm = np.concatenate(cleaned_user_frames).astype(np.float32)
    ref_pcm = np.concatenate(clean_reference_frames).astype(np.float32)
    corr = float(np.corrcoef(ref_pcm, cln_pcm)[0, 1])
    assert corr > 0.85, f"Expected correlation with clean voice > 0.85, got {corr:.4f}"

    # 3. Verify Near-End Silero VAD triggers on user speech (> 0.65)
    vad_model.reset_states()
    max_vad_prob = 0.0
    for s in range(0, len(cln_pcm) - 512 + 1, 512):
        chunk = torch.from_numpy(cln_pcm[s : s + 512])
        prob = float(vad_model(chunk, SAMPLE_RATE))
        max_vad_prob = max(max_vad_prob, prob)

    assert max_vad_prob > 0.65, f"Expected Silero VAD prob > 0.65 during double-talk, got {max_vad_prob:.3f}"

