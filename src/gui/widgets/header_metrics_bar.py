"""
Header Metrics Bar Widget
=========================
Speechify & Whisper Flow inspired top header featuring personal greeting,
live VAD status dot, and 3 uniform 32px-height capsule pills (Flow, Words, Latency).
Strictly zero emojis.
"""

from __future__ import annotations

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QWidget,
)

from src.gui.theme import (
    ACCENT_PRIMARY,
    FONT_MONO,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    get_icon,
)


class HeaderMetricsBar(QFrame):
    """Top application header bar with user greeting and live metric capsules."""

    hud_toggle_requested = Signal()

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("HeaderMetricsBar")
        self.setFixedHeight(48)

        self._word_count: int = 0
        self._flow_score: float = 96.4
        self._latency_ms: float = 0.0
        self._is_paused: bool = False

        self._init_ui()

    def _init_ui(self) -> None:
        layout = QHBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 8)
        layout.setSpacing(12)

        # ── Left: Welcome Greeting & Live Status Indicator ──
        left_box = QHBoxLayout()
        left_box.setSpacing(10)

        self.status_dot = QLabel()
        self.status_dot.setFixedSize(8, 8)
        self.status_dot.setStyleSheet(
            f"background-color: {STATUS_ACTIVE}; border-radius: 4px;"
        )
        left_box.addWidget(self.status_dot, alignment=Qt.AlignmentFlag.AlignVCenter)

        self.lbl_greeting = QLabel("Welcome back, Speaker")
        self.lbl_greeting.setObjectName("PageGreeting")
        left_box.addWidget(self.lbl_greeting, alignment=Qt.AlignmentFlag.AlignVCenter)

        layout.addLayout(left_box)
        layout.addStretch()

        # ── Right: 3 Uniform 32px Capsule Pills (Vector Icons, Zero Emojis) ──
        # 1. Flow Score Pill
        self.pill_flow = QFrame()
        self.pill_flow.setObjectName("MetricPill")
        self.pill_flow.setFixedHeight(32)
        pill_flow_lay = QHBoxLayout(self.pill_flow)
        pill_flow_lay.setContentsMargins(12, 0, 12, 0)
        pill_flow_lay.setSpacing(6)

        icon_flow = QLabel()
        icon_flow.setPixmap(get_icon("fa5s.check-circle", color=STATUS_ACTIVE, scale_factor=0.85).pixmap(14, 14))
        pill_flow_lay.addWidget(icon_flow)

        self.lbl_flow = QLabel("FLOW SCORE  96.4%")
        self.lbl_flow.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600;")
        pill_flow_lay.addWidget(self.lbl_flow)
        layout.addWidget(self.pill_flow)

        # 2. Words Today Pill
        self.pill_words = QFrame()
        self.pill_words.setObjectName("MetricPill")
        self.pill_words.setFixedHeight(32)
        pill_words_lay = QHBoxLayout(self.pill_words)
        pill_words_lay.setContentsMargins(12, 0, 12, 0)
        pill_words_lay.setSpacing(6)

        icon_words = QLabel()
        icon_words.setPixmap(get_icon("fa5s.align-left", color=ACCENT_PRIMARY, scale_factor=0.85).pixmap(14, 14))
        pill_words_lay.addWidget(icon_words)

        self.lbl_words = QLabel("WORDS TODAY  0")
        self.lbl_words.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600;")
        pill_words_lay.addWidget(self.lbl_words)
        layout.addWidget(self.pill_words)

        # 3. STT Inference Latency Pill
        self.pill_lat = QFrame()
        self.pill_lat.setObjectName("MetricPill")
        self.pill_lat.setFixedHeight(32)
        pill_lat_lay = QHBoxLayout(self.pill_lat)
        pill_lat_lay.setContentsMargins(12, 0, 12, 0)
        pill_lat_lay.setSpacing(6)

        icon_lat = QLabel()
        icon_lat.setPixmap(get_icon("fa5s.bolt", color=STATUS_PAUSED, scale_factor=0.85).pixmap(14, 14))
        pill_lat_lay.addWidget(icon_lat)

        self.lbl_latency = QLabel("INFERENCE  -- ms")
        self.lbl_latency.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600;")
        pill_lat_lay.addWidget(self.lbl_latency)
        layout.addWidget(self.pill_lat)
        self.pill_latency = self.pill_lat  # Backward compatibility alias

        # 4. Coaching Mode Pill
        self.pill_mode = QFrame()
        self.pill_mode.setObjectName("MetricPill")
        self.pill_mode.setFixedHeight(32)
        pill_mode_lay = QHBoxLayout(self.pill_mode)
        pill_mode_lay.setContentsMargins(10, 0, 10, 0)
        pill_mode_lay.setSpacing(6)

        self.icon_mode = QLabel()
        self.icon_mode.setPixmap(get_icon("fa5s.user-shield", color="#8B5CF6", scale_factor=0.85).pixmap(14, 14))
        pill_mode_lay.addWidget(self.icon_mode)

        self.lbl_mode = QLabel("MODE: COACH MY VOICE")
        self.lbl_mode.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600; color: #8B5CF6;")
        pill_mode_lay.addWidget(self.lbl_mode)
        layout.addWidget(self.pill_mode)

        # 5. AEC Echo Cancellation Pill
        self.pill_aec = QFrame()
        self.pill_aec.setObjectName("MetricPill")
        self.pill_aec.setFixedHeight(32)
        pill_aec_lay = QHBoxLayout(self.pill_aec)
        pill_aec_lay.setContentsMargins(10, 0, 10, 0)
        pill_aec_lay.setSpacing(6)

        self.icon_aec = QLabel()
        self.icon_aec.setPixmap(get_icon("fa5s.shield-alt", color=STATUS_ACTIVE, scale_factor=0.85).pixmap(14, 14))
        pill_aec_lay.addWidget(self.icon_aec)

        self.lbl_aec = QLabel("AEC: ON")
        self.lbl_aec.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600; color: {STATUS_ACTIVE};")
        pill_aec_lay.addWidget(self.lbl_aec)
        layout.addWidget(self.pill_aec)

    def set_status(self, is_paused: bool) -> None:
        """Update active status indicator dot."""
        self._is_paused = is_paused
        col = STATUS_PAUSED if is_paused else STATUS_ACTIVE
        self.status_dot.setStyleSheet(
            f"background-color: {col}; border-radius: 4px;"
        )

    def update_word_count(self, count: int) -> None:
        """Increment or update spoken word count."""
        self._word_count = count
        self.lbl_words.setText(f"WORDS TODAY  {self._word_count:,}")

    def add_words(self, delta: int) -> None:
        """Add to today's cumulative word count."""
        self.update_word_count(self._word_count + delta)

    def update_latency(self, ms: float) -> None:
        """Update live STT inference latency reading."""
        self._latency_ms = ms
        if ms > 0:
            self.lbl_latency.setText(f"INFERENCE  {ms:.0f} ms")
        else:
            self.lbl_latency.setText("INFERENCE  -- ms")

    def update_flow_score(self, score: float) -> None:
        """Update rolling clean utterance fluency ratio."""
        self._flow_score = score
        self.lbl_flow.setText(f"FLOW SCORE  {score:.1f}%")

    def update_coaching_mode(self, mode: str) -> None:
        """Update active coaching mode readout and icon."""
        mode_lower = (mode or "").lower()
        if "both" in mode_lower:
            text = "MODE: COACH BOTH"
            color = "#06B6D4"
            icon = "fa5s.user-friends"
        elif "mic_only" in mode_lower or "off" in mode_lower:
            text = "MODE: MIC ONLY"
            color = "#F59E0B"
            icon = "fa5s.microphone"
        else:
            text = "MODE: COACH MY VOICE"
            color = "#8B5CF6"
            icon = "fa5s.user-shield"

        self.lbl_mode.setText(text)
        self.lbl_mode.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600; color: {color};")
        self.icon_mode.setPixmap(get_icon(icon, color=color, scale_factor=0.85).pixmap(14, 14))

    def update_aec_status(self, enabled: bool) -> None:
        """Update AEC echo cancellation active indicator."""
        if enabled:
            self.lbl_aec.setText("AEC: ON")
            self.lbl_aec.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600; color: {STATUS_ACTIVE};")
            self.icon_aec.setPixmap(get_icon("fa5s.shield-alt", color=STATUS_ACTIVE, scale_factor=0.85).pixmap(14, 14))
        else:
            self.lbl_aec.setText("AEC: OFF")
            self.lbl_aec.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600; color: #64748B;")
            self.icon_aec.setPixmap(get_icon("fa5s.shield-alt", color="#64748B", scale_factor=0.85).pixmap(14, 14))

    def update_config(self, cfg: dict) -> None:
        """Sync header pills from application configuration dictionary."""
        audio = cfg.get("audio", {})
        if "coaching_mode" in audio:
            self.update_coaching_mode(audio["coaching_mode"])
        elif "coach" in cfg and "coaching_mode" in cfg["coach"]:
            self.update_coaching_mode(cfg["coach"]["coaching_mode"])

        if "enable_aec" in audio:
            self.update_aec_status(bool(audio["enable_aec"]))
