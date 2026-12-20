"""
Dashboard View — Live Activity Command Center
==============================================
Speechify & Whisper Flow inspired unified single-column activity dashboard:
- HeaderMetricsBar with user greeting and live metric capsules (48px).
- Studio Soundwave Monitor paired above single chronological timeline.
- Segmented filter controls with 32px fixed height and crisp anti-ghosting typography.
- Single unified vertical timeline under "TODAY — ACTIVITY TIMELINE":
  * [YOU - MIC]: Elevated Hero Spotlight Card (right track, 48px left indent, 15px SemiBold text).
  * [DISCORD / SPEAKER]: Minimalist Compact Context Strip (left track, 48px right indent, 13px muted slate text).
- Smart auto-merging of consecutive short utterances on speaker loopback (within 5 seconds).
- Expandable Coach Insight diff drawers for both speech tracks.
- Strictly zero emojis. Full theme parity across Obsidian Dark & Whisper Light.
"""

from __future__ import annotations

import re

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
    FONT_MONO,
    FONT_UI,
    TEXT_MUTED,
    get_icon,
    theme_manager,
)
from src.gui.widgets.header_metrics_bar import HeaderMetricsBar
from src.gui.widgets.hero_banner_card import HeroBannerCard
from src.gui.widgets.timeline_row_card import TimelineRowCard, has_arabic
from src.gui.widgets.waveform_meter import WaveformMeterWidget


class DashboardView(QWidget):
    """View 1: Single-list live activity dashboard with asymmetric visual hierarchy."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("DashboardView")

        self._is_paused = False
        self._cards_by_id: dict[str, TimelineRowCard] = {}
        self._latest_card: TimelineRowCard | None = None
        self._latest_you_card: TimelineRowCard | None = None
        self._latest_spk_card: TimelineRowCard | None = None
        self._all_cards: list[TimelineRowCard] = []
        self._you_cards: list[TimelineRowCard] = []
        self._spk_cards: list[TimelineRowCard] = []
        self._filter_mode: str = "all"  # "all" or "corrections"
        self._filter_track: str = "all"  # "all", "you", or "discord"

        self._init_ui()
        self._connect_signals()
        self._load_initial_config()

    def _load_initial_config(self) -> None:
        """Initialize mode pill and soundwave state from config.yaml on startup."""
        try:
            from pathlib import Path
            import yaml
            cfg_path = Path(__file__).resolve().parent.parent.parent.parent / "config.yaml"
            if cfg_path.exists():
                with open(cfg_path, "r", encoding="utf-8") as f:
                    cfg = yaml.safe_load(f) or {}
                self._on_config_updated(cfg)
        except Exception:
            pass

    def _init_ui(self) -> None:
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(28, 20, 28, 20)
        main_layout.setSpacing(14)

        # ── 1. Top Header Metrics Bar (48px) ──
        self.header_bar = HeaderMetricsBar(self)
        main_layout.addWidget(self.header_bar)

        # HeroBannerCard retained hidden to eliminate clutter and save prime vertical space
        self.hero_banner = HeroBannerCard(self)
        self.hero_banner.hide()

        # ── 2. Studio Soundwave Monitor ──
        self.waveform = WaveformMeterWidget(self)
        main_layout.addWidget(self.waveform)
        main_layout.addSpacing(16)

        # ── 3. Timeline Header Row with Filters & Search (32px) ──
        date_bar = QHBoxLayout()
        date_bar.setContentsMargins(2, 4, 2, 4)
        date_bar.setSpacing(10)

        lbl_date_section = QLabel("TODAY — ACTIVITY TIMELINE")
        lbl_date_section.setObjectName("SectionHeader")
        date_bar.addWidget(lbl_date_section)

        # Backward compatibility counter labels
        self.lbl_count_you = QLabel("0 utterances")
        self.lbl_count_you.hide()
        self.lbl_count_spk = QLabel("0 utterances")
        self.lbl_count_spk.hide()

        date_bar.addStretch()

        # Filter Pills: [All Utterances] | [Corrections Only]
        self.filter_group = QButtonGroup(self)
        self.filter_group.setExclusive(True)

        self.btn_filter_all = QPushButton("All Utterances")
        self.btn_filter_all.setObjectName("TimelineFilterBtn")
        self.btn_filter_all.setCheckable(True)
        self.btn_filter_all.setChecked(True)
        self.btn_filter_all.setFixedHeight(32)
        self.btn_filter_all.clicked.connect(lambda: self._set_filter_mode("all"))
        self.filter_group.addButton(self.btn_filter_all)
        date_bar.addWidget(self.btn_filter_all)

        self.btn_filter_corrections = QPushButton("Corrections Only")
        self.btn_filter_corrections.setObjectName("TimelineFilterBtn")
        self.btn_filter_corrections.setCheckable(True)
        self.btn_filter_corrections.setFixedHeight(32)
        self.btn_filter_corrections.clicked.connect(lambda: self._set_filter_mode("corrections"))
        self.filter_group.addButton(self.btn_filter_corrections)
        date_bar.addWidget(self.btn_filter_corrections)

        # Track Scope Pills: [Both Tracks] | [You Only] | [Speaker Only]
        self.track_group = QButtonGroup(self)
        self.track_group.setExclusive(True)

        self.btn_track_all = QPushButton("Both Tracks")
        self.btn_track_all.setObjectName("TimelineFilterBtn")
        self.btn_track_all.setCheckable(True)
        self.btn_track_all.setChecked(True)
        self.btn_track_all.setFixedHeight(32)
        self.btn_track_all.clicked.connect(lambda: self._set_track_filter("all"))
        self.track_group.addButton(self.btn_track_all)
        date_bar.addWidget(self.btn_track_all)

        self.btn_track_you = QPushButton("You Only")
        self.btn_track_you.setObjectName("TimelineFilterBtn")
        self.btn_track_you.setCheckable(True)
        self.btn_track_you.setFixedHeight(32)
        self.btn_track_you.clicked.connect(lambda: self._set_track_filter("you"))
        self.track_group.addButton(self.btn_track_you)
        date_bar.addWidget(self.btn_track_you)

        self.btn_track_discord = QPushButton("Speaker Only")
        self.btn_track_discord.setObjectName("TimelineFilterBtn")
        self.btn_track_discord.setCheckable(True)
        self.btn_track_discord.setFixedHeight(32)
        self.btn_track_discord.clicked.connect(lambda: self._set_track_filter("discord"))
        self.track_group.addButton(self.btn_track_discord)
        date_bar.addWidget(self.btn_track_discord)

        # Search box
        self.search_filter = QLineEdit()
        self.search_filter.setObjectName("SearchInput")
        self.search_filter.setPlaceholderText("Filter utterances...")
        self.search_filter.setFixedWidth(220)
        self.search_filter.setFixedHeight(32)
        self.search_filter.textChanged.connect(self._apply_filters)
        date_bar.addWidget(self.search_filter)

        # Clear feed button (Clears all feeds)
        self.btn_clear_feed = QPushButton("Clear")
        self.btn_clear_feed.setObjectName("SecondaryButton")
        self.btn_clear_feed.setFixedHeight(32)
        self.btn_clear_feed.setIcon(get_icon("fa5s.trash-alt", TEXT_MUTED, scale_factor=0.8))
        self.btn_clear_feed.clicked.connect(self.clear_feed)
        date_bar.addWidget(self.btn_clear_feed)

        main_layout.addLayout(date_bar)

        # ── 4. Single Unified Borderless Scrollable Activity Feed ──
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

        # Apply consistent 32px styling and active highlight
        init_dark = theme_manager.current_mode == "dark" if hasattr(theme_manager, "current_mode") else True
        self._apply_filter_button_styles(init_dark)

    def _connect_signals(self) -> None:
        bridge.audio_level_updated.connect(self.waveform.update_level)
        bridge.dual_audio_level_updated.connect(self.waveform.update_sample)
        bridge.transcript_received.connect(self.add_transcript)
        bridge.coaching_received.connect(self.add_coaching)
        bridge.status_changed.connect(self.set_paused)
        bridge.partial_transcript_ready.connect(self.waveform.set_partial_transcript)
        bridge.config_updated.connect(self._on_config_updated)

    def _on_config_updated(self, cfg: dict) -> None:
        """Propagate updated config to soundwave monitor and top header pills."""
        if hasattr(self.waveform, "set_config"):
            self.waveform.set_config(cfg)
        if hasattr(self.header_bar, "update_config"):
            self.header_bar.update_config(cfg)

    def set_paused(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        self.waveform.set_paused(is_paused)
        self.header_bar.set_status(is_paused)

    def add_transcript(self, segment: TranscriptSegment) -> None:
        """Insert transcript into single chronological timeline with smart auto-merge for speaker."""
        # Skip Arabic ("ar") utterances from the activity timeline feed
        lang = (getattr(segment, "detected_language", "") or "").lower().strip()
        if lang == "ar":
            return
        text = (getattr(segment, "text", "") or "").strip()
        if has_arabic(text) and len(re.findall(r"[a-zA-Z]{2,}", text)) < 2:
            return

        track = getattr(segment, "track", "you")
        speaker_label = getattr(segment, "speaker_label", "YOU")
        is_spk = (track == "discord" or str(speaker_label).upper() not in ("YOU", ""))

        if is_spk:
            # Auto-merge consecutive speaker utterances within 5 seconds if no YOU speech in between
            if self._latest_card is not None and self._latest_card is self._latest_spk_card:
                try:
                    dt = abs((segment.timestamp - self._latest_spk_card.segment.timestamp).total_seconds())
                except Exception:
                    dt = 999.0

                has_coaching = bool(self._latest_spk_card.feedback and self._latest_spk_card.feedback.has_error)
                if dt <= 5.0 and not has_coaching:
                    self._latest_spk_card.append_utterance(segment)
                    self._cards_by_id[segment.utterance_id] = self._latest_spk_card
                    self.header_bar.add_words(len(segment.text.split()))
                    self.header_bar.update_latency(segment.inference_latency_ms)
                    self._update_counts()
                    self._apply_filters()
                    return

            if self._latest_card is not None:
                self._latest_card.set_latest(False)
            if self._latest_spk_card is not None:
                self._latest_spk_card.set_latest(False)

            card = TimelineRowCard(segment, is_latest=True)
            self._latest_spk_card = card
            self._latest_card = card
            self._spk_cards.append(card)
            self._cards_by_id[segment.utterance_id] = card
            self._all_cards.append(card)

            self.t_items_layout.insertWidget(0, card)
            self.t_scroll.verticalScrollBar().setValue(0)
        else:
            if self._latest_card is not None:
                self._latest_card.set_latest(False)
            if self._latest_you_card is not None:
                self._latest_you_card.set_latest(False)

            card = TimelineRowCard(segment, is_latest=True)
            self._latest_you_card = card
            self._latest_card = card
            self._you_cards.append(card)
            self._cards_by_id[segment.utterance_id] = card
            self._all_cards.append(card)

            self.t_items_layout.insertWidget(0, card)
            self.t_scroll.verticalScrollBar().setValue(0)

        # Real-time metrics
        self.header_bar.add_words(len(segment.text.split()))
        self.header_bar.update_latency(segment.inference_latency_ms)
        self._update_counts()
        self._apply_filters()

    def add_coaching(self, feedback: CoachFeedback) -> None:
        """Attach incoming coach feedback to matching timeline row across the feed."""
        matching_card = None
        if feedback.utterance_id and feedback.utterance_id in self._cards_by_id:
            matching_card = self._cards_by_id[feedback.utterance_id]
        elif getattr(feedback, "track", None) == "discord":
            matching_card = self._latest_spk_card
        else:
            matching_card = self._latest_you_card or self._latest_card or self._latest_spk_card

        if matching_card is not None:
            matching_card.attach_feedback(feedback)
            self._apply_filters()

    def _set_filter_mode(self, mode: str) -> None:
        self._filter_mode = mode
        self._apply_filters()

    def _set_track_filter(self, track: str) -> None:
        self._filter_track = track
        if hasattr(self.waveform, "set_track_filter"):
            self.waveform.set_track_filter(track)
        self._apply_filters()

    def _apply_filters(self) -> None:
        """Apply active filter pill, track filter, and search query to all cards in single timeline."""
        query = self.search_filter.text().strip().lower()
        for card in self._all_cards:
            match_search = not query or query in card.segment.text.lower()

            card_track = getattr(card.segment, "track", "you")
            speaker_label = getattr(card.segment, "speaker_label", "YOU")
            is_spk = (card_track == "discord" or str(speaker_label).upper() not in ("YOU", ""))

            match_track = True
            if self._filter_track == "you":
                match_track = not is_spk
            elif self._filter_track == "discord":
                match_track = is_spk

            if self._filter_mode == "corrections":
                has_err = bool(card.feedback and card.feedback.has_error)
                card.setVisible(match_search and match_track and has_err)
            else:
                card.setVisible(match_search and match_track)

        self._update_counts()

    def _update_counts(self) -> None:
        """Update utterance count badges."""
        visible_you = sum(1 for c in self._you_cards if not c.isHidden())
        visible_spk = sum(1 for c in self._spk_cards if not c.isHidden())
        self.lbl_count_you.setText(f"{visible_you} utterance{'s' if visible_you != 1 else ''}")
        self.lbl_count_spk.setText(f"{visible_spk} utterance{'s' if visible_spk != 1 else ''}")

    def clear_you_feed(self) -> None:
        """Clear only the YOU microphone items from the timeline."""
        for card in list(self._you_cards):
            self.t_items_layout.removeWidget(card)
            for uid, c in list(self._cards_by_id.items()):
                if c is card:
                    self._cards_by_id.pop(uid, None)
            if card in self._all_cards:
                self._all_cards.remove(card)
            card.deleteLater()
        self._you_cards.clear()
        self._latest_you_card = None
        if self._latest_card in self._you_cards:
            self._latest_card = None
        self._update_counts()

    def clear_spk_feed(self) -> None:
        """Clear only the SPEAKER loopback items from the timeline."""
        for card in list(self._spk_cards):
            self.t_items_layout.removeWidget(card)
            for uid, c in list(self._cards_by_id.items()):
                if c is card:
                    self._cards_by_id.pop(uid, None)
            if card in self._all_cards:
                self._all_cards.remove(card)
            card.deleteLater()
        self._spk_cards.clear()
        self._latest_spk_card = None
        if self._latest_card in self._spk_cards:
            self._latest_card = None
        self._update_counts()

    def clear_feed(self) -> None:
        """Remove all timeline cards across both tracks and reset feed state."""
        for card in list(self._all_cards):
            self.t_items_layout.removeWidget(card)
            card.deleteLater()
        self._all_cards.clear()
        self._you_cards.clear()
        self._spk_cards.clear()
        self._cards_by_id.clear()
        self._latest_card = None
        self._latest_you_card = None
        self._latest_spk_card = None
        self._update_counts()

    def _apply_filter_button_styles(self, is_dark: bool) -> None:
        """Apply clean 32px styling and active highlights without font or text ghosting."""
        if is_dark:
            unselected_bg = "#172033"
            unselected_text = "#94A3B8"
            unselected_border = "#1E293B"
            hover_bg = "#1E293B"
            hover_text = "#F8FAFC"
        else:
            unselected_bg = "#F1F5F9"
            unselected_text = "#475569"
            unselected_border = "#E2E8F0"
            hover_bg = "#E2E8F0"
            hover_text = "#0F172A"

        btn_style = (
            f"QPushButton#TimelineFilterBtn {{"
            f"  min-height: 32px;"
            f"  max-height: 32px;"
            f"  padding: 0 14px;"
            f"  border-radius: 6px;"
            f"  font-size: 12px;"
            f"  font-weight: 600;"
            f"  outline: none;"
            f"  background-color: {unselected_bg};"
            f"  color: {unselected_text};"
            f"  border: 1px solid {unselected_border};"
            f"}}"
            f"QPushButton#TimelineFilterBtn:hover {{"
            f"  background-color: {hover_bg};"
            f"  color: {hover_text};"
            f"}}"
            f"QPushButton#TimelineFilterBtn:checked {{"
            f"  background-color: #8B5CF6;"
            f"  color: #FFFFFF;"
            f"  border: 1px solid #7C3AED;"
            f"}}"
            f"QPushButton#TimelineFilterBtn:checked:hover {{"
            f"  background-color: #7C3AED;"
            f"  color: #FFFFFF;"
            f"  border: 1px solid #7C3AED;"
            f"}}"
        )
        for btn in (
            self.btn_filter_all,
            self.btn_filter_corrections,
            self.btn_track_all,
            self.btn_track_you,
            self.btn_track_discord,
        ):
            btn.setFixedHeight(32)
            btn.setStyleSheet(btn_style)

    def set_theme(self, is_dark: bool) -> None:
        if hasattr(theme_manager, "current_mode"):
            theme_manager.current_mode = "dark" if is_dark else "light"
        if hasattr(self.waveform, "set_theme"):
            self.waveform.set_theme(is_dark)
        if hasattr(self.waveform, "refresh_theme"):
            self.waveform.refresh_theme()
        self.refresh_theme()

    def refresh_theme(self) -> None:
        """Re-apply dynamic theme tokens to all active timeline cards and child widgets."""
        is_dark = theme_manager.current_mode == "dark" if hasattr(theme_manager, "current_mode") else True
        if hasattr(self.waveform, "set_theme"):
            self.waveform.set_theme(is_dark)
        if hasattr(self.waveform, "refresh_theme"):
            self.waveform.refresh_theme()
        if hasattr(self, "hero_banner") and hasattr(self.hero_banner, "refresh_theme"):
            self.hero_banner.refresh_theme()
        if hasattr(self, "waveform") and hasattr(self.waveform, "update"):
            self.waveform.update()
        self._apply_filter_button_styles(is_dark)
        for card in self._all_cards:
            if hasattr(card, "refresh_theme"):
                card.refresh_theme()
