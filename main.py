"""
Master Orchestrator — 24/7 AI Voice Transcriber & Real-Time English Coach
========================================================================
Coordinates all background threads and the flagship PySide6 Studio GUI:
  1. AudioCaptureWorker (sounddevice + Silero VAD)
  2. TranscriberWorker (CUDA faster-whisper bilingual engine)
  3. CoachWorker (LLM evaluator + daily Markdown journal)
  4. MainWindow & TrayManager (PySide6 GUI + QSystemTrayIcon)
Strictly zero emojis.
"""

from __future__ import annotations

import argparse
from collections import deque
import logging
import os
import queue
import signal
import sys
import threading
import time
from pathlib import Path
from typing import Any, Deque

# Force UTF-8 encoding for stdout/stderr on Windows
if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import psutil
from PySide6.QtCore import QTimer
from PySide6.QtWidgets import QApplication
import torch

from src.audio_capture import AudioCaptureWorker
from src.coach_engine import CoachWorker
from src.config_loader import load_config
from src.contracts import (
    AudioLevelSample,
    AudioSegment,
    CoachFeedback,
    SystemTelemetry,
    TranscriptSegment,
)
from src.gui.bridge import bridge
from src.gui.main_window import MainWindow
from src.gui.sound_cue import play_mistake_chime
from src.journal import JournalWriter
from src.notifier import Notifier
from src.transcriber import TranscriberWorker

# Setup logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("voice_coach")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="24/7 AI Voice Transcriber & Real-Time English Coach"
    )
    parser.add_argument(
        "--headless",
        action="store_true",
        help="Run in headless console mode without desktop GUI",
    )
    parser.add_argument(
        "--minimized",
        "--tray",
        action="store_true",
        help="Start minimized directly to the Windows system tray",
    )
    parser.add_argument(
        "--config",
        type=Path,
        default=None,
        help="Path to custom config.yaml",
    )
    parser.add_argument(
        "--test-duration",
        type=float,
        default=None,
        help="Run for N seconds then shut down automatically (for integration tests)",
    )
    return parser.parse_args()


class TelemetryCollector:
    """Collects host CPU, RAM, RTX 5060 VRAM, and rolling STT latency."""

    def __init__(self, max_history: int = 50) -> None:
        self.latencies: Deque[float] = deque(maxlen=max_history)
        self.total_transcripts = 0
        self.total_corrections = 0

    def record_transcript(self, seg: TranscriptSegment) -> None:
        if seg.inference_latency_ms > 0:
            self.latencies.append(seg.inference_latency_ms)
        self.total_transcripts += 1

    def record_feedback(self, fb: CoachFeedback) -> None:
        if fb.has_error:
            self.total_corrections += 1

    def collect(self) -> SystemTelemetry:
        cpu_pct = psutil.cpu_percent()
        mem = psutil.virtual_memory()
        ram_used = mem.used / (1024 * 1024)
        ram_total = mem.total / (1024 * 1024)

        # CUDA VRAM metrics
        vram_alloc_gb = 0.0
        vram_total_gb = 8.15
        if torch.cuda.is_available():
            try:
                free_b, total_b = torch.cuda.mem_get_info()
                vram_total_gb = total_b / (1024 ** 3)
                vram_alloc_gb = (total_b - free_b) / (1024 ** 3)
            except Exception:
                vram_alloc_gb = torch.cuda.memory_allocated() / (1024 ** 3)

        avg_lat = (
            sum(self.latencies) / len(self.latencies)
            if self.latencies
            else 0.0
        )

        accuracy = 100.0
        if self.total_transcripts > 0:
            accuracy = max(0.0, 100.0 * (1.0 - (self.total_corrections / self.total_transcripts)))

        return SystemTelemetry(
            cpu_percent=cpu_pct,
            ram_mb=ram_used,
            vram_allocated_gb=vram_alloc_gb,
            vram_total_gb=vram_total_gb,
            average_stt_latency_ms=avg_lat,
            english_accuracy_percent=accuracy,
        )


def main() -> int:
    args = parse_args()
    cfg = load_config(args.config)

    logger.info("=" * 60)
    logger.info("Starting 24/7 Voice Transcriber & Real-Time English Coach")
    logger.info("   STT Model: %s (%s, %s)", cfg.stt.model_size, cfg.stt.device, cfg.stt.compute_type)
    logger.info("   Coach Backend: %s", cfg.coach.backend)
    logger.info("   VAD Silence Gap: %d ms", cfg.audio.silence_duration_ms)
    logger.info("   Hotkey: %s", cfg.ui.toggle_hotkey)
    logger.info("=" * 60)

    # Concurrency primitives
    audio_queue: queue.Queue[AudioSegment] = queue.Queue(maxsize=50)
    discord_audio_queue: queue.Queue[AudioSegment] = queue.Queue(maxsize=50)
    partial_audio_queue: queue.Queue[AudioSegment] = queue.Queue(maxsize=4)
    transcript_queue: queue.Queue[TranscriptSegment] = queue.Queue(maxsize=50)
    stop_event = threading.Event()
    pause_event = threading.Event()

    # Core services
    journal = JournalWriter()
    notifier = Notifier(
        cooldown_sec=cfg.coach.notification_cooldown_sec,
        enable_toasts=cfg.ui.enable_toasts,
    )
    telemetry = TelemetryCollector()

    # Signal Bridge Callbacks
    def on_audio_sample(arg1: Any, arg2: Any = None) -> None:
        if isinstance(arg1, AudioLevelSample):
            bridge.audio_level_updated.emit(arg1.rms, arg1.vad_probability)
            bridge.dual_audio_level_updated.emit(arg1)
        elif arg2 is not None:
            bridge.audio_level_updated.emit(float(arg1), float(arg2))

    def on_transcript(seg: TranscriptSegment) -> None:
        telemetry.record_transcript(seg)
        bridge.transcript_received.emit(seg)

    def on_feedback(fb: CoachFeedback) -> None:
        telemetry.record_feedback(fb)
        bridge.coaching_received.emit(fb)
        if fb.has_error:
            try:
                play_mistake_chime()
            except Exception:
                pass

    def on_status_changed(is_paused: bool) -> None:
        if is_paused:
            pause_event.set()
            notifier.mute()
            logger.info("System Muted — Audio capture and notifications suspended.")
        else:
            pause_event.clear()
            notifier.unmute()
            logger.info("System Resumed — Active listening re-enabled.")

    bridge.status_changed.connect(on_status_changed)

    # Headless / Test-duration fallback mode
    if args.headless or args.test_duration:
        logger.info("Initializing background workers (headless)...")
        audio_worker = AudioCaptureWorker(
            audio_queue=audio_queue,
            stop_event=stop_event,
            pause_event=pause_event,
            cfg=cfg.audio,
            on_level_sample=on_audio_sample,
            discord_audio_queue=discord_audio_queue,
            partial_audio_queue=partial_audio_queue,
        )

        transcriber_worker = TranscriberWorker(
            audio_queue=audio_queue,
            transcript_queue=transcript_queue,
            stop_event=stop_event,
            cfg=cfg.stt,
            on_transcript=on_transcript,
            discord_audio_queue=discord_audio_queue,
            partial_audio_queue=partial_audio_queue,
        )

        coach_worker = CoachWorker(
            transcript_queue=transcript_queue,
            stop_event=stop_event,
            cfg=cfg.coach,
            notifier=notifier,
            journal=journal,
            groq_api_key=cfg.groq_api_key,
            on_feedback=on_feedback,
            on_telemetry_record=bridge.telemetry_record_emitted.emit,
        )

        audio_worker.start()
        transcriber_worker.start()
        coach_worker.start()

        def handle_signal(sig, frame):
            logger.info("Shutdown signal received (%s). Stopping all workers...", sig)
            stop_event.set()

        signal.signal(signal.SIGINT, handle_signal)
        signal.signal(signal.SIGTERM, handle_signal)

        try:
            if args.test_duration:
                logger.info("Running integration test for %.1f seconds...", args.test_duration)
                time.sleep(args.test_duration)
                stop_event.set()
            else:
                logger.info("Running in headless console mode. Press Ctrl+C to stop.")
                while not stop_event.is_set():
                    time.sleep(0.5)
        except KeyboardInterrupt:
            logger.info("KeyboardInterrupt caught.")
        finally:
            stop_event.set()
            audio_worker.join(timeout=3.0)
            transcriber_worker.join(timeout=3.0)
            coach_worker.join(timeout=3.0)
            logger.info("Headless run finished.")
        return 0

    # GUI Mode: Native PySide6 Desktop Application
    app = QApplication.instance()
    if app is None:
        app = QApplication(sys.argv)

    app.setApplicationName("AI Voice Transcriber & English Coach")
    app.setOrganizationName("VoiceCoach")

    main_win = MainWindow()

    # Show Window immediately so user gets instant visual feedback
    if args.minimized:
        logger.info("Starting minimized to Windows system tray.")
        main_win.hide()
        if main_win.tray.isVisible():
            main_win.tray.showMessage(
                "AI English Coach Active",
                "Voice Coach is running 24/7 in your system tray.\nPress Ctrl+Alt+M to mute/unmute.",
                main_win.windowIcon(),
                3000,
            )
    else:
        main_win.show()
        main_win.raise_()
        main_win.activateWindow()
        if sys.platform == "win32":
            try:
                import ctypes
                hwnd = int(main_win.winId())
                ctypes.windll.user32.SetForegroundWindow(hwnd)
            except Exception:
                pass

    # Process pending events so the window paints immediately
    app.processEvents()

    # Telemetry Polling Timer (every 2000 ms)
    telem_timer = QTimer()
    def emit_telemetry() -> None:
        metrics = telemetry.collect()
        bridge.telemetry_updated.emit(metrics)

    telem_timer.timeout.connect(emit_telemetry)
    telem_timer.start(2000)

    # Initialize workers while GUI is already visible
    logger.info("Initializing background workers...")
    audio_worker = AudioCaptureWorker(
        audio_queue=audio_queue,
        stop_event=stop_event,
        pause_event=pause_event,
        cfg=cfg.audio,
        on_level_sample=on_audio_sample,
        discord_audio_queue=discord_audio_queue,
        partial_audio_queue=partial_audio_queue,
    )

    transcriber_worker = TranscriberWorker(
        audio_queue=audio_queue,
        transcript_queue=transcript_queue,
        stop_event=stop_event,
        cfg=cfg.stt,
        on_transcript=on_transcript,
        discord_audio_queue=discord_audio_queue,
        partial_audio_queue=partial_audio_queue,
    )

    coach_worker = CoachWorker(
        transcript_queue=transcript_queue,
        stop_event=stop_event,
        cfg=cfg.coach,
        notifier=notifier,
        journal=journal,
        groq_api_key=cfg.groq_api_key,
        on_feedback=on_feedback,
        on_telemetry_record=bridge.telemetry_record_emitted.emit,
    )

    # Connect worker control signals
    bridge.model_reload_requested.connect(transcriber_worker.reload_model)

    def on_vad_update(thresh: float, silence_ms: int) -> None:
        cfg.audio.vad_threshold = thresh
        cfg.audio.silence_duration_ms = silence_ms
        audio_worker.update_config(cfg.audio)

    bridge.vad_update_requested.connect(on_vad_update)

    def on_config_updated(cfg_dict: dict) -> None:
        logger.info("Configuration dynamically updated from GUI.")
        audio_worker.update_config(cfg_dict)
        coach_worker.update_config(cfg_dict)

    bridge.config_updated.connect(on_config_updated)

    # Start worker threads
    logger.info("Starting AudioCaptureWorker...")
    audio_worker.start()

    logger.info("Starting TranscriberWorker (CUDA)...")
    transcriber_worker.start()

    logger.info("Starting CoachWorker...")
    coach_worker.start()

    logger.info("All pipeline workers active and listening!")

    # Handle clean termination when Qt quits
    def cleanup():
        logger.info("Application shutting down. Stopping pipeline workers...")
        stop_event.set()
        telem_timer.stop()
        audio_worker.join(timeout=3.0)
        transcriber_worker.join(timeout=3.0)
        coach_worker.join(timeout=3.0)
        logger.info("All pipeline workers terminated cleanly.")

    app.aboutToQuit.connect(cleanup)

    exit_code = app.exec()
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
