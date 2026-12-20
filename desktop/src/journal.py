"""
Daily Markdown Learning Journal
================================
Thread-safe writer that logs every transcript and coaching correction
to a per-day Markdown file under ``logs/``.
"""

from __future__ import annotations

import json
import threading
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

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
        self._cache_mtime: float = -1.0
        self._cached_starred: List[Dict[str, Any]] | None = None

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
            speaker_tag = getattr(segment, "speaker_label", "YOU")
            prefix = f"[{speaker_tag}] " if speaker_tag != "YOU" else ""
            row = (
                f"| {time_str} "
                f"| {segment.detected_language} "
                f"| {segment.language_probability:.2f} "
                f"| {segment.inference_latency_ms:.0f} "
                f"| {prefix}{segment.text} |\n"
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
            speaker_tag = getattr(feedback, "speaker_label", getattr(segment, "speaker_label", "YOU"))
            prefix = f"[{speaker_tag}] " if speaker_tag != "YOU" else ""
            row = (
                f"| {time_str} "
                f"| {prefix}{feedback.original} "
                f"| {feedback.corrected} "
                f"| {feedback.better_native_alternative} "
                f"| {feedback.reason} |\n"
            )
            self._append(path, row)

    # -- Starred Bookmarks API ----------------------------------------------

    @property
    def starred_file(self) -> Path:
        """Return the path to the starred corrections JSON file."""
        return self._logs_dir / "starred_corrections.json"

    def load_starred(self) -> List[Dict[str, Any]]:
        """Load and return deduplicated starred items from JSON with caching."""
        with self._lock:
            self._logs_dir.mkdir(parents=True, exist_ok=True)
            if not self.starred_file.exists():
                self._cache_mtime = -1.0
                self._cached_starred = []
                return []
            try:
                current_mtime = self.starred_file.stat().st_mtime
                if current_mtime == self._cache_mtime and self._cached_starred is not None:
                    return [dict(it) for it in self._cached_starred]

                raw_data = json.loads(self.starred_file.read_text(encoding="utf-8"))
                if not isinstance(raw_data, list):
                    return []
            except Exception:
                return []

            # Deduplicate by normalized (text, corrected)
            seen = set()
            deduped: List[Dict[str, Any]] = []
            for item in raw_data:
                if not isinstance(item, dict):
                    continue
                key = (
                    str(item.get("text", "")).strip().lower(),
                    str(item.get("corrected", "")).strip().lower(),
                )
                if key not in seen:
                    seen.add(key)
                    deduped.append(item)

            # Persist clean deduplicated list if duplicates were detected
            if len(deduped) != len(raw_data):
                try:
                    self.starred_file.write_text(
                        json.dumps(deduped, indent=2, ensure_ascii=False),
                        encoding="utf-8",
                    )
                except Exception:
                    pass

            self._cache_mtime = self.starred_file.stat().st_mtime if self.starred_file.exists() else -1.0
            self._cached_starred = [dict(it) for it in deduped]
            return deduped

    def save_starred(self, items: List[Dict[str, Any]]) -> None:
        """Save a list of starred items atomically directly to disk and update cache."""
        with self._lock:
            self._logs_dir.mkdir(parents=True, exist_ok=True)
            temp_file = self.starred_file.with_suffix(".tmp")
            data_str = json.dumps(items, indent=2, ensure_ascii=False)
            try:
                temp_file.write_text(data_str, encoding="utf-8")
                temp_file.replace(self.starred_file)
            except Exception:
                self.starred_file.write_text(data_str, encoding="utf-8")
            self._cache_mtime = self.starred_file.stat().st_mtime if self.starred_file.exists() else -1.0
            self._cached_starred = [dict(it) for it in items]

    def add_starred(self, item: Dict[str, Any]) -> bool:
        """Add an item to starred corrections without creating duplicates.

        Returns True if newly added, False if updated existing item.
        """
        items = self.load_starred()
        target_text = str(item.get("text", "")).strip().lower()
        if not target_text:
            return False

        for existing in items:
            if str(existing.get("text", "")).strip().lower() == target_text:
                # Update existing with any fresh data
                for k, v in item.items():
                    if v:
                        existing[k] = v
                self.save_starred(items)
                return False

        items.append(item)
        self.save_starred(items)
        return True

    def remove_starred(self, text_or_index: str | int) -> bool:
        """Remove a starred item by string matching or row index.

        Returns True if item was removed, False otherwise.
        """
        items = self.load_starred()
        if isinstance(text_or_index, int):
            if 0 <= text_or_index < len(items):
                items.pop(text_or_index)
                self.save_starred(items)
                return True
            return False

        target = str(text_or_index).strip().lower()
        new_items = [
            it for it in items
            if str(it.get("text", "")).strip().lower() != target
            and str(it.get("original", "")).strip().lower() != target
        ]
        if len(new_items) != len(items):
            self.save_starred(new_items)
            return True
        return False

    def toggle_starred(self, item: Dict[str, Any]) -> bool:
        """Toggle starred state for an item.

        Returns True if item is now starred, False if removed.
        """
        target_text = str(item.get("text", "")).strip().lower()
        if not target_text:
            return False

        items = self.load_starred()
        for idx, existing in enumerate(items):
            if str(existing.get("text", "")).strip().lower() == target_text:
                items.pop(idx)
                self.save_starred(items)
                return False

        item["status"] = "STARRED"
        items.append(item)
        self.save_starred(items)
        return True

    def is_starred(self, text: str) -> bool:
        """Return True if text exists in starred items."""
        target = text.strip().lower()
        if not target:
            return False
        items = self.load_starred()
        return any(
            str(it.get("text", "")).strip().lower() == target
            or str(it.get("original", "")).strip().lower() == target
            for it in items
        )

    def mark_mastered(self, text: str, mastered: bool = True) -> bool:
        """Mark an utterance rule as Mastered in starred corrections."""
        target = text.strip().lower()
        if not target:
            return False
        items = self.load_starred()
        found = False
        for it in items:
            if (
                str(it.get("text", "")).strip().lower() == target
                or str(it.get("original", "")).strip().lower() == target
            ):
                it["mastered"] = mastered
                it["status"] = "MASTERED" if mastered else "STARRED"
                found = True

        if found:
            self.save_starred(items)
        return found
