"""
Waveform Meter Widget
=====================
60-FPS custom QPainter audio level and VAD probability visualizer.
Shows real-time microphone energy bars and dynamic voice activity status.
"""

from __future__ import annotations

import collections
import math
from PySide6.QtCore import Qt, QTimer
from PySide6.QtGui import QColor, QPainter, QPaintEvent, QPen
from PySide6.QtWidgets import QWidget

from src.gui.theme import ACCENT_PRIMARY, BG_PRIMARY, BG_SURFACE, BORDER_SUBTLE, STATUS_ACTIVE, STATUS_PAUSED, TEXT_SECONDARY


class WaveformMeterWidget(QWidget):
    """Real-time scrolling audio waveform visualizer."""

    def __init__(self, parent: QWidget | None = None, num_bars: int = 48) -> None:
        super().__init__(parent)
        self.num_bars = num_bars
        self._history: collections.deque[tuple[float, float]] = collections.deque(
            [(0.0, 0.0)] * num_bars, maxlen=num_bars
        )
        self._current_rms = 0.0
        self._current_vad = 0.0
        self._is_paused = False

        self.setMinimumHeight(64)
        self.setMaximumHeight(80)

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
            self._history.extend([(0.0, 0.0)] * (self.num_bars // 4))

    def paintEvent(self, event: QPaintEvent) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)

        w = self.width()
        h = self.height()

        # Canvas background
        painter.fillRect(0, 0, w, h, QColor(BG_SURFACE))

        # Border
        painter.setPen(QPen(QColor(BORDER_SUBTLE), 1))
        painter.drawRoundedRect(0, 0, w - 1, h - 1, 8, 8)

        if self._is_paused:
            # Draw subtle paused message
            painter.setPen(QColor(STATUS_PAUSED))
            painter.drawText(
                0, 0, w, h,
                Qt.AlignmentFlag.AlignCenter,
                "MICROPHONE PAUSED (CTRL+ALT+M TO RESUME)"
            )
            return

        # Bar layout
        bar_count = len(self._history)
        spacing = 4
        total_spacing = spacing * (bar_count + 1)
        bar_width = max(2.0, (w - total_spacing) / bar_count)

        center_y = h / 2.0
        max_bar_height = (h - 16) / 2.0

        for i, (rms, vad) in enumerate(self._history):
            bx = spacing + i * (bar_width + spacing)
            # Apply logarithmic/perceptual boost
            norm_rms = min(1.0, math.sqrt(rms) * 2.8)
            bh = max(3.0, norm_rms * max_bar_height)

            # Color transitions from Cobalt to Emerald when speaking
            if vad >= 0.5:
                # Active speech detected
                color = QColor(STATUS_ACTIVE)
            elif vad >= 0.2:
                # Near threshold
                color = QColor(ACCENT_PRIMARY)
            else:
                # Ambient / silence
                color = QColor(59, 130, 246, 120)

            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(color)
            painter.drawRoundedRect(
                bx, center_y - bh, bar_width, bh * 2,
                bar_width / 2.0, bar_width / 2.0
            )

        # Baseline centerline
        painter.setPen(QPen(QColor(BORDER_SUBTLE), 1, Qt.PenStyle.DashLine))
        painter.drawLine(0, int(center_y), w, int(center_y))
