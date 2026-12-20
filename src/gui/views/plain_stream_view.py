"""
Plain Stream View — Continuous Full-Text Document Stream
=========================================================
Aggregates speech utterances into a continuous, copyable plain-text document
with automatic paragraph grouping (8-second pause gap), reverse/chronological
ordering toggles, and instant clipboard/file export.
Strictly zero emojis.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import List

from PySide6.QtCore import Qt, QTimer
from PySide6.QtWidgets import (
    QApplication,
    QFileDialog,
    QFrame,
    QHBoxLayout,
    QLabel,
    QPlainTextEdit,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from src.contracts import TranscriptSegment
from src.gui.bridge import bridge
from src.gui.widgets.timeline_row_card import format_bidi_text
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_ELEVATED,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
    theme_manager,
)


class ParagraphBlock:
    """Represents a coherent paragraph block of utterances."""

    def __init__(
        self,
        timestamp: datetime,
        initial_text: str,
        track: str = "you",
        speaker_label: str = "YOU",
    ) -> None:
        self.timestamp = timestamp
        self.sentences: List[str] = [initial_text]
        self.track = track
        self.speaker_label = speaker_label

    def add_sentence(self, text: str) -> None:
        self.sentences.append(text)

    def to_plain_text(self) -> str:
        time_str = self.timestamp.strftime("%H:%M:%S")
        body = " ".join(self.sentences)
        return f"{self.speaker_label.title()} ({time_str}): {format_bidi_text(body)}"


class PlainStreamView(QWidget):
    """View: Continuous Plain-Text Document Stream."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)

        self._blocks: List[ParagraphBlock] = []
        self._last_utterance_time: datetime | None = None
        self._newest_first: bool = False
        self._total_words: int = 0
        self._total_sentences: int = 0
        self._session_start: datetime = datetime.now()

        self._init_ui()
        self._connect_signals()

        # Session timer updating duration every second
        self._session_timer = QTimer(self)
        self._session_timer.setInterval(1000)
        self._session_timer.timeout.connect(self._update_status_bar)
        self._session_timer.start()

    def _init_ui(self) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 16, 18, 16)
        layout.setSpacing(12)

        # --- 1. Top Action Toolbar ---
        toolbar = QFrame()
        toolbar.setObjectName("TimelineRowCard")
        t_layout = QHBoxLayout(toolbar)
        t_layout.setContentsMargins(12, 8, 12, 8)
        t_layout.setSpacing(10)

        title_lbl = QLabel("FULL-TEXT STREAM")
        title_lbl.setObjectName("SectionHeader")
        t_layout.addWidget(title_lbl)
        t_layout.addStretch()

        # Order Toggle: Newest Top vs Chronological
        self.order_btn = QPushButton("ORDER: CHRONOLOGICAL")
        self.order_btn.setObjectName("SecondaryButton")
        self.order_btn.setIcon(get_icon("fa5s.sort-amount-down", color=TEXT_SECONDARY))
        self.order_btn.clicked.connect(self._toggle_order)
        t_layout.addWidget(self.order_btn)

        # Copy Button
        self.copy_btn = QPushButton("COPY ALL TEXT")
        self.copy_btn.setObjectName("SecondaryButton")
        self.copy_btn.setIcon(get_icon("fa5s.copy", color=TEXT_SECONDARY))
        self.copy_btn.clicked.connect(self._copy_all)
        t_layout.addWidget(self.copy_btn)

        # Star Latest Button
        self.star_btn = QPushButton("STAR LATEST")
        self.star_btn.setObjectName("SecondaryButton")
        self.star_btn.setIcon(get_icon("fa5.star", color=TEXT_SECONDARY))
        self.star_btn.clicked.connect(self._star_last_utterance)
        t_layout.addWidget(self.star_btn)

        # Export Button
        self.export_btn = QPushButton("EXPORT .TXT")
        self.export_btn.setObjectName("PrimaryButton")
        self.export_btn.setIcon(get_icon("fa5s.file-download", color="#FFFFFF"))
        self.export_btn.clicked.connect(self._export_txt)
        t_layout.addWidget(self.export_btn)

        # Clear Button
        self.clear_btn = QPushButton("CLEAR")
        self.clear_btn.setObjectName("SecondaryButton")
        self.clear_btn.setIcon(get_icon("fa5s.trash-alt", color=TEXT_SECONDARY))
        self.clear_btn.clicked.connect(self.clear_view)
        t_layout.addWidget(self.clear_btn)

        layout.addWidget(toolbar)

        # --- 2. High-Contrast Text Stream Editor ---
        self.text_editor = QPlainTextEdit()
        self.text_editor.setReadOnly(True)
        layout.addWidget(self.text_editor, stretch=1)

        # --- 3. Bottom Status Bar ---
        status_bar = QFrame()
        status_bar.setObjectName("TimelineRowCard")
        s_layout = QHBoxLayout(status_bar)
        s_layout.setContentsMargins(14, 8, 14, 8)
        s_layout.setSpacing(24)

        self.stat_words = QLabel("WORDS: 0")
        self.stat_words.setObjectName("MutedText")
        self.stat_words.setStyleSheet("font-weight: 600;")
        s_layout.addWidget(self.stat_words)

        self.stat_sentences = QLabel("SENTENCES: 0")
        self.stat_sentences.setObjectName("MutedText")
        self.stat_sentences.setStyleSheet("font-weight: 600;")
        s_layout.addWidget(self.stat_sentences)

        self.stat_duration = QLabel("SESSION DURATION: 00:00:00")
        self.stat_duration.setObjectName("SecondaryText")
        self.stat_duration.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-weight: 600;")
        s_layout.addWidget(self.stat_duration)

        s_layout.addStretch()
        layout.addWidget(status_bar)

    def _connect_signals(self) -> None:
        bridge.transcript_received.connect(self.add_transcript)

    def add_transcript(self, segment: TranscriptSegment) -> None:
        """Add a new utterance to the document stream."""
        text = segment.text.strip()
        if not text:
            return

        words = len(text.split())
        self._total_words += words
        self._total_sentences += 1

        now = segment.timestamp
        track = getattr(segment, "track", "you")
        speaker_label = getattr(segment, "speaker_label", "YOU")

        # If gap > 8 seconds or speaker changed, start a new paragraph block
        speaker_changed = bool(self._blocks and getattr(self._blocks[-1], "track", "you") != track)
        if (
            self._last_utterance_time is None
            or (now - self._last_utterance_time).total_seconds() > 8.0
            or speaker_changed
            or not self._blocks
        ):
            block = ParagraphBlock(now, text, track=track, speaker_label=speaker_label)
            self._blocks.append(block)
        else:
            self._blocks[-1].add_sentence(text)

        self._last_utterance_time = now
        self._render_text()

    def _render_text(self) -> None:
        """Render all paragraph blocks to the editor according to ordering."""
        blocks = list(reversed(self._blocks)) if self._newest_first else self._blocks
        paragraphs = [b.to_plain_text() for b in blocks]
        full_text = "\n\n".join(paragraphs)

        scrollbar = self.text_editor.verticalScrollBar()
        was_at_bottom = scrollbar.value() == scrollbar.maximum()

        self.text_editor.setPlainText(full_text)

        if not self._newest_first and was_at_bottom:
            scrollbar.setValue(scrollbar.maximum())
        elif self._newest_first:
            scrollbar.setValue(0)

        self._update_status_bar()

    def _toggle_order(self) -> None:
        """Toggle between newest paragraph first and chronological order."""
        self._newest_first = not self._newest_first
        if self._newest_first:
            self.order_btn.setText("ORDER: NEWEST TOP")
            self.order_btn.setIcon(get_icon("fa5s.sort-amount-up", color=ACCENT_PRIMARY))
        else:
            self.order_btn.setText("ORDER: CHRONOLOGICAL")
            self.order_btn.setIcon(get_icon("fa5s.sort-amount-down", color=TEXT_SECONDARY))
        self._render_text()

    def _copy_all(self) -> None:
        """Copy full text to Windows clipboard."""
        QApplication.clipboard().setText(self.text_editor.toPlainText())

    def _star_last_utterance(self) -> None:
        """Star or bookmark the most recent utterance from stream."""
        if not self._blocks:
            return
        last_block = self._blocks[-1]
        if not last_block.sentences:
            return
        last_text = last_block.sentences[-1]

        from src.journal import JournalWriter
        writer = JournalWriter()
        item = {
            "time": last_block.timestamp.strftime("%Y-%m-%d %H:%M:%S"),
            "text": last_text,
            "language": "en",
            "status": "STARRED",
            "mastered": False,
        }
        is_now_starred = writer.toggle_starred(item)
        if is_now_starred:
            self.star_btn.setIcon(get_icon("fa5s.star", color="#F59E0B"))
            self.star_btn.setText("STARRED!")
            QTimer.singleShot(1500, lambda: self.star_btn.setText("STAR LATEST"))
        else:
            self.star_btn.setIcon(get_icon("fa5.star", color=TEXT_SECONDARY))
            self.star_btn.setText("UNSTARRED")
            QTimer.singleShot(1500, lambda: self.star_btn.setText("STAR LATEST"))

        try:
            bridge.starred_toggled.emit(last_text, is_now_starred)
        except Exception:
            pass

    def _export_txt(self) -> None:
        """Export full transcript document to a .txt file."""
        now_str = datetime.now().strftime("%Y-%m-%d_%H%M%S")
        file_path, _ = QFileDialog.getSaveFileName(
            self,
            "Export Full Transcript",
            f"transcript_{now_str}.txt",
            "Text Files (*.txt);;All Files (*)",
        )
        if file_path:
            Path(file_path).write_text(self.text_editor.toPlainText(), encoding="utf-8")

    def clear_view(self) -> None:
        """Clear all aggregated text and reset counters."""
        self._blocks.clear()
        self._last_utterance_time = None
        self._total_words = 0
        self._total_sentences = 0
        self.text_editor.clear()
        self._update_status_bar()

    def _update_status_bar(self) -> None:
        """Update live bottom stats."""
        self.stat_words.setText(f"WORDS: {self._total_words}")
        self.stat_sentences.setText(f"SENTENCES: {self._total_sentences}")

        elapsed = datetime.now() - self._session_start
        hours, rem = divmod(int(elapsed.total_seconds()), 3600)
        mins, secs = divmod(rem, 60)
        self.stat_duration.setText(f"SESSION DURATION: {hours:02d}:{mins:02d}:{secs:02d}")

    def refresh_theme(self) -> None:
        """Update toolbar button icons with active theme color."""
        pal = theme_manager.get_palette()
        text_sec = pal.get("TEXT_SECONDARY", TEXT_SECONDARY)
        sort_icon = "fa5s.sort-amount-up" if getattr(self, "_newest_first", False) else "fa5s.sort-amount-down"
        self.order_btn.setIcon(get_icon(sort_icon, color=text_sec))
        self.copy_btn.setIcon(get_icon("fa5s.copy", color=text_sec))
        self.star_btn.setIcon(get_icon("fa5.star", color=text_sec))
        self.clear_btn.setIcon(get_icon("fa5s.trash-alt", color=text_sec))
