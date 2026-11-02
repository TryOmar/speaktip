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
)


class ParagraphBlock:
    """Represents a coherent paragraph block of utterances."""

    def __init__(self, timestamp: datetime, initial_text: str) -> None:
        self.timestamp = timestamp
        self.sentences: List[str] = [initial_text]

    def add_sentence(self, text: str) -> None:
        self.sentences.append(text)

    def to_plain_text(self) -> str:
        time_str = self.timestamp.strftime("%H:%M:%S")
        body = " ".join(self.sentences)
        return f"[{time_str}] {format_bidi_text(body)}"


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
        toolbar.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 8px;"
        )
        t_layout = QHBoxLayout(toolbar)
        t_layout.setContentsMargins(12, 10, 12, 10)
        t_layout.setSpacing(10)

        title_lbl = QLabel("FULL-TEXT STREAM")
        title_lbl.setStyleSheet("font-size: 12px; font-weight: 700; color: #F9FAFB; letter-spacing: 0.5px;")
        t_layout.addWidget(title_lbl)
        t_layout.addStretch()

        # Order Toggle: Newest Top vs Chronological
        self.order_btn = QPushButton("ORDER: CHRONOLOGICAL")
        self.order_btn.setProperty("class", "btnSecondary")
        self.order_btn.setIcon(get_icon("fa5s.sort-amount-down", color=TEXT_SECONDARY))
        self.order_btn.clicked.connect(self._toggle_order)
        t_layout.addWidget(self.order_btn)

        # Copy Button
        self.copy_btn = QPushButton("COPY ALL TEXT")
        self.copy_btn.setProperty("class", "btnSecondary")
        self.copy_btn.setIcon(get_icon("fa5s.copy", color=TEXT_SECONDARY))
        self.copy_btn.clicked.connect(self._copy_all)
        t_layout.addWidget(self.copy_btn)

        # Export Button
        self.export_btn = QPushButton("EXPORT .TXT")
        self.export_btn.setProperty("class", "btnPrimary")
        self.export_btn.setIcon(get_icon("fa5s.file-download", color="#FFFFFF"))
        self.export_btn.clicked.connect(self._export_txt)
        t_layout.addWidget(self.export_btn)

        # Clear Button
        self.clear_btn = QPushButton("CLEAR")
        self.clear_btn.setProperty("class", "btnSecondary")
        self.clear_btn.setIcon(get_icon("fa5s.trash-alt", color=TEXT_SECONDARY))
        self.clear_btn.clicked.connect(self.clear_view)
        t_layout.addWidget(self.clear_btn)

        layout.addWidget(toolbar)

        # --- 2. High-Contrast Text Stream Editor ---
        self.text_editor = QPlainTextEdit()
        self.text_editor.setReadOnly(True)
        self.text_editor.setStyleSheet(
            f"""
            QPlainTextEdit {{
                background-color: {BG_SURFACE};
                color: {TEXT_PRIMARY};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 8px;
                padding: 16px;
                font-family: 'Segoe UI Variable Text', 'Segoe UI', sans-serif;
                font-size: 15px;
                line-height: 1.6;
                selection-background-color: {BG_ELEVATED};
                selection-color: {TEXT_PRIMARY};
            }}
            """
        )
        layout.addWidget(self.text_editor, stretch=1)

        # --- 3. Bottom Status Bar ---
        status_bar = QFrame()
        status_bar.setStyleSheet(
            f"background-color: {BG_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; border-radius: 6px;"
        )
        s_layout = QHBoxLayout(status_bar)
        s_layout.setContentsMargins(14, 8, 14, 8)
        s_layout.setSpacing(24)

        self.stat_words = QLabel("WORDS: 0")
        self.stat_words.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600;")
        s_layout.addWidget(self.stat_words)

        self.stat_sentences = QLabel("SENTENCES: 0")
        self.stat_sentences.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600;")
        s_layout.addWidget(self.stat_sentences)

        self.stat_duration = QLabel("SESSION DURATION: 00:00:00")
        self.stat_duration.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-size: 11px; font-weight: 600;")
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
        # If gap > 8 seconds, start a new paragraph block
        if (
            self._last_utterance_time is None
            or (now - self._last_utterance_time).total_seconds() > 8.0
            or not self._blocks
        ):
            block = ParagraphBlock(now, text)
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
