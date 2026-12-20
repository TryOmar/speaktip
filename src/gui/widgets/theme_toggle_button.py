"""
Theme Toggle Button Widget
==========================
Custom geometric vector toggle button rendered with QPainter.
In Dark Mode: Golden crescent moon with two sparkle diamond stars.
In Light Mode: Amber radiant sun with eight geometric rays.
Strictly zero emojis. Zero image files. 100% vector drawn.
"""

from __future__ import annotations

import math
from PySide6.QtCore import QPointF, QRectF, QSize, Qt
from PySide6.QtGui import (
    QColor,
    QFont,
    QPainter,
    QPainterPath,
    QPen,
    QPolygonF,
)
from PySide6.QtWidgets import QPushButton, QWidget

from src.gui.theme import theme_manager


class ThemeToggleButton(QPushButton):
    """Studio vector button that toggles between Obsidian Dark and Whisper Light."""

    def __init__(self, parent: QWidget | None = None, compact: bool = False) -> None:
        super().__init__(parent)
        self.compact = compact
        self.setObjectName("ThemeToggleButton")
        if self.compact:
            self.setFixedHeight(26)
            self.setFixedWidth(32)
        else:
            self.setFixedHeight(34)
            self.setMinimumWidth(180)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self._is_hovered = False
        self.setText(self.text())

    def text(self) -> str:
        is_dark = theme_manager.current_mode != "light"
        return "Theme: Obsidian Dark" if is_dark else "Theme: Whisper Light"

    def enterEvent(self, event) -> None:
        self._is_hovered = True
        self.update()
        super().enterEvent(event)

    def leaveEvent(self, event) -> None:
        self._is_hovered = False
        self.update()
        super().leaveEvent(event)

    def sizeHint(self) -> QSize:
        if self.compact:
            return QSize(32, 26)
        return QSize(190, 34)

    def refresh_theme(self) -> None:
        """Trigger repaint when global theme changes."""
        self.setText(self.text())
        self.update()

    def paintEvent(self, event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        painter.setRenderHint(QPainter.RenderHint.TextAntialiasing, True)

        w = self.width()
        h = self.height()
        is_dark = theme_manager.current_mode != "light"

        # ── 1. Background Pill ──
        if is_dark:
            bg_col = QColor("#182238") if self._is_hovered else QColor("#131B2E")
            border_col = QColor("#3B82F6") if self._is_hovered else QColor("#1E293B")
            text_col = QColor("#F8FAFC")
            sub_col = QColor("#94A3B8")
        else:
            bg_col = QColor("#E2E8F0") if self._is_hovered else QColor("#F1F5F9")
            border_col = QColor("#94A3B8") if self._is_hovered else QColor("#CBD5E1")
            text_col = QColor("#0F172A")
            sub_col = QColor("#64748B")

        pill_radius = 12.0 if self.compact else 16.0
        pill_rect = QRectF(1.0, 1.0, w - 2.0, h - 2.0)
        painter.setPen(QPen(border_col, 1.2))
        painter.setBrush(bg_col)
        painter.drawRoundedRect(pill_rect, pill_radius, pill_radius)

        # ── 2. Left Icon Vector (Moon vs Sun) ──
        icon_cx = (w / 2.0) if self.compact else 22.0
        icon_cy = h / 2.0

        if is_dark:
            # Crescent Moon
            outer_path = QPainterPath()
            outer_path.addEllipse(QPointF(icon_cx, icon_cy), 7.2, 7.2)

            cut_path = QPainterPath()
            cut_path.addEllipse(QPointF(icon_cx + 3.8, icon_cy - 1.6), 6.2, 6.2)

            crescent = outer_path.subtracted(cut_path)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor("#FBBF24"))  # Warm golden moon
            painter.drawPath(crescent)

            # Sparkle Star 1
            self._draw_diamond_star(painter, icon_cx + 7.5, icon_cy - 4.5, 2.8, "#FDE68A")
            # Sparkle Star 2
            self._draw_diamond_star(painter, icon_cx + 9.2, icon_cy + 3.2, 1.8, "#FDE68A")
        else:
            # Geometric Radiant Sun
            sun_color = QColor("#F59E0B")  # Amber sun

            # 8 Radiated rays
            ray_pen = QPen(sun_color, 1.5, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap)
            painter.setPen(ray_pen)
            r_inner = 6.2
            r_outer = 9.2
            for deg in (0, 45, 90, 135, 180, 225, 270, 315):
                rad = math.radians(deg)
                p1 = QPointF(icon_cx + r_inner * math.cos(rad), icon_cy + r_inner * math.sin(rad))
                p2 = QPointF(icon_cx + r_outer * math.cos(rad), icon_cy + r_outer * math.sin(rad))
                painter.drawLine(p1, p2)

            # Central disk
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(sun_color)
            painter.drawEllipse(QPointF(icon_cx, icon_cy), 4.2, 4.2)

        if self.compact:
            return

        # ── 3. Theme Text Label ──
        font = QFont(self.font())
        font.setPointSize(10)
        font.setWeight(QFont.Weight.DemiBold)
        painter.setFont(font)
        painter.setPen(text_col)

        label_text = "Obsidian Dark" if is_dark else "Whisper Light"
        text_rect = QRectF(38.0, 0.0, w - 82.0, h)
        painter.drawText(
            text_rect,
            Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft,
            label_text,
        )

        # ── 4. Right Switch Capsule Indicator ──
        switch_w = 30.0
        switch_h = 16.0
        switch_x = w - switch_w - 10.0
        switch_y = (h - switch_h) / 2.0
        switch_rect = QRectF(switch_x, switch_y, switch_w, switch_h)

        if is_dark:
            track_col = QColor("#1E293B")
            track_border = QColor("#475569")
            thumb_col = QColor("#818CF8")  # Indigo thumb
            thumb_cx = switch_x + switch_w - 8.0
        else:
            track_col = QColor("#E2E8F0")
            track_border = QColor("#94A3B8")
            thumb_col = QColor("#F59E0B")  # Amber thumb
            thumb_cx = switch_x + 8.0

        thumb_cy = switch_y + switch_h / 2.0

        painter.setPen(QPen(track_border, 1.0))
        painter.setBrush(track_col)
        painter.drawRoundedRect(switch_rect, 8.0, 8.0)

        painter.setPen(Qt.PenStyle.NoPen)
        painter.setBrush(thumb_col)
        painter.drawEllipse(QPointF(thumb_cx, thumb_cy), 5.5, 5.5)

    @staticmethod
    def _draw_diamond_star(
        painter: QPainter, cx: float, cy: float, size: float, color_hex: str
    ) -> None:
        """Render a 4-point geometric star diamond."""
        painter.setPen(Qt.PenStyle.NoPen)
        painter.setBrush(QColor(color_hex))
        poly = QPolygonF(
            [
                QPointF(cx, cy - size),
                QPointF(cx + size * 0.45, cy),
                QPointF(cx, cy + size),
                QPointF(cx - size * 0.45, cy),
            ]
        )
        painter.drawPolygon(poly)
