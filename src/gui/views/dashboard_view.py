"""
Dashboard View — Live Command Center
=====================================
Hero banner, real-time waveform visualizer, chronological transcript stream,
and live coaching feedback feed.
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
    QPushButton,
    QScrollArea,
    QSplitter,
    QVBoxLayout,
    QWidget,
)

from src.contracts import CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_asset_path,
    get_icon,
)
from src.gui.widgets.correction_card import CorrectionCard
from src.gui.widgets.waveform_meter import WaveformMeterWidget


class DashboardView(QWidget):
    """View 1: Live monitoring and coaching dashboard."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)

        self._is_paused = False
        self._prev_latest_badge: QLabel | None = None

        # Main Layout
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(18, 16, 18, 16)
        main_layout.setSpacing(14)

        # 1. Header Hero Banner Card
        self.header_card = QFrame()
        self.header_card.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px;"
        )
        header_layout = QHBoxLayout(self.header_card)
        header_layout.setContentsMargins(16, 14, 16, 14)

        # Banner title & status
        info_layout = QVBoxLayout()
        info_layout.setSpacing(6)

        title_row = QHBoxLayout()
        title_row.setSpacing(10)
        app_title = QLabel("AI VOICE TRANSCRIBER & ENGLISH COACH")
        app_title.setStyleSheet("font-size: 15px; font-weight: 700; letter-spacing: 0.5px; color: #F9FAFB;")
        title_row.addWidget(app_title)

        self.status_pill = QLabel("ACTIVE LISTENING")
        self.status_pill.setProperty("class", "statusPillActive")
        title_row.addWidget(self.status_pill)
        title_row.addStretch()
        info_layout.addLayout(title_row)

        # Badges row (hardware, whisper, coach)
        badges_row = QHBoxLayout()
        badges_row.setSpacing(8)

        self.gpu_badge = QLabel("RTX 5060 CUDA")
        self.gpu_badge.setProperty("class", "badgeMuted")
        badges_row.addWidget(self.gpu_badge)

        self.whisper_badge = QLabel("WHISPER: SMALL")
        self.whisper_badge.setProperty("class", "badgeMuted")
        badges_row.addWidget(self.whisper_badge)

        self.coach_badge = QLabel("COACH: GROQ")
        self.coach_badge.setProperty("class", "badgeMuted")
        badges_row.addWidget(self.coach_badge)
        badges_row.addStretch()

        info_layout.addLayout(badges_row)
        header_layout.addLayout(info_layout)
        header_layout.addStretch()

        # Mute / Resume quick toggle button
        self.mute_btn = QPushButton("MUTE (CTRL+ALT+M)")
        self.mute_btn.setProperty("class", "btnSecondary")
        self.mute_btn.setIcon(get_icon("fa5s.microphone-slash", color=STATUS_PAUSED))
        self.mute_btn.clicked.connect(self._toggle_mute_clicked)
        header_layout.addWidget(self.mute_btn)

        main_layout.addWidget(self.header_card)

        # 2. Live Audio Spectrum Waveform Meter
        meter_card = QFrame()
        meter_card.setStyleSheet(f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px; padding: 6px;")
        meter_layout = QVBoxLayout(meter_card)
        meter_layout.setContentsMargins(8, 6, 8, 6)
        meter_layout.setSpacing(4)

        meter_hdr = QHBoxLayout()
        meter_title = QLabel("ACOUSTIC INPUT & VOICE ACTIVITY DETECTOR")
        meter_title.setStyleSheet("color: #9CA3AF; font-size: 11px; font-weight: 600; letter-spacing: 0.5px;")
        meter_hdr.addWidget(meter_title)
        meter_hdr.addStretch()
        meter_layout.addLayout(meter_hdr)

        self.waveform = WaveformMeterWidget(self)
        meter_layout.addWidget(self.waveform)
        main_layout.addWidget(meter_card)

        # 3. Splitter: Transcripts (Left) | Coaching Feed (Right)
        splitter = QSplitter(Qt.Orientation.Horizontal)
        splitter.setStyleSheet("QSplitter::handle { background: #263042; width: 2px; }")

        # Left Container: Transcripts
        transcript_container = QFrame()
        transcript_container.setStyleSheet(f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px;")
        t_layout = QVBoxLayout(transcript_container)
        t_layout.setContentsMargins(14, 12, 14, 12)

        t_header = QHBoxLayout()
        t_title = QLabel("CHRONOLOGICAL TRANSCRIPTS")
        t_title.setStyleSheet("font-size: 12px; font-weight: 700; color: #F9FAFB; letter-spacing: 0.5px;")
        t_header.addWidget(t_title)
        t_header.addStretch()
        t_layout.addLayout(t_header)

        # Transcript scroll area
        self.t_scroll = QScrollArea()
        self.t_scroll.setWidgetResizable(True)
        self.t_widget = QWidget()
        self.t_items_layout = QVBoxLayout(self.t_widget)
        self.t_items_layout.setContentsMargins(0, 0, 0, 0)
        self.t_items_layout.setSpacing(8)
        self.t_items_layout.addStretch()
        self.t_scroll.setWidget(self.t_widget)
        t_layout.addWidget(self.t_scroll)

        splitter.addWidget(transcript_container)

        # Right Container: Coaching Feed
        coach_container = QFrame()
        coach_container.setStyleSheet(f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px;")
        c_layout = QVBoxLayout(coach_container)
        c_layout.setContentsMargins(14, 12, 14, 12)

        c_header = QHBoxLayout()
        c_title = QLabel("REAL-TIME COACHING FEED")
        c_title.setStyleSheet("font-size: 12px; font-weight: 700; color: #F9FAFB; letter-spacing: 0.5px;")
        c_header.addWidget(c_title)
        c_header.addStretch()
        c_layout.addLayout(c_header)

        # Coaching scroll area
        self.c_scroll = QScrollArea()
        self.c_scroll.setWidgetResizable(True)
        self.c_widget = QWidget()
        self.c_items_layout = QVBoxLayout(self.c_widget)
        self.c_items_layout.setContentsMargins(0, 0, 0, 0)
        self.c_items_layout.setSpacing(10)

        # Empty state placeholder
        self.empty_state_frame = QFrame()
        empty_layout = QVBoxLayout(self.empty_state_frame)
        empty_layout.setAlignment(Qt.AlignmentFlag.AlignCenter)
        empty_layout.setSpacing(10)

        empty_img_label = QLabel()
        empty_pix = QPixmap(str(get_asset_path("empty_state_log.png")))
        if not empty_pix.isNull():
            empty_img_label.setPixmap(empty_pix.scaled(180, 180, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation))
        empty_layout.addWidget(empty_img_label, alignment=Qt.AlignmentFlag.AlignCenter)

        empty_text = QLabel("Listening for spoken English. Grammar tips and native phrasing upgrades will appear here in real time.")
        empty_text.setStyleSheet("color: #9CA3AF; font-size: 12px; text-align: center;")
        empty_text.setWordWrap(True)
        empty_layout.addWidget(empty_text, alignment=Qt.AlignmentFlag.AlignCenter)

        self.c_items_layout.addWidget(self.empty_state_frame)
        self.c_items_layout.addStretch()
        self.c_scroll.setWidget(self.c_widget)
        c_layout.addWidget(self.c_scroll)

        splitter.addWidget(coach_container)
        splitter.setSizes([500, 600])

        main_layout.addWidget(splitter, stretch=1)

        # Connect signals from bridge
        bridge.audio_level_updated.connect(self.waveform.update_level)
        bridge.transcript_received.connect(self.add_transcript)
        bridge.coaching_received.connect(self.add_coaching)
        bridge.status_changed.connect(self.set_paused)

    def _toggle_mute_clicked(self) -> None:
        # Toggle status via bridge
        new_state = not self._is_paused
        bridge.status_changed.emit(new_state)

    def set_paused(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        self.waveform.set_paused(is_paused)
        if is_paused:
            self.status_pill.setText("MICROPHONE PAUSED")
            self.status_pill.setProperty("class", "statusPillPaused")
            self.status_pill.setStyleSheet("background-color: rgba(245, 158, 11, 0.15); color: #F59E0B; border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 12px; padding: 4px 10px; font-size: 11px; font-weight: 600;")
            self.mute_btn.setText("RESUME LISTENING")
            self.mute_btn.setIcon(get_icon("fa5s.microphone", color=STATUS_ACTIVE))
        else:
            self.status_pill.setText("ACTIVE LISTENING")
            self.status_pill.setProperty("class", "statusPillActive")
            self.status_pill.setStyleSheet("background-color: rgba(16, 185, 129, 0.15); color: #10B981; border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 12px; padding: 4px 10px; font-size: 11px; font-weight: 600;")
            self.mute_btn.setText("MUTE (CTRL+ALT+M)")
            self.mute_btn.setIcon(get_icon("fa5s.microphone-slash", color=STATUS_PAUSED))

    def add_transcript(self, segment: TranscriptSegment) -> None:
        """Insert a new transcript card at the very top (index 0)."""
        row_frame = QFrame()
        row_frame.setStyleSheet("background: #1F2937; border: 1px solid #263042; border-radius: 6px; padding: 6px 10px;")
        r_layout = QVBoxLayout(row_frame)
        r_layout.setContentsMargins(6, 4, 6, 4)
        r_layout.setSpacing(4)

        # Meta row: Time + [EN]/[AR] + Latency (Color-coded) + [LATEST]
        meta_row = QHBoxLayout()
        meta_row.setSpacing(8)
        time_str = segment.timestamp.strftime("%H:%M:%S")
        time_lbl = QLabel(time_str)
        time_lbl.setStyleSheet("color: #9CA3AF; font-size: 11px; font-family: monospace;")
        meta_row.addWidget(time_lbl)

        lang_tag = f"[{segment.detected_language.upper()}]"
        lang_lbl = QLabel(lang_tag)
        lang_lbl.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-size: 11px; font-weight: 700; font-family: monospace;")
        meta_row.addWidget(lang_lbl)

        # Color-code latency: < 400ms Emerald, 400-900ms Amber, > 900ms Crimson
        lat = segment.inference_latency_ms
        if lat < 400:
            lat_color = STATUS_ACTIVE  # #10B981
        elif lat <= 900:
            lat_color = STATUS_PAUSED  # #F59E0B
        else:
            lat_color = "#EF4444"      # Crimson
        lat_lbl = QLabel(f"{lat:.0f} ms")
        lat_lbl.setStyleSheet(f"color: {lat_color}; font-size: 11px; font-weight: 700; font-family: monospace;")
        meta_row.addWidget(lat_lbl)

        # Hide LATEST badge on previous card
        if self._prev_latest_badge is not None:
            try:
                self._prev_latest_badge.hide()
            except Exception:
                pass

        latest_badge = QLabel("LATEST")
        latest_badge.setStyleSheet(
            "background-color: #3B82F6; color: #FFFFFF; font-size: 9px; font-weight: 800; "
            "padding: 1px 6px; border-radius: 3px; letter-spacing: 0.5px;"
        )
        meta_row.addWidget(latest_badge)
        self._prev_latest_badge = latest_badge

        meta_row.addStretch()
        r_layout.addLayout(meta_row)

        text_lbl = QLabel(segment.text)
        text_lbl.setStyleSheet("color: #F9FAFB; font-size: 13px;")
        text_lbl.setWordWrap(True)
        r_layout.addWidget(text_lbl)

        # Insert at the very top (index 0)
        self.t_items_layout.insertWidget(0, row_frame)
        self.t_scroll.verticalScrollBar().setValue(0)

    def add_coaching(self, feedback: CoachFeedback) -> None:
        """Insert a new coaching card at the very top (index 0)."""
        if not feedback.has_error:
            return

        # Hide empty state once we have our first card
        if self.empty_state_frame.isVisible():
            self.empty_state_frame.hide()

        timestamp_str = datetime.now().strftime("%H:%M:%S")
        card = CorrectionCard(feedback, timestamp_str=timestamp_str)

        # Insert at the very top (index 0)
        self.c_items_layout.insertWidget(0, card)
        self.c_scroll.verticalScrollBar().setValue(0)
