"""
Screen-Share Stealth HUD Widget
===============================
Pill-shaped floating mini-bar designed for live spoken English coaching.
Invisible to Zoom, Teams, Google Meet, and OBS via Windows WDA_EXCLUDEFROMCAPTURE.
Strictly zero emojis.
"""

from __future__ import annotations

import ctypes
import sys
from typing import Optional

from PySide6.QtCore import QPoint, Qt, QTimer
from PySide6.QtGui import QMouseEvent
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from src.contracts import CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    FONT_MONO,
    FONT_UI,
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
)

WDA_EXCLUDEFROMCAPTURE = 0x00000011


class MiniAcousticLevelBar(QWidget):
    """12-bar live mini audio level indicator."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setFixedSize(36, 16)
        self._level: float = 0.0
        self._bars: list[QLabel] = []

        lay = QHBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(1)

        for _ in range(6):
            bar = QLabel()
            bar.setFixedSize(4, 12)
            bar.setStyleSheet("background-color: #334155; border-radius: 1px;")
            lay.addWidget(bar)
            self._bars.append(bar)

    def set_level(self, rms: float) -> None:
        self._level = min(1.0, max(0.0, rms * 4.0))
        active_count = int(self._level * len(self._bars))
        for i, bar in enumerate(self._bars):
            if i < active_count:
                col = STATUS_ACTIVE if i < 4 else (STATUS_PAUSED if i < 5 else STATUS_ERROR)
                bar.setStyleSheet(f"background-color: {col}; border-radius: 1px;")
            else:
                bar.setStyleSheet("background-color: #334155; border-radius: 1px;")


class StealthHUDWindow(QWidget):
    """Pill-shaped, screen-share invisible floating mini-bar for live meetings."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("StealthHUDWindow")
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setFixedSize(420, 54)

        self._drag_pos = QPoint()
        self._is_paused = False

        self._init_ui()
        self._enable_screen_share_stealth()
        self._connect_signals()

        # Auto-reset correction timer (resets to listening after 7 seconds)
        self._reset_timer = QTimer(self)
        self._reset_timer.setSingleShot(True)
        self._reset_timer.setInterval(7000)
        self._reset_timer.timeout.connect(self._reset_to_idle)

    def _enable_screen_share_stealth(self) -> None:
        """Call Windows SetWindowDisplayAffinity to hide widget from screen capture."""
        if sys.platform == "win32":
            try:
                hwnd = int(self.winId())
                ctypes.windll.user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
            except Exception:
                pass

    def _init_ui(self) -> None:
        # Container frame
        self.container = QFrame(self)
        self.container.setObjectName("HudContainer")
        self.container.setGeometry(0, 0, 420, 54)
        self.container.setStyleSheet(
            f"""
            QFrame#HudContainer {{
                background-color: rgba(11, 15, 23, 0.94);
                border: 1px solid rgba(255, 255, 255, 0.14);
                border-radius: 27px;
            }}
            """
        )

        root_layout = QHBoxLayout(self.container)
        root_layout.setContentsMargins(14, 8, 14, 8)
        root_layout.setSpacing(10)

        # ── Zone 1: Status Dot & Level Bars ──
        self.status_dot = QLabel()
        self.status_dot.setFixedSize(10, 10)
        self.status_dot.setStyleSheet(
            f"background-color: {STATUS_ACTIVE}; border-radius: 5px; "
            f"border: 1px solid rgba(16, 185, 129, 0.5);"
        )
        root_layout.addWidget(self.status_dot, alignment=Qt.AlignmentFlag.AlignVCenter)

        self.audio_meter = MiniAcousticLevelBar(self)
        root_layout.addWidget(self.audio_meter, alignment=Qt.AlignmentFlag.AlignVCenter)

        # ── Zone 2: Center Elided Message / Live Correction ──
        self.lbl_message = QLabel("Listening  •  Voice Coach Active")
        self.lbl_message.setTextFormat(Qt.TextFormat.RichText)
        self.lbl_message.setStyleSheet(
            f"color: {TEXT_PRIMARY}; font-family: {FONT_UI}; font-size: 12px; font-weight: 500;"
        )
        root_layout.addWidget(self.lbl_message, stretch=1)

        # ── Zone 3: Action Buttons ──
        self.btn_mute = QPushButton()
        self.btn_mute.setFixedSize(28, 28)
        self.btn_mute.setIcon(get_icon("fa5s.microphone", TEXT_SECONDARY, scale_factor=0.85))
        self.btn_mute.setStyleSheet(
            "QPushButton { background: transparent; border: none; border-radius: 14px; } "
            "QPushButton:hover { background-color: rgba(255, 255, 255, 0.1); }"
        )
        self.btn_mute.clicked.connect(self._toggle_mute)
        root_layout.addWidget(self.btn_mute)

        self.btn_close = QPushButton()
        self.btn_close.setFixedSize(28, 28)
        self.btn_close.setIcon(get_icon("fa5s.times", TEXT_MUTED, scale_factor=0.85))
        self.btn_close.setStyleSheet(
            "QPushButton { background: transparent; border: none; border-radius: 14px; } "
            "QPushButton:hover { background-color: rgba(239, 68, 68, 0.2); }"
        )
        self.btn_close.clicked.connect(self.hide)
        root_layout.addWidget(self.btn_close)

    def _connect_signals(self) -> None:
        bridge.status_changed.connect(self._on_status_changed)
        bridge.audio_level_updated.connect(self._on_audio_level)
        bridge.transcript_received.connect(self._on_transcript)
        bridge.coaching_received.connect(self.show_feedback)

    def toggle_visibility(self) -> None:
        """Toggle HUD display state and position at screen top-center if newly shown."""
        if self.isVisible():
            self.hide()
        else:
            screen = self.screen() or QApplication.primaryScreen()
            if screen is not None:
                geo = screen.availableGeometry()
                x = geo.center().x() - (self.width() // 2)
                y = geo.top() + 18
                self.move(x, y)
            self.show()
            self.raise_()

    def show_feedback(self, feedback: CoachFeedback) -> None:
        """Display instant correction diff in center label."""
        if not feedback.has_error:
            return

        wrong = feedback.error_span or feedback.original
        if len(wrong) > 20:
            wrong = wrong[:18] + "..."
        right = feedback.corrected_span or feedback.corrected
        if len(right) > 22:
            right = right[:20] + "..."

        diff_html = (
            f'<span style="color: {TEXT_MUTED}; text-decoration: line-through;">{wrong}</span>'
            f'<span style="color: {TEXT_MUTED};">  &rarr;  </span>'
            f'<span style="color: {STATUS_ACTIVE}; font-weight: 700;">Say: "{right}"</span>'
        )
        self.lbl_message.setText(diff_html)
        self._reset_timer.start()

    def _on_transcript(self, segment: TranscriptSegment) -> None:
        if not self._reset_timer.isActive():
            txt = segment.text
            if len(txt) > 38:
                txt = txt[:35] + "..."
            self.lbl_message.setText(txt)

    def _reset_to_idle(self) -> None:
        self.lbl_message.setText("Listening  •  Voice Coach Active")

    def _toggle_mute(self) -> None:
        new_state = not self._is_paused
        bridge.status_changed.emit(new_state)

    def _on_status_changed(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        if is_paused:
            self.status_dot.setStyleSheet(
                f"background-color: {STATUS_PAUSED}; border-radius: 5px; "
                f"border: 1px solid {STATUS_PAUSED};"
            )
            self.lbl_message.setText("Microphone Muted")
            self.btn_mute.setIcon(get_icon("fa5s.microphone-slash", STATUS_PAUSED, scale_factor=0.85))
        else:
            self.status_dot.setStyleSheet(
                f"background-color: {STATUS_ACTIVE}; border-radius: 5px; "
                f"border: 1px solid {STATUS_ACTIVE};"
            )
            self.lbl_message.setText("Listening  •  Voice Coach Active")
            self.btn_mute.setIcon(get_icon("fa5s.microphone", TEXT_SECONDARY, scale_factor=0.85))

    def _on_audio_level(self, rms: float, prob: float) -> None:
        if not self._is_paused:
            self.audio_meter.set_level(rms)

    # Mouse Dragging
    def mousePressEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            event.accept()

    def mouseMoveEvent(self, event: QMouseEvent) -> None:
        if event.buttons() & Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self._drag_pos)
            event.accept()
