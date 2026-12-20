"""
Compact HUD / Floating Mini-Bar Widget
======================================
Ultra-compact floating pill (380x44 -> 380x76) for video meetings in Zoom, Google Meet, or Slack.
Features:
  1. Live VAD Status Orb
  2. Pinpoint Diff Ticker with auto-collapse (8s)
  3. Quick Mute Toggle
  4. Studio Command Center Trigger
  5. Windows Screen-Share Stealth Mode (WDA_EXCLUDEFROMCAPTURE = 0x00000011)
  6. Magnetic Screen Edge Snapping (18px threshold, 12px margin)
Strictly zero emojis.
"""

from __future__ import annotations

import ctypes
import sys
from typing import TYPE_CHECKING, Optional

from PySide6.QtCore import QEasingCurve, QPoint, QPropertyAnimation, QRect, Qt, QTimer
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

from src.contracts import CoachFeedback
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_CANVAS,
    BG_ELEVATED,
    BG_INPUT,
    BG_SURFACE,
    BORDER_SUBTLE,
    FONT_MONO,
    FONT_UI,
    STATUS_AMBER,
    STATUS_CRIMSON,
    STATUS_EMERALD,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
)

if TYPE_CHECKING:
    from src.gui.main_window import MainWindow

WDA_EXCLUDEFROMCAPTURE = 0x00000011


class CompactHudBar(QWidget):
    """Floating screen-share invisible mini-bar for live spoken English coaching."""

    def __init__(self, main_window: Optional[MainWindow] = None) -> None:
        super().__init__()
        self.main_window = main_window
        self.setObjectName("CompactHudRoot")
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setFixedSize(380, 44)

        self._drag_pos = QPoint()
        self._is_paused = False
        self._fluency_percent = 96.0

        self._init_ui()
        self._enable_screen_share_stealth()
        self._connect_signals()

        # Auto-collapse timer (collapses from 76px back to 44px after 8s)
        self._collapse_timer = QTimer(self)
        self._collapse_timer.setSingleShot(True)
        self._collapse_timer.setInterval(8000)
        self._collapse_timer.timeout.connect(self.collapse_to_idle)

    def _enable_screen_share_stealth(self) -> None:
        """Hides the HUD from Zoom, Google Meet, and OBS screen captures on Windows."""
        if sys.platform == "win32":
            try:
                hwnd = int(self.winId())
                ctypes.windll.user32.SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
            except Exception:
                pass

    def _init_ui(self) -> None:
        self.container = QFrame(self)
        self.container.setObjectName("HudSurface")
        self.container.setGeometry(0, 0, 380, 44)
        self.container.setStyleSheet(
            f"""
            QFrame#HudSurface {{
                background-color: rgba(9, 13, 22, 0.95);
                border: 1px solid rgba(255, 255, 255, 0.12);
                border-radius: 8px;
            }}
            """
        )

        root_layout = QHBoxLayout(self.container)
        root_layout.setContentsMargins(12, 6, 12, 6)
        root_layout.setSpacing(10)

        # ── Zone 1: Status Orb Indicator ──
        self.status_orb = QLabel()
        self.status_orb.setFixedSize(10, 10)
        self.status_orb.setStyleSheet(
            f"background-color: {STATUS_EMERALD}; border-radius: 5px; "
            f"border: 2px solid rgba(16, 185, 129, 0.35);"
        )
        root_layout.addWidget(self.status_orb, alignment=Qt.AlignmentFlag.AlignVCenter)

        # ── Zone 2: Center Diff Ticker ──
        self.text_stack = QVBoxLayout()
        self.text_stack.setSpacing(2)
        self.text_stack.setContentsMargins(0, 0, 0, 0)

        self.primary_label = QLabel("Listening  •  96% Fluency Streak")
        self.primary_label.setTextFormat(Qt.TextFormat.RichText)
        self.primary_label.setStyleSheet(
            f"color: {TEXT_SECONDARY}; font-family: {FONT_UI}; font-size: 12px; font-weight: 500;"
        )
        self.text_stack.addWidget(self.primary_label)

        self.secondary_label = QLabel("")
        self.secondary_label.setStyleSheet(
            f"color: {TEXT_MUTED}; font-family: {FONT_UI}; font-size: 11px;"
        )
        self.secondary_label.hide()
        self.text_stack.addWidget(self.secondary_label)

        self.lbl_status = self.primary_label
        self.lbl_streak = self.primary_label
        self.correction_drawer = self.secondary_label
        self.lbl_wrong = self.primary_label
        self.lbl_correct = self.primary_label

        root_layout.addLayout(self.text_stack, stretch=1)

        # ── Zone 3 & 4: Action Controls ──
        ctrl_style = f"""
            QPushButton {{
                background-color: {BG_ELEVATED};
                color: {TEXT_PRIMARY};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 4px;
                padding: 0 8px;
                font-family: {FONT_UI};
                font-size: 11px;
                font-weight: 600;
            }}
            QPushButton:hover {{
                background-color: #1E293B;
                border-color: {ACCENT_PRIMARY};
            }}
        """

        self.mute_btn = QPushButton("Mute")
        self.mute_btn.setFixedHeight(24)
        self.mute_btn.setStyleSheet(ctrl_style)
        self.mute_btn.clicked.connect(self._toggle_mute)
        root_layout.addWidget(self.mute_btn, alignment=Qt.AlignmentFlag.AlignVCenter)

        self.expand_btn = QPushButton("Studio")
        self.expand_btn.setFixedHeight(24)
        self.expand_btn.setStyleSheet(ctrl_style)
        self.expand_btn.clicked.connect(self._open_studio)
        root_layout.addWidget(self.expand_btn, alignment=Qt.AlignmentFlag.AlignVCenter)

    def _connect_signals(self) -> None:
        bridge.status_changed.connect(self._on_status_changed)
        bridge.audio_level_updated.connect(self._on_audio_level)
        bridge.coaching_received.connect(self._on_coaching_received)

    def _toggle_mute(self) -> None:
        new_state = not self._is_paused
        bridge.status_changed.emit(new_state)

    def _open_studio(self) -> None:
        if self.main_window is not None:
            self.main_window.show_and_activate()
        else:
            self.hide()

    def _on_status_changed(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        if is_paused:
            self.status_orb.setStyleSheet(
                f"background-color: {STATUS_CRIMSON}; border-radius: 5px; "
                f"border: 2px solid rgba(244, 63, 94, 0.4);"
            )
            self.mute_btn.setText("Resume")
            self.primary_label.setText("Microphone Muted")
            self.primary_label.setStyleSheet(f"color: {STATUS_CRIMSON}; font-size: 12px; font-weight: 600;")
        else:
            self.status_orb.setStyleSheet(
                f"background-color: {STATUS_EMERALD}; border-radius: 5px; "
                f"border: 2px solid rgba(16, 185, 129, 0.4);"
            )
            self.mute_btn.setText("Mute")
            self.primary_label.setText(f"Listening  •  {self._fluency_percent:.0f}% Fluency Streak")
            self.primary_label.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 12px; font-weight: 500;")

    def _on_audio_level(self, rms: float, prob: float) -> None:
        if self._is_paused:
            return
        self.set_vad_state(prob >= 0.5)

    def set_vad_state(self, is_speaking: bool) -> None:
        """Update VAD indicator orb and status readout."""
        if self._is_paused:
            return
        if is_speaking:
            self.status_orb.setStyleSheet(
                f"background-color: {STATUS_EMERALD}; border-radius: 5px; "
                f"border: 3px solid rgba(16, 185, 129, 0.6);"
            )
            self.primary_label.setText(f"Speaking  •  {self._fluency_percent:.0f}% Fluency Streak")
        else:
            self.status_orb.setStyleSheet(
                f"background-color: #475569; border-radius: 5px; "
                f"border: 2px solid rgba(71, 85, 105, 0.35);"
            )
            self.primary_label.setText(f"Listening  •  {self._fluency_percent:.0f}% Fluency Streak")

    def _on_coaching_received(self, feedback: CoachFeedback) -> None:
        if not feedback.has_error:
            return

        wrong = feedback.error_span or feedback.original
        if len(wrong) > 28:
            wrong = wrong[:26] + "..."
        right = feedback.corrected_span or feedback.corrected
        if len(right) > 28:
            right = right[:26] + "..."

        rule = feedback.reason or "Native phrasing recommendation"
        if len(rule) > 48:
            rule = rule[:45] + "..."

        self.show_live_correction(wrong, right, rule)

    def show_live_correction(
        self,
        wrong_span: str,
        right_span: str = "",
        rule_summary: str = "",
        correct_span: str = "",
    ) -> None:
        """Expands the HUD smoothly to 76px and displays the pinpoint diff."""
        effective_right = correct_span or right_span
        diff_html = (
            f'<span style="color: {TEXT_MUTED}; text-decoration: line-through;">{wrong_span}</span>'
            f'<span style="color: {TEXT_MUTED};">  &rarr;  </span>'
            f'<span style="color: {STATUS_EMERALD}; font-weight: 600;">{effective_right}</span>'
        )
        self.primary_label.setText(diff_html)
        self.secondary_label.setText(rule_summary)
        self.secondary_label.show()

        self.setFixedSize(380, 76)
        self.resize(380, 76)
        self.container.setGeometry(0, 0, 380, 76)

        # Reset 8-second auto-collapse timer
        self._collapse_timer.start()

    def collapse_to_idle(self) -> None:
        """Collapses HUD back to 44px single-line idle state."""
        self.secondary_label.hide()
        self.primary_label.setText(f"Listening  •  {self._fluency_percent:.0f}% Fluency Streak")
        self.primary_label.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 12px; font-weight: 500;")
        self.setFixedSize(380, 44)
        self.container.setGeometry(0, 0, 380, 44)

    def refresh_theme(self) -> None:
        """Update floating HUD colors for active dark or light theme."""
        from src.gui.theme import theme_manager
        pal = theme_manager.get_palette()
        is_dark = theme_manager.is_dark_theme()

        bg_col = "rgba(9, 13, 22, 0.95)" if is_dark else "rgba(255, 255, 255, 0.98)"
        border_col = "rgba(255, 255, 255, 0.12)" if is_dark else "rgba(0, 0, 0, 0.12)"
        btn_bg = pal.get("BG_PILL", "#172033")
        btn_hover = pal.get("BG_CARD_HOVER", "#1E293B")
        txt_primary = pal.get("TEXT_PRIMARY", "#F8FAFC")
        txt_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
        accent = pal.get("ACCENT_PRIMARY", "#4F46E5")
        border_subtle = pal.get("BORDER_SUBTLE", "#1E293B")

        self.container.setStyleSheet(
            f"""
            QFrame#HudSurface {{
                background-color: {bg_col};
                border: 1px solid {border_col};
                border-radius: 8px;
            }}
            """
        )

        ctrl_style = f"""
            QPushButton {{
                background-color: {btn_bg};
                color: {txt_primary};
                border: 1px solid {border_subtle};
                border-radius: 4px;
                padding: 0 8px;
                font-family: {FONT_UI};
                font-size: 11px;
                font-weight: 600;
            }}
            QPushButton:hover {{
                background-color: {btn_hover};
                border-color: {accent};
            }}
        """
        self.mute_btn.setStyleSheet(ctrl_style)
        self.expand_btn.setStyleSheet(ctrl_style)
        if not self._is_paused:
            self.primary_label.setStyleSheet(f"color: {txt_sec}; font-family: {FONT_UI}; font-size: 12px; font-weight: 500;")
        self.secondary_label.setStyleSheet(f"color: {pal.get('TEXT_MUTED', '#64748B')}; font-family: {FONT_UI}; font-size: 11px;")

    # ── Mouse Dragging & Magnetic Edge Snapping ──
    def mousePressEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            event.accept()

    def mouseMoveEvent(self, event: QMouseEvent) -> None:
        if event.buttons() & Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self._drag_pos)
            event.accept()

    def mouseReleaseEvent(self, event: QMouseEvent) -> None:
        """Magnetic snap to screen top-center or edges if within 18px threshold."""
        screen = self.screen() or QApplication.primaryScreen()
        if screen is None:
            return

        screen_geo = screen.availableGeometry()
        pos = self.pos()
        snap_margin = 12
        threshold = 18

        target_x, target_y = pos.x(), pos.y()
        # Horizontal edge snapping
        if abs(pos.x() - screen_geo.left()) < threshold:
            target_x = screen_geo.left() + snap_margin
        elif abs((pos.x() + self.width()) - screen_geo.right()) < threshold:
            target_x = screen_geo.right() - self.width() - snap_margin

        # Vertical edge snapping (top notch or bottom corner)
        if abs(pos.y() - screen_geo.top()) < threshold:
            target_y = screen_geo.top() + snap_margin
        elif abs((pos.y() + self.height()) - screen_geo.bottom()) < threshold:
            target_y = screen_geo.bottom() - self.height() - snap_margin

        if (target_x, target_y) != (pos.x(), pos.y()):
            self.move(target_x, target_y)
