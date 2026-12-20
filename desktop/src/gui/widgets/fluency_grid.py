"""
Fluency Velocity Grid Widget
============================
52-week monochrome-to-emerald density matrix (modeled after GitHub contribution graphs).
Visualizes the user's Clean Utterance Ratio over time.
Strictly zero emojis.
"""

from __future__ import annotations

import datetime
from typing import Dict, Tuple

from PySide6.QtCore import QPoint, QRect, QSize, Qt
from PySide6.QtGui import QColor, QFont, QPainter, QPaintEvent
from PySide6.QtWidgets import QFrame, QHBoxLayout, QLabel, QToolTip, QVBoxLayout, QWidget

from src.gui.theme import (
    BG_ELEVATED,
    BG_SURFACE,
    BORDER_SUBTLE,
    FONT_MONO,
    FONT_UI,
    STATUS_EMERALD,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    theme_manager,
)


class FluencyMatrixCanvas(QWidget):
    """52 columns x 7 rows density grid rendered via QPainter."""

    CELL_SIZE = 10
    CELL_GAP = 3
    RADIUS = 2

    # Monochrome to emerald scale
    COLOR_EMPTY = QColor("#161F30")      # No speech recorded
    COLOR_TIER_1 = QColor("#064E3B")     # < 70% clean
    COLOR_TIER_2 = QColor("#047857")     # 70% - 85% clean
    COLOR_TIER_3 = QColor("#059669")     # 85% - 95% clean
    COLOR_TIER_4 = QColor("#10B981")     # >= 95% flow state

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setMouseTracking(True)
        # Data store: (week_idx, day_idx) -> (clean_ratio, utterance_count, date_str)
        # week_idx: 0..51, day_idx: 0..6 (Mon..Sun)
        self._data: Dict[Tuple[int, int], Tuple[float, int, str]] = {}
        self._populate_mock_history()

        # Canvas sizing: 52 * 13 + labels width
        self.setMinimumSize(730, 105)

    def _populate_mock_history(self) -> None:
        """Seed reasonable initial telemetry history for the trailing 52 weeks."""
        today = datetime.date.today()
        # Trailing 364 days
        start_date = today - datetime.timedelta(days=52 * 7)
        import random
        # Seed pseudo-random generator with fixed seed for consistent visual telemetry
        rng = random.Random(42)

        for w in range(52):
            for d in range(7):
                cur_date = start_date + datetime.timedelta(days=w * 7 + d)
                # Recent weeks have more active days and higher clean ratios
                if cur_date > today:
                    continue
                days_ago = (today - cur_date).days
                if days_ago < 90:
                    # Active practice
                    ratio = rng.uniform(0.78, 0.99)
                    count = rng.randint(15, 60)
                elif days_ago < 180 and rng.random() > 0.35:
                    ratio = rng.uniform(0.65, 0.92)
                    count = rng.randint(8, 35)
                elif rng.random() > 0.65:
                    ratio = rng.uniform(0.60, 0.88)
                    count = rng.randint(5, 20)
                else:
                    ratio = 0.0
                    count = 0

                if count > 0:
                    self._data[(w, d)] = (ratio, count, cur_date.strftime("%Y-%m-%d"))

    def set_day_ratio(self, week_idx: int, day_idx: int, ratio: float, count: int, date_str: str) -> None:
        """Update or record a specific day's metrics."""
        self._data[(week_idx, day_idx)] = (ratio, count, date_str)
        self.update()

    def record_live_utterance(self, is_clean: bool) -> None:
        """Record utterance in current day's bucket (week 51, today's day of week)."""
        w = 51
        d = datetime.date.today().weekday()
        cur_ratio, cur_count, cur_date = self._data.get((w, d), (1.0, 0, datetime.date.today().strftime("%Y-%m-%d")))
        new_count = cur_count + 1
        clean_count = int(cur_ratio * cur_count) + (1 if is_clean else 0)
        new_ratio = clean_count / new_count
        self._data[(w, d)] = (new_ratio, new_count, cur_date)
        self.update()

    def _get_cell_color(self, ratio: float, count: int) -> QColor:
        if count == 0:
            return self.COLOR_EMPTY
        if ratio < 0.70:
            return self.COLOR_TIER_1
        if ratio < 0.85:
            return self.COLOR_TIER_2
        if ratio < 0.95:
            return self.COLOR_TIER_3
        return self.COLOR_TIER_4

    def paintEvent(self, event: QPaintEvent) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)

        label_offset_x = 28
        top_offset_y = 12

        pal = theme_manager.get_palette()
        text_muted = pal.get("TEXT_MUTED", "#64748B")
        empty_col = QColor(pal.get("BG_PILL", "#161F30"))

        # 1. Day of week labels (M, W, F)
        painter.setFont(QFont(FONT_MONO, 8))
        painter.setPen(QColor(text_muted))
        day_labels = {0: "MON", 2: "WED", 4: "FRI"}
        for d_idx, text in day_labels.items():
            y_pos = top_offset_y + d_idx * (self.CELL_SIZE + self.CELL_GAP) + self.CELL_SIZE
            painter.drawText(2, y_pos - 1, text)

        # 2. Draw 52x7 cells
        for w in range(52):
            for d in range(7):
                x = label_offset_x + w * (self.CELL_SIZE + self.CELL_GAP)
                y = top_offset_y + d * (self.CELL_SIZE + self.CELL_GAP)

                cell_data = self._data.get((w, d))
                if cell_data is not None:
                    ratio, count, _ = cell_data
                    fill_col = self._get_cell_color(ratio, count)
                else:
                    fill_col = empty_col

                rect = QRect(x, y, self.CELL_SIZE, self.CELL_SIZE)
                painter.setPen(Qt.PenStyle.NoPen)
                painter.setBrush(fill_col)
                painter.drawRoundedRect(rect, self.RADIUS, self.RADIUS)

        painter.end()

    def mouseMoveEvent(self, event) -> None:
        pos = event.position().toPoint()
        label_offset_x = 28
        top_offset_y = 12

        w = (pos.x() - label_offset_x) // (self.CELL_SIZE + self.CELL_GAP)
        d = (pos.y() - top_offset_y) // (self.CELL_SIZE + self.CELL_GAP)

        if 0 <= w < 52 and 0 <= d < 7:
            cell_data = self._data.get((w, d))
            if cell_data:
                ratio, count, date_str = cell_data
                pct = ratio * 100
                tooltip_text = f"{date_str}\nClean Ratio: {pct:.1f}%\nVolume: {count} clauses"
            else:
                tooltip_text = "No practice recorded"
            QToolTip.showText(event.globalPosition().toPoint(), tooltip_text, self)
        else:
            QToolTip.hideText()
        super().mouseMoveEvent(event)


class FluencyVelocityGrid(QFrame):
    """Complete container card for 52-week Fluency Velocity Matrix with header and legend."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("FluencyVelocityCard")
        self.legend_boxes: list[QLabel] = []
        self._init_ui()
        self.refresh_theme()

    def _init_ui(self) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 12, 14, 12)
        layout.setSpacing(10)

        # Header with Title and Legend
        header_row = QHBoxLayout()
        header_row.setSpacing(12)

        self.lbl_title = QLabel("FLUENCY VELOCITY GRID (52-WEEK ACCURACY DENSITY)")
        self.lbl_title.setObjectName("SectionHeader")
        header_row.addWidget(self.lbl_title)

        header_row.addStretch()

        # Legend: Less [][][][][] More
        self.lbl_less = QLabel("LESS")
        self.lbl_less.setObjectName("MutedText")
        self.lbl_less.setStyleSheet(f"font-size: 9px; font-weight: 700; font-family: {FONT_MONO};")
        header_row.addWidget(self.lbl_less)

        for _ in range(5):
            box = QLabel()
            box.setFixedSize(9, 9)
            header_row.addWidget(box)
            self.legend_boxes.append(box)

        self.lbl_more = QLabel("MORE FLUENT")
        self.lbl_more.setObjectName("MutedText")
        self.lbl_more.setStyleSheet(f"font-size: 9px; font-weight: 700; font-family: {FONT_MONO};")
        header_row.addWidget(self.lbl_more)

        layout.addLayout(header_row)

        # Canvas
        self.canvas = FluencyMatrixCanvas(self)
        layout.addWidget(self.canvas)

    def refresh_theme(self) -> None:
        """Update density scale colors and labels for active theme."""
        pal = theme_manager.get_palette()
        empty_hex = pal.get("BG_PILL", "#161F30")
        active_hex = pal.get("STATUS_ACTIVE", "#10B981")
        tier_colors = [empty_hex, "#064E3B", "#047857", "#059669", active_hex]
        for box, col in zip(self.legend_boxes, tier_colors):
            box.setStyleSheet(f"background-color: {col}; border-radius: 2px;")
        self.canvas.update()

    def record_live_utterance(self, is_clean: bool) -> None:
        """Forward real-time utterance metric to canvas."""
        self.canvas.record_live_utterance(is_clean)
