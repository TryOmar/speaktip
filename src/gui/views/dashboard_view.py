"""
Dashboard View — Live Single-Column Command Center
===================================================
Speechify & Whisper Flow inspired unified single-column activity dashboard:
- HeaderMetricsBar with user greeting and live metric capsules (48px).
- HeroBannerCard highlighting global hotkeys and stealth HUD CTA (88px).
- Sleek AudioMeterBar with VAD status and 60-FPS waveform (38px).
- Single-Column Date-Grouped Timeline Feed ("TODAY") with filter pills
  ([All Utterances] | [Corrections Only]), search bar, and clear action.
- Corrections expand inline inside utterance cards with zero duplication.
Strictly zero emojis.
"""

from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QButtonGroup,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPushButton,
    QScrollArea,
    QVBoxLayout,
    QWidget,
)

from src.contracts import CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    TEXT_MUTED,
    get_icon,
)
from src.gui.widgets.header_metrics_bar import HeaderMetricsBar
from src.gui.widgets.hero_banner_card import HeroBannerCard
from src.gui.widgets.timeline_row_card import TimelineRowCard
from src.gui.widgets.waveform_meter import WaveformMeterWidget


class DashboardView(QWidget):
    """View 1: Speechify & Whisper Flow single-column live activity dashboard."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("DashboardView")

        self._is_paused = False
        self._cards_by_id: dict[str, TimelineRowCard] = {}
        self._latest_card: TimelineRowCard | None = None
        self._all_cards: list[TimelineRowCard] = []
        self._filter_mode: str = "all"  # "all" or "corrections"

        self._init_ui()
        self._connect_signals()

    def _init_ui(self) -> None:
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(28, 20, 28, 20)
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

        # ── 4. Timeline Header Row with Filters & Search (34px) ──
        date_bar = QHBoxLayout()
        date_bar.setContentsMargins(2, 4, 2, 4)
        date_bar.setSpacing(10)

        lbl_date_section = QLabel("TODAY — ACTIVITY TIMELINE")
        lbl_date_section.setObjectName("SectionHeader")
        date_bar.addWidget(lbl_date_section)

        date_bar.addStretch()

        # Filter Pills: [All Utterances] | [Corrections Only]
        self.filter_group = QButtonGroup(self)
        self.filter_group.setExclusive(True)

        self.btn_filter_all = QPushButton("All Utterances")
        self.btn_filter_all.setObjectName("SecondaryButton")
        self.btn_filter_all.setCheckable(True)
        self.btn_filter_all.setChecked(True)
        self.btn_filter_all.setFixedHeight(30)
        self.btn_filter_all.clicked.connect(lambda: self._set_filter_mode("all"))
        self.filter_group.addButton(self.btn_filter_all)
        date_bar.addWidget(self.btn_filter_all)

        self.btn_filter_corrections = QPushButton("Corrections Only")
        self.btn_filter_corrections.setObjectName("SecondaryButton")
        self.btn_filter_corrections.setCheckable(True)
        self.btn_filter_corrections.setFixedHeight(30)
        self.btn_filter_corrections.clicked.connect(lambda: self._set_filter_mode("corrections"))
        self.filter_group.addButton(self.btn_filter_corrections)
        date_bar.addWidget(self.btn_filter_corrections)

        # Search box
        self.search_filter = QLineEdit()
        self.search_filter.setObjectName("SearchInput")
        self.search_filter.setPlaceholderText("Filter utterances...")
        self.search_filter.setFixedWidth(220)
        self.search_filter.setFixedHeight(30)
        self.search_filter.textChanged.connect(self._apply_filters)
        date_bar.addWidget(self.search_filter)

        # Clear feed button
        self.btn_clear_feed = QPushButton("Clear")
        self.btn_clear_feed.setObjectName("SecondaryButton")
        self.btn_clear_feed.setFixedHeight(30)
        self.btn_clear_feed.setIcon(get_icon("fa5s.trash-alt", TEXT_MUTED, scale_factor=0.8))
        self.btn_clear_feed.clicked.connect(self.clear_feed)
        date_bar.addWidget(self.btn_clear_feed)

        main_layout.addLayout(date_bar)

        # ── 5. Full-Width Borderless Scrollable Activity Feed ──
        self.t_scroll = QScrollArea()
        self.t_scroll.setWidgetResizable(True)
        self.t_scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.t_scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.t_scroll.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)

        self.t_widget = QWidget()
        self.t_widget.setObjectName("ScrollViewport")
        self.t_items_layout = QVBoxLayout(self.t_widget)
        self.t_items_layout.setContentsMargins(0, 0, 0, 0)
        self.t_items_layout.setSpacing(10)
        self.t_items_layout.addStretch(1)
        self.t_scroll.setWidget(self.t_widget)

        main_layout.addWidget(self.t_scroll, stretch=1)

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
        self._apply_filters()

    def add_coaching(self, feedback: CoachFeedback) -> None:
        """Attach incoming coach feedback to matching timeline row."""
        matching_card = self._cards_by_id.get(feedback.utterance_id) if feedback.utterance_id else self._latest_card
        if matching_card is not None:
            matching_card.attach_feedback(feedback)
            self._apply_filters()

    def _set_filter_mode(self, mode: str) -> None:
        self._filter_mode = mode
        self._apply_filters()

    def _apply_filters(self) -> None:
        """Apply active filter pill and search query to all cards."""
        query = self.search_filter.text().strip().lower()
        for card in self._all_cards:
            match_search = not query or query in card.segment.text.lower()
            if self._filter_mode == "corrections":
                has_err = bool(card.feedback and card.feedback.has_error)
                card.setVisible(match_search and has_err)
            else:
                card.setVisible(match_search)

    def clear_feed(self) -> None:
        """Remove all timeline cards and reset feed state."""
        for card in self._all_cards:
            self.t_items_layout.removeWidget(card)
            card.deleteLater()
        self._all_cards.clear()
        self._cards_by_id.clear()
        self._latest_card = None

    def refresh_theme(self) -> None:
        """Re-apply dynamic theme tokens to all active timeline cards and child widgets."""
        if hasattr(self, "hero_banner") and hasattr(self.hero_banner, "refresh_theme"):
            self.hero_banner.refresh_theme()
        if hasattr(self, "waveform") and hasattr(self.waveform, "update"):
            self.waveform.update()
        for card in self._all_cards:
            if hasattr(card, "refresh_theme"):
                card.refresh_theme()
