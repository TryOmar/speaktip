"""
Metric Card Widget
==================
Clean telemetry card showing a vector icon, label, and large readout.
"""

from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import QFrame, QHBoxLayout, QLabel, QVBoxLayout

from src.gui.theme import BORDER_SUBTLE, TEXT_PRIMARY, TEXT_SECONDARY, get_icon, theme_manager


class MetricCard(QFrame):
    """Reusable telemetry display card."""

    def __init__(
        self,
        title: str,
        initial_value: str = "--",
        icon_name: str = "fa5s.chart-bar",
        icon_color: str = "#3B82F6",
        unit: str = "",
        parent: QFrame | None = None,
    ) -> None:
        super().__init__(parent)
        self.setObjectName("MetricCard")

        self._unit = unit
        self._icon_name = icon_name
        self._icon_color = icon_color

        # Main vertical layout
        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 12, 14, 12)
        layout.setSpacing(6)

        # Header: Icon + Title
        header_layout = QHBoxLayout()
        header_layout.setContentsMargins(0, 0, 0, 0)
        header_layout.setSpacing(8)

        self.icon_label = QLabel()
        self.icon_label.setPixmap(get_icon(icon_name, color=icon_color, scale_factor=0.9).pixmap(16, 16))
        header_layout.addWidget(self.icon_label)

        self.title_label = QLabel(title.upper())
        self.title_label.setObjectName("CardTitle")
        header_layout.addWidget(self.title_label)
        header_layout.addStretch()

        layout.addLayout(header_layout)

        # Value readout
        value_layout = QHBoxLayout()
        value_layout.setContentsMargins(0, 0, 0, 0)
        value_layout.setSpacing(4)

        self.value_label = QLabel(initial_value)
        self.value_label.setObjectName("CardValue")
        value_layout.addWidget(self.value_label)

        if unit:
            self.unit_label = QLabel(unit)
            self.unit_label.setObjectName("MutedText")
            self.unit_label.setStyleSheet("font-size: 13px; font-weight: 500;")
            value_layout.addWidget(self.unit_label)

        value_layout.addStretch()
        layout.addLayout(value_layout)

    def set_value(self, value: str) -> None:
        """Update the displayed metric value."""
        self.value_label.setText(value)

    def refresh_theme(self) -> None:
        """Update icon pixmap with active theme color."""
        pal = theme_manager.get_palette()
        resolved_color = pal.get(self._icon_color, self._icon_color)
        self.icon_label.setPixmap(get_icon(self._icon_name, color=resolved_color, scale_factor=0.9).pixmap(16, 16))
