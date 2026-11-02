"""
Dashboard View — Live Command Center
=====================================
Speechify & Whisper Flow inspired activity dashboard:
- HeaderMetricsBar with user greeting and live metric capsules (48px).
- HeroBannerCard highlighting global hotkeys and stealth HUD CTA (88px).
- Sleek AudioMeterBar with VAD status and 60-FPS waveform (38px).
- Date-Grouped Timeline Feed ("TODAY") with 2-column BiDi activity rows.
- Dedicated Pinned Grammar Corrections feed.
Strictly zero emojis.
"""

from __future__ import annotations

from datetime import datetime
from PySide6.QtCore import Qt
from PySide6.QtGui import QPixmap
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QScrollArea,
    QSplitter,
    QVBoxLayout,
    QWidget,
)

from src.contracts import CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    FONT_UI,
    TEXT_MUTED,
    get_asset_path,
)
from src.gui.widgets.correction_card import CorrectionCard
from src.gui.widgets.header_metrics_bar import HeaderMetricsBar
from src.gui.widgets.hero_banner_card import HeroBannerCard
from src.gui.widgets.timeline_row_card import TimelineRowCard
from src.gui.widgets.waveform_meter import WaveformMeterWidget


class DashboardView(QWidget):
    """View 1: Speechify & Whisper Flow styled live activity dashboard."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("DashboardView")

        self._is_paused = False
        self._cards_by_id: dict[str, TimelineRowCard] = {}
        self._latest_card: TimelineRowCard | None = None
        self._all_cards: list[TimelineRowCard] = []

        self._init_ui()
        self._connect_signals()

    def _init_ui(self) -> None:
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(24, 18, 24, 18)
        main_layout.setSpacing(14)

        # ── 1. Top Header Metrics Bar (48px) ──
        self.header_bar = HeaderMetricsBar(self)
        main_layout.addWidget(self.header_bar)

        # ── 2. Whisper Flow Hero Action Banner Card (88px) ──
        self.hero_banner = HeroBannerCard(self)
        main_layout.addWidget(self.hero_banner)

        # ── 3. Sleek Single-Line Audio Meter Bar (38px) ──
        self.waveform = WaveformMeterWidget(self)
        main_layout.addWidget(self.waveform)

        # ── 4. Main Splitter: Timeline Feed (Left) | Pinned Corrections (Right) ──
        splitter = QSplitter(Qt.Orientation.Horizontal)
        splitter.setStyleSheet("QSplitter::handle { background-color: #1E293B; width: 1px; }")

        # ── Left Column: Timeline Feed with Header ──
        left_widget = QWidget()
        left_layout = QVBoxLayout(left_widget)
        left_layout.setContentsMargins(0, 0, 8, 0)
        left_layout.setSpacing(10)

        # Date section header & search bar
        date_bar = QHBoxLayout()
        date_bar.setContentsMargins(2, 0, 2, 0)
        date_bar.setSpacing(10)

        lbl_date_section = QLabel("TODAY — ACTIVITY TIMELINE")
        lbl_date_section.setObjectName("SectionHeader")
        date_bar.addWidget(lbl_date_section)

        date_bar.addStretch()

        self.search_filter = QLineEdit()
        self.search_filter.setObjectName("SearchInput")
        self.search_filter.setPlaceholderText("Filter utterances...")
        self.search_filter.setFixedWidth(210)
        self.search_filter.textChanged.connect(self._filter_utterances)
        date_bar.addWidget(self.search_filter)

        left_layout.addLayout(date_bar)

        # Timeline scroll area (borderless, no horizontal scroll)
        self.t_scroll = QScrollArea()
        self.t_scroll.setWidgetResizable(True)
        self.t_scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.t_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)

        self.t_widget = QWidget()
        self.t_widget.setObjectName("ScrollViewport")
        self.t_items_layout = QVBoxLayout(self.t_widget)
        self.t_items_layout.setContentsMargins(0, 0, 0, 0)
        self.t_items_layout.setSpacing(8)
        self.t_items_layout.addStretch()
        self.t_scroll.setWidget(self.t_widget)

        left_layout.addWidget(self.t_scroll, stretch=1)
        splitter.addWidget(left_widget)

        # ── Right Column: Pinned Grammar Corrections Feed with Header ──
        right_widget = QWidget()
        right_layout = QVBoxLayout(right_widget)
        right_layout.setContentsMargins(8, 0, 0, 0)
        right_layout.setSpacing(10)

        c_header = QHBoxLayout()
        c_header.setContentsMargins(2, 0, 2, 0)
        lbl_corrections = QLabel("PINNED GRAMMAR CORRECTIONS")
        lbl_corrections.setObjectName("SectionHeader")
        c_header.addWidget(lbl_corrections)
        c_header.addStretch()
        right_layout.addLayout(c_header)

        # Coaching scroll area (borderless, no horizontal scroll)
        self.c_scroll = QScrollArea()
        self.c_scroll.setWidgetResizable(True)
        self.c_scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.c_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)

        self.c_widget = QWidget()
        self.c_widget.setObjectName("ScrollViewport")
        self.c_items_layout = QVBoxLayout(self.c_widget)
        self.c_items_layout.setContentsMargins(0, 0, 0, 0)
        self.c_items_layout.setSpacing(10)

        # Empty state placeholder
        self.empty_state_frame = QFrame()
        empty_layout = QVBoxLayout(self.empty_state_frame)
        empty_layout.setAlignment(Qt.AlignmentFlag.AlignCenter)
        empty_layout.setSpacing(8)

        empty_img_label = QLabel()
        empty_pix = QPixmap(str(get_asset_path("empty_state_log.png")))
        if not empty_pix.isNull():
            empty_img_label.setPixmap(
                empty_pix.scaled(130, 130, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
            )
        empty_layout.addWidget(empty_img_label, alignment=Qt.AlignmentFlag.AlignCenter)

        empty_text = QLabel("Listening for spoken English. Grammar corrections and native phrasing upgrades will pin here.")
        empty_text.setObjectName("MutedText")
        empty_text.setStyleSheet(f"text-align: center; font-family: {FONT_UI}; font-size: 11px;")
        empty_text.setWordWrap(True)
        empty_layout.addWidget(empty_text, alignment=Qt.AlignmentFlag.AlignCenter)

        self.c_items_layout.addWidget(self.empty_state_frame)
        self.c_items_layout.addStretch()
        self.c_scroll.setWidget(self.c_widget)

        right_layout.addWidget(self.c_scroll, stretch=1)
        splitter.addWidget(right_widget)

        splitter.setSizes([640, 360])  # ~65% / 35% ratio
        main_layout.addWidget(splitter, stretch=1)

    def _connect_signals(self) -> None:
        bridge.audio_level_updated.connect(self.waveform.update_level)
        bridge.transcript_received.connect(self.add_transcript)
        bridge.coaching_received.connect(self.add_coaching)
        bridge.status_changed.connect(self.set_paused)

    def set_paused(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        self.waveform.set_paused(is_paused)
        self.header_bar.set_status(is_paused)

    def add_transcript(self, segment: TranscriptSegment) -> None:
        """Insert a new TimelineRowCard at Index 0 (top) under TODAY."""
        if self._latest_card is not None:
            self._latest_card.set_latest(False)

        card = TimelineRowCard(segment, is_latest=True)
        self._latest_card = card
        self._cards_by_id[segment.utterance_id] = card
        self._all_cards.append(card)

        # Update header metric pills in real time
        word_count = len(segment.text.split())
        self.header_bar.add_words(word_count)
        self.header_bar.update_latency(segment.inference_latency_ms)

        # Insert at Index 0 (newest at top)
        self.t_items_layout.insertWidget(0, card)
        self.t_scroll.verticalScrollBar().setValue(0)

    def add_coaching(self, feedback: CoachFeedback) -> None:
        """Attach incoming coach feedback to matching timeline row and pinned feed."""
        matching_card = self._cards_by_id.get(feedback.utterance_id) if feedback.utterance_id else self._latest_card
        if matching_card is not None:
            matching_card.attach_feedback(feedback)

        if not feedback.has_error:
            return

        if self.empty_state_frame.isVisible():
            self.empty_state_frame.hide()

        timestamp_str = datetime.now().strftime("%I:%M %p")
        card = CorrectionCard(feedback, timestamp_str=timestamp_str)
        self.c_items_layout.insertWidget(0, card)
        self.c_scroll.verticalScrollBar().setValue(0)

    def _filter_utterances(self, query: str) -> None:
        """Filter displayed timeline rows based on user search query."""
        q = query.strip().lower()
        for card in self._all_cards:
            if not q or q in card.segment.text.lower():
                card.show()
            else:
                card.hide()
