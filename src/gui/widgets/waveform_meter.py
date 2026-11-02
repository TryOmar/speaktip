"""
Waveform Meter Widget — Sleek AudioMeterBar
===========================================
Sleek 38px pill-styled audio input monitor with integrated mic status badge
and 60-FPS custom QPainter anti-aliased energy bars.
Strictly zero emojis.
"""

from __future__ import annotations

import collections
import math
from PySide6.QtCore import Qt, QTimer
from PySide6.QtGui import QColor, QFont, QPainter, QPaintEvent
from PySide6.QtWidgets import QFrame, QWidget

from src.gui.theme import (
    ACCENT_PRIMARY,
    FONT_MONO,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_MUTED,
    TEXT_SECONDARY,
    theme_manager,
)


class WaveformMeterWidget(QFrame):
    """Sleek 38px single-line audio meter bar with status and dynamic waveform bars."""

    def __init__(self, parent: QWidget | None = None, num_bars: int = 36) -> None:
        super().__init__(parent)
        self.setObjectName("AudioMeterBar")
        self.setFixedHeight(38)

        self.num_bars = num_bars
        self._history: collections.deque[tuple[float, float]] = collections.deque(
            [(0.0, 0.0)] * num_bars, maxlen=num_bars
        )
        self._current_rms = 0.0
        self._current_vad = 0.0
        self._is_paused = False

        # 60 FPS refresh timer
        self._timer = QTimer(self)
        self._timer.setInterval(16)
        self._timer.timeout.connect(self.update)
        self._timer.start()

    def hideEvent(self, event) -> None:
        """Energy saver: Stop 60 FPS drawing timer when widget/window is hidden or minimized."""
        self._timer.stop()
        super().hideEvent(event)

    def showEvent(self, event) -> None:
        """Resume 60 FPS timer when widget/window becomes visible."""
        if not self._timer.isActive():
            self._timer.start(16)
        super().showEvent(event)

    def update_level(self, rms: float, vad_prob: float) -> None:
        """Slot called when new audio sample arrives."""
        self._current_rms = rms
        self._current_vad = vad_prob
        self._history.append((rms, vad_prob))

    def set_paused(self, is_paused: bool) -> None:
        """Update paused visual state."""
        self._is_paused = is_paused
        if is_paused:
            self._history.extend([(0.0, 0.0)] * (self.num_bars // 3))
        self.update()

    def paintEvent(self, event: QPaintEvent) -> None:
        super().paintEvent(event)
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)

        w = self.width()
        h = self.height()

        pal = theme_manager.get_palette()
        status_paused = pal.get("STATUS_PAUSED", STATUS_PAUSED)
        status_active = pal.get("STATUS_ACTIVE", STATUS_ACTIVE)
        text_muted = pal.get("TEXT_MUTED", TEXT_MUTED)
        accent_col = pal.get("ACCENT_PRIMARY", ACCENT_PRIMARY)

        # Status text on the left (fixed ~180px area)
        painter.setFont(QFont(FONT_MONO, 8, QFont.Weight.Bold))

        if self._is_paused:
            painter.setPen(QColor(status_paused))
            painter.drawText(
                16, 0, 260, h,
                Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft,
                "MIC MUTED • CTRL+ALT+M TO RESUME"
            )
            waveform_start_x = 280
        elif self._current_vad >= 0.5:
            painter.setPen(QColor(status_active))
            painter.drawText(
                16, 0, 200, h,
                Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft,
                "MIC ACTIVE • SPEECH DETECTED"
            )
            waveform_start_x = 210
        else:
            painter.setPen(QColor(text_muted))
            painter.drawText(
                16, 0, 180, h,
                Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft,
                "MIC INPUT • READY"
            )
            waveform_start_x = 180

        # Draw anti-aliased capsule bars
        available_w = w - waveform_start_x - 16
        if available_w <= 30:
            return

        bar_count = len(self._history)
        spacing = 4
        bar_w = 3.0
        needed_w = bar_count * (bar_w + spacing)

        # Right-align or center the bars in the remaining space
        start_x = max(waveform_start_x, w - 16 - needed_w)
        center_y = h / 2.0
        max_h = (h - 14) / 2.0

        for i, (rms, vad) in enumerate(self._history):
            bx = start_x + i * (bar_w + spacing)
            if bx + bar_w > w - 14:
                break

            norm_rms = min(1.0, math.sqrt(rms) * 2.8)
            bh = max(2.0, norm_rms * max_h)

            # Color transitions
            if self._is_paused:
                bar_color = QColor(100, 116, 139, 60)
            elif vad >= 0.5:
                bar_color = QColor(status_active)
            elif vad >= 0.2:
                bar_color = QColor(accent_col)
            else:
                bar_color = QColor(100, 116, 139, 100)

            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(bar_color)
            painter.drawRoundedRect(
                bx, center_y - bh, bar_w, bh * 2,
                bar_w / 2.0, bar_w / 2.0
            )
