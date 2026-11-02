"""
Daily Markdown Learning Journal
================================
Thread-safe writer that logs every transcript and coaching correction
to a per-day Markdown file under ``logs/``.
"""

from __future__ import annotations

import threading
from datetime import date, datetime
from pathlib import Path

from src.contracts import CoachFeedback, TranscriptSegment

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

_LOGS_DIR = Path(__file__).resolve().parent.parent / "logs"

_FILE_HEADER = """\
# English Learning Journal — {date}

---

## Chronological Transcript

| Time | Language | Confidence | Latency (ms) | Utterance |
|------|----------|------------|---------------|-----------|
"""

_CORRECTIONS_HEADER = """\

---

## Coaching Corrections & Native Upgrades

| Time | Original Utterance | Corrected | Native Alternative | Grammar Rule / Reason |
|------|--------------------|-----------|--------------------|----------------------|
"""


# ---------------------------------------------------------------------------
# JournalWriter
# ---------------------------------------------------------------------------


class JournalWriter:
    """Thread-safe daily Markdown learning journal.

    Each day a new file is created under ``logs/english_learning_log_YYYY-MM-DD.md``.
    All file I/O is guarded by a ``threading.Lock`` so multiple threads
    (e.g. the CoachWorker) can safely call ``log_transcript`` and
    ``log_correction`` concurrently.
    """

    def __init__(self, logs_dir: Path | str | None = None) -> None:
        self._logs_dir = Path(logs_dir) if logs_dir else _LOGS_DIR
        self._lock = threading.Lock()
        self._current_date: date | None = None
        self._file_path: Path | None = None
        self._corrections_header_written: bool = False

    # -- internal helpers ---------------------------------------------------

    def _ensure_file(self, today: date) -> Path:
        """Return the path for today's journal, creating it if necessary."""
        if self._current_date == today and self._file_path is not None:
            return self._file_path

        self._logs_dir.mkdir(parents=True, exist_ok=True)
        self._file_path = self._logs_dir / f"english_learning_log_{today.isoformat()}.md"
        self._current_date = today

        if not self._file_path.exists():
            self._file_path.write_text(
                _FILE_HEADER.format(date=today.isoformat()),
                encoding="utf-8",
            )
            self._corrections_header_written = False
        else:
            # File already exists (e.g. process restarted same day).
            content = self._file_path.read_text(encoding="utf-8")
            self._corrections_header_written = (
                "## Coaching Corrections & Native Upgrades" in content
            )

        return self._file_path

    def _append(self, path: Path, text: str) -> None:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(text)

    # -- public API ---------------------------------------------------------

    def log_transcript(self, segment: TranscriptSegment) -> None:
        """Append a transcript row to the chronological section."""
        with self._lock:
            path = self._ensure_file(segment.timestamp.date())
            time_str = segment.timestamp.strftime("%H:%M:%S")
            row = (
                f"| {time_str} "
                f"| {segment.detected_language} "
                f"| {segment.language_probability:.2f} "
                f"| {segment.inference_latency_ms:.0f} "
                f"| {segment.text} |\n"
            )
            self._append(path, row)

    def log_correction(
        self,
        segment: TranscriptSegment,
        feedback: CoachFeedback,
    ) -> None:
        """Append a correction row to the coaching section."""
        with self._lock:
            path = self._ensure_file(segment.timestamp.date())

            # Lazily write the corrections table header
            if not self._corrections_header_written:
                self._append(path, _CORRECTIONS_HEADER)
                self._corrections_header_written = True

            time_str = segment.timestamp.strftime("%H:%M:%S")
            row = (
                f"| {time_str} "
                f"| {feedback.original} "
                f"| {feedback.corrected} "
                f"| {feedback.better_native_alternative} "
                f"| {feedback.reason} |\n"
            )
            self._append(path, row)
