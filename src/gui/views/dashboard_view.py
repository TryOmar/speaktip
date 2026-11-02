"""
Dashboard View — Live Command Center
=====================================
Speechify & Whisper Flow inspired activity dashboard:
- HeaderMetricsBar with user greeting and live metric capsules.
- HeroBannerCard highlighting global hotkeys and stealth HUD CTA.
- Compact 48px WaveformMeterWidget with VAD confidence.
- Date-Grouped Timeline Feed ("TODAY") with 2-column BiDi activity rows.
- Dedicated Pinned Grammar Corrections sidebar.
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
    QPushButton,
    QScrollArea,
    QSplitter,
    QVBoxLayout,
    QWidget,
)

from src.contracts import AITelemetryRecord, CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    FONT_MONO,
    FONT_UI,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_asset_path,
    get_icon,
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

        self._is_paused = False
        self._cards_by_id: dict[str, TimelineRowCard] = {}
        self._latest_card: TimelineRowCard | None = None
        self._all_cards: list[TimelineRowCard] = []

        self._init_ui()
        self._connect_signals()

    def _init_ui(self) -> None:
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(18, 14, 18, 14)
        main_layout.setSpacing(12)

        # ── 1. Top Header Metrics Bar (Speechify & Whisper Flow Header) ──
        self.header_bar = HeaderMetricsBar(self)
        main_layout.addWidget(self.header_bar)

        # ── 2. Whisper Flow Hero Action Banner Card ──
        self.hero_banner = HeroBannerCard(self)
        main_layout.addWidget(self.hero_banner)

        # ── 3. Compact Waveform & VAD Confidence Meter Strip (48px) ──
        meter_card = QFrame()
        meter_card.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; "
            f"border-radius: 8px; padding: 4px;"
        )
        meter_layout = QVBoxLayout(meter_card)
        meter_layout.setContentsMargins(10, 4, 10, 4)
        meter_layout.setSpacing(2)

        meter_hdr = QHBoxLayout()
        meter_title = QLabel("LIVE ACOUSTIC INPUT & VOICE ACTIVITY DETECTOR")
        meter_title.setStyleSheet(
            f"color: {TEXT_MUTED}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700; letter-spacing: 0.6px;"
        )
        meter_hdr.addWidget(meter_title)
        meter_hdr.addStretch()
        meter_layout.addLayout(meter_hdr)

        self.waveform = WaveformMeterWidget(self)
        self.waveform.setFixedHeight(48)
        meter_layout.addWidget(self.waveform)
        main_layout.addWidget(meter_card)

        # ── 4. Date Section Header & Utterance Search Filter ──
        date_bar = QHBoxLayout()
        date_bar.setContentsMargins(4, 2, 4, 2)
        date_bar.setSpacing(10)

        lbl_date_section = QLabel("TODAY")
        lbl_date_section.setStyleSheet(
            f"color: {TEXT_MUTED}; font-family: {FONT_MONO}; font-size: 11px; font-weight: 700; letter-spacing: 1.0px;"
        )
        date_bar.addWidget(lbl_date_section)

        date_bar.addStretch()

        self.search_filter = QLineEdit()
        self.search_filter.setPlaceholderText("Filter utterances...")
        self.search_filter.setFixedWidth(200)
        self.search_filter.setStyleSheet(
            f"QLineEdit {{ background-color: {BG_SURFACE}; color: {TEXT_PRIMARY}; "
            f"border: 1px solid {BORDER_SUBTLE}; border-radius: 6px; padding: 4px 8px; font-size: 11px; }} "
            f"QLineEdit:focus {{ border-color: {ACCENT_PRIMARY}; }}"
        )
        self.search_filter.textChanged.connect(self._filter_utterances)
        date_bar.addWidget(self.search_filter)

        main_layout.addLayout(date_bar)

        # ── 5. Main Splitter: Timeline Feed (Left) | Pinned Corrections (Right) ──
        splitter = QSplitter(Qt.Orientation.Horizontal)
        splitter.setStyleSheet("QSplitter::handle { background: #1E293B; width: 2px; }")

        # Left Container: Speechify Date-Grouped Timeline
        transcript_container = QFrame()
        transcript_container.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px;"
        )
        t_layout = QVBoxLayout(transcript_container)
        t_layout.setContentsMargins(12, 10, 12, 10)
        t_layout.setSpacing(8)

        t_header = QHBoxLayout()
        t_title = QLabel("ACTIVITY TIMELINE STREAM")
        t_title.setStyleSheet(f"font-size: 11px; font-weight: 700; color: {TEXT_PRIMARY}; font-family: {FONT_MONO}; letter-spacing: 0.5px;")
        t_header.addWidget(t_title)
        t_header.addStretch()
        t_layout.addLayout(t_header)

        # Timeline scroll area
        self.t_scroll = QScrollArea()
        self.t_scroll.setWidgetResizable(True)
        self.t_scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.t_widget = QWidget()
        self.t_items_layout = QVBoxLayout(self.t_widget)
        self.t_items_layout.setContentsMargins(0, 0, 0, 0)
        self.t_items_layout.setSpacing(8)
        self.t_items_layout.addStretch()
        self.t_scroll.setWidget(self.t_widget)
        t_layout.addWidget(self.t_scroll)

        splitter.addWidget(transcript_container)

        # Right Container: Pinned Grammar Corrections Feed
        coach_container = QFrame()
        coach_container.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px;"
        )
        c_layout = QVBoxLayout(coach_container)
        c_layout.setContentsMargins(12, 10, 12, 10)
        c_layout.setSpacing(8)

        c_header = QHBoxLayout()
        c_title = QLabel("PINNED GRAMMAR CORRECTIONS")
        c_title.setStyleSheet(f"font-size: 11px; font-weight: 700; color: {TEXT_PRIMARY}; font-family: {FONT_MONO}; letter-spacing: 0.5px;")
        c_header.addWidget(c_title)
        c_header.addStretch()
        c_layout.addLayout(c_header)

        # Coaching scroll area
        self.c_scroll = QScrollArea()
        self.c_scroll.setWidgetResizable(True)
        self.c_scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.c_widget = QWidget()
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
                empty_pix.scaled(140, 140, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
            )
        empty_layout.addWidget(empty_img_label, alignment=Qt.AlignmentFlag.AlignCenter)

        empty_text = QLabel("Listening for spoken English. Grammar corrections and native phrasing upgrades will pin here.")
        empty_text.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 11px; text-align: center; font-family: {FONT_UI};")
        empty_text.setWordWrap(True)
        empty_layout.addWidget(empty_text, alignment=Qt.AlignmentFlag.AlignCenter)

        self.c_items_layout.addWidget(self.empty_state_frame)
        self.c_items_layout.addStretch()
        self.c_scroll.setWidget(self.c_widget)
        c_layout.addWidget(self.c_scroll)

        splitter.addWidget(coach_container)
        splitter.setSizes([620, 360])  # ~65% / 35% ratio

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
