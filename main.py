"""
Master Orchestrator — 24/7 AI Voice Transcriber & Real-Time English Coach
========================================================================
Coordinates all background threads:
  1. AudioCaptureWorker (sounddevice + Silero VAD)
  2. TranscriberWorker (CUDA faster-whisper bilingual engine)
  3. CoachWorker (LLM evaluator + daily Markdown journal)
  4. TrayApp (Windows system tray + global hotkey)
"""

from __future__ import annotations

import argparse
import logging
import os
import queue
import signal
import sys
import threading
import time
from pathlib import Path

# Force UTF-8 encoding for stdout/stderr on Windows
if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from src.audio_capture import AudioCaptureWorker
from src.coach_engine import CoachWorker
from src.config_loader import load_config
from src.contracts import AudioSegment, TranscriptSegment
from src.journal import JournalWriter
from src.notifier import Notifier
from src.transcriber import TranscriberWorker
from src.tray_app import TrayApp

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
        help="Run in headless console mode without system tray icon",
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


def main() -> int:
    args = parse_args()
    cfg = load_config(args.config)

    logger.info("=" * 60)
    logger.info("🎙️ Starting 24/7 Voice Transcriber & Real-Time English Coach")
    logger.info("   STT Model: %s (%s, %s)", cfg.stt.model_size, cfg.stt.device, cfg.stt.compute_type)
    logger.info("   Coach Backend: %s", cfg.coach.backend)
    logger.info("   VAD Silence Gap: %d ms", cfg.audio.silence_duration_ms)
    logger.info("   Hotkey: %s", cfg.ui.toggle_hotkey)
    logger.info("=" * 60)

    # Concurrency primitives
    audio_queue: queue.Queue[AudioSegment] = queue.Queue(maxsize=50)
    transcript_queue: queue.Queue[TranscriptSegment] = queue.Queue(maxsize=50)
    stop_event = threading.Event()
    pause_event = threading.Event()

    # Core services
    journal = JournalWriter()
    notifier = Notifier(
        cooldown_sec=cfg.coach.notification_cooldown_sec,
        enable_toasts=cfg.ui.enable_toasts,
    )

    # Initialize workers
    logger.info("Initializing background workers...")
    audio_worker = AudioCaptureWorker(
        audio_queue=audio_queue,
        stop_event=stop_event,
        pause_event=pause_event,
        cfg=cfg.audio,
    )

    transcriber_worker = TranscriberWorker(
        audio_queue=audio_queue,
        transcript_queue=transcript_queue,
        stop_event=stop_event,
        cfg=cfg.stt,
    )

    coach_worker = CoachWorker(
        transcript_queue=transcript_queue,
        stop_event=stop_event,
        cfg=cfg.coach,
        notifier=notifier,
        journal=journal,
        groq_api_key=cfg.groq_api_key,
    )

    # Signal handlers for clean Ctrl+C shutdown
    def handle_signal(sig, frame):
        logger.info("Shutdown signal received (%s). Stopping all workers...", sig)
        stop_event.set()

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    # Start worker threads
    logger.info("Starting AudioCaptureWorker...")
    audio_worker.start()

    logger.info("Starting TranscriberWorker (CUDA)...")
    transcriber_worker.start()

    logger.info("Starting CoachWorker...")
    coach_worker.start()

    logger.info("All pipeline workers active and listening!")

    try:
        if args.test_duration:
            logger.info("Running integration test for %.1f seconds...", args.test_duration)
            time.sleep(args.test_duration)
            stop_event.set()
        elif args.headless:
            logger.info("Running in headless console mode. Press Ctrl+C to stop.")
            while not stop_event.is_set():
                time.sleep(0.5)
        else:
            logger.info("Launching System Tray icon...")
            tray_app = TrayApp(
                stop_event=stop_event,
                pause_event=pause_event,
                coach_worker=coach_worker,
                transcriber_worker=transcriber_worker,
            )
            tray_app.run()
    except KeyboardInterrupt:
        logger.info("KeyboardInterrupt caught.")
    finally:
        stop_event.set()
        logger.info("Waiting for threads to terminate...")
        audio_worker.join(timeout=3.0)
        transcriber_worker.join(timeout=3.0)
        coach_worker.join(timeout=3.0)
        logger.info("All workers stopped cleanly. Goodbye!")

    return 0


if __name__ == "__main__":
    sys.exit(main())
