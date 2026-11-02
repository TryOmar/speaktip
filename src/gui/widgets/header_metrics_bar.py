"""
Header Metrics Bar Widget
=========================
Speechify & Whisper Flow inspired top header featuring personal greeting,
live VAD status indicator, and vector-icon metric capsules (Flow, Words, STT Latency).
Strictly zero emojis.
"""

from __future__ import annotations

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from src.gui.theme import (
    ACCENT_PRIMARY,
    FONT_MONO,
    FONT_UI,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
)


class HeaderMetricsBar(QFrame):
    """Top application header bar with user greeting and live metric capsules."""

    hud_toggle_requested = Signal()

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("HeaderMetricsBar")
        self.setFixedHeight(56)

        self._word_count: int = 0
        self._flow_score: float = 96.4
        self._latency_ms: float = 0.0
        self._is_paused: bool = False

        self._init_ui()

    def _init_ui(self) -> None:
        layout = QHBoxLayout(self)
        layout.setContentsMargins(18, 0, 18, 0)
        layout.setSpacing(12)

        # ── Left: Welcome Greeting & Live Status Indicator ──
        left_box = QHBoxLayout()
        left_box.setSpacing(10)

        self.status_dot = QLabel()
        self.status_dot.setFixedSize(9, 9)
        self.status_dot.setStyleSheet(
            f"background-color: {STATUS_ACTIVE}; border-radius: 4px; "
            f"border: 1px solid rgba(16, 185, 129, 0.4);"
        )
        left_box.addWidget(self.status_dot, alignment=Qt.AlignmentFlag.AlignVCenter)

        self.lbl_greeting = QLabel("Welcome back, Speaker")
        self.lbl_greeting.setStyleSheet(
            f"color: {TEXT_PRIMARY}; font-family: {FONT_UI}; font-size: 17px; font-weight: 700;"
        )
        left_box.addWidget(self.lbl_greeting, alignment=Qt.AlignmentFlag.AlignVCenter)

        layout.addLayout(left_box)
        layout.addStretch()

        # ── Right: 4 Capsule Pills (Vector Icons, Zero Emojis) ──
        # 1. Flow Score Pill
        self.pill_flow = QFrame()
        self.pill_flow.setObjectName("MetricPill")
        pill_flow_lay = QHBoxLayout(self.pill_flow)
        pill_flow_lay.setContentsMargins(8, 4, 10, 4)
        pill_flow_lay.setSpacing(6)

        icon_flow = QLabel()
        icon_flow.setPixmap(get_icon("fa5s.check-circle", STATUS_ACTIVE, scale_factor=0.9).pixmap(14, 14))
        pill_flow_lay.addWidget(icon_flow)

        self.lbl_flow = QLabel("FLOW SCORE  96.4%")
        self.lbl_flow.setStyleSheet(f"color: {TEXT_PRIMARY}; font-family: {FONT_MONO}; font-size: 11px; font-weight: 600;")
        pill_flow_lay.addWidget(self.lbl_flow)
        layout.addWidget(self.pill_flow)

        # 2. Words Today Pill
        self.pill_words = QFrame()
        self.pill_words.setObjectName("MetricPill")
        pill_words_lay = QHBoxLayout(self.pill_words)
        pill_words_lay.setContentsMargins(8, 4, 10, 4)
        pill_words_lay.setSpacing(6)

        icon_words = QLabel()
        icon_words.setPixmap(get_icon("fa5s.align-left", ACCENT_PRIMARY, scale_factor=0.9).pixmap(14, 14))
        pill_words_lay.addWidget(icon_words)

        self.lbl_words = QLabel("WORDS TODAY  0")
        self.lbl_words.setStyleSheet(f"color: {TEXT_PRIMARY}; font-family: {FONT_MONO}; font-size: 11px; font-weight: 600;")
        pill_words_lay.addWidget(self.lbl_words)
        layout.addWidget(self.pill_words)

        # 3. STT Inference Latency Pill
        self.pill_lat = QFrame()
        self.pill_lat.setObjectName("MetricPill")
        pill_lat_lay = QHBoxLayout(self.pill_lat)
        pill_lat_lay.setContentsMargins(8, 4, 10, 4)
        pill_lat_lay.setSpacing(6)

        icon_lat = QLabel()
        icon_lat.setPixmap(get_icon("fa5s.bolt", STATUS_PAUSED, scale_factor=0.9).pixmap(14, 14))
        pill_lat_lay.addWidget(icon_lat)

        self.lbl_latency = QLabel("INFERENCE  -- ms")
        self.lbl_latency.setStyleSheet(f"color: {TEXT_PRIMARY}; font-family: {FONT_MONO}; font-size: 11px; font-weight: 600;")
        pill_lat_lay.addWidget(self.lbl_latency)
        layout.addWidget(self.pill_lat)

        # 4. Stealth HUD Action Pill Button
        self.btn_hud = QPushButton("STEALTH HUD (Alt+H)")
        self.btn_hud.setObjectName("MetricPill")
        self.btn_hud.setIcon(get_icon("fa5s.external-link-alt", ACCENT_PRIMARY, scale_factor=0.85))
        self.btn_hud.setStyleSheet(
            f"QPushButton#MetricPill {{ "
            f"  background-color: transparent; "
            f"  color: {TEXT_PRIMARY}; "
            f"  border: 1px solid rgba(99, 102, 241, 0.4); "
            f"  border-radius: 14px; "
            f"  padding: 4px 12px; "
            f"  font-family: {FONT_MONO}; "
            f"  font-size: 11px; "
            f"  font-weight: 700; "
            f"}} "
            f"QPushButton#MetricPill:hover {{ "
            f"  background-color: rgba(99, 102, 241, 0.15); "
            f"  border-color: #38BDF8; "
            f"}}"
        )
        self.btn_hud.clicked.connect(self.hud_toggle_requested.emit)
        layout.addWidget(self.btn_hud)

    def set_status(self, is_paused: bool) -> None:
        """Update active status indicator dot."""
        self._is_paused = is_paused
        col = STATUS_PAUSED if is_paused else STATUS_ACTIVE
        self.status_dot.setStyleSheet(
            f"background-color: {col}; border-radius: 4px; "
            f"border: 1px solid {col};"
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
