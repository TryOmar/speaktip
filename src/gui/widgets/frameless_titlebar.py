"""
Frameless Title Bar Widget
==========================
Custom dark studio title bar for seamless frameless window integration.
Supports window dragging, double-click to maximize, status pill, and window controls.
Strictly zero emojis.
"""

from __future__ import annotations

from typing import TYPE_CHECKING
from PySide6.QtCore import QPoint, Qt
from PySide6.QtGui import QIcon, QMouseEvent, QPixmap
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QWidget,
)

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

if TYPE_CHECKING:
    from src.gui.main_window import MainWindow


class FramelessTitleBar(QFrame):
    """Custom obsidian dark title bar for MainWindow."""

    def __init__(self, main_window: MainWindow) -> None:
        super().__init__(main_window)
        self.main_window = main_window
        self._drag_pos: QPoint | None = None

        self.setFixedHeight(38)
        self.setStyleSheet(
            f"""
            QFrame {{
                background-color: {BG_PRIMARY};
                border-bottom: 1px solid {BORDER_SUBTLE};
            }}
            """
        )

        layout = QHBoxLayout(self)
        layout.setContentsMargins(12, 0, 8, 0)
        layout.setSpacing(10)

        # 1. App Icon
        icon_path = get_asset_path("app_logo.png")
        icon_lbl = QLabel()
        if icon_path.exists():
            pix = QPixmap(str(icon_path)).scaled(
                18, 18, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation
            )
            icon_lbl.setPixmap(pix)
        else:
            icon_lbl.setPixmap(get_icon("fa5s.wave-square", color=ACCENT_PRIMARY).pixmap(16, 16))
        layout.addWidget(icon_lbl)

        # 2. Window Title
        self.title_lbl = QLabel("VOICE COACH PRO")
        self.title_lbl.setStyleSheet(
            f"color: {TEXT_PRIMARY}; font-size: 11px; font-weight: 800; letter-spacing: 0.8px;"
        )
        layout.addWidget(self.title_lbl)

        # 3. Status Pill
        self.status_pill = QLabel("ACTIVE")
        self.status_pill.setStyleSheet(
            "background-color: rgba(16, 185, 129, 0.15); color: #10B981; "
            "border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 9px; "
            "padding: 1px 8px; font-size: 9px; font-weight: 700; letter-spacing: 0.5px;"
        )
        layout.addWidget(self.status_pill)

        # 3b. Flow State Milestone Pill
        self.flow_pill = QLabel("FLOW STATE • 100% CLEAN")
        self.flow_pill.setStyleSheet(
            "background-color: rgba(16, 185, 129, 0.12); color: #10B981; "
            "border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 9px; "
            "padding: 1px 8px; font-size: 9px; font-weight: 700; letter-spacing: 0.5px;"
        )
        layout.addWidget(self.flow_pill)

        layout.addStretch()

        # 4. HUD Mini-Bar Trigger Button
        self.hud_btn = QPushButton("HUD (ALT+H)")
        self.hud_btn.setStyleSheet(
            f"""
            QPushButton {{
                background: {BG_SURFACE};
                color: {TEXT_SECONDARY};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 4px;
                padding: 2px 8px;
                font-size: 10px;
                font-weight: 600;
            }}
            QPushButton:hover {{
                border-color: {ACCENT_PRIMARY};
                color: {TEXT_PRIMARY};
            }}
            """
        )
        self.hud_btn.clicked.connect(self.main_window.toggle_compact_hud)
        layout.addWidget(self.hud_btn)

        # 4b. Command Palette Hint Button
        self.cmd_k_btn = QPushButton("COMMANDS (CTRL+K)")
        self.cmd_k_btn.setStyleSheet(
            f"""
            QPushButton {{
                background: {BG_SURFACE};
                color: {TEXT_SECONDARY};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 4px;
                padding: 2px 8px;
                font-size: 10px;
                font-weight: 600;
            }}
            QPushButton:hover {{
                border-color: {ACCENT_PRIMARY};
                color: {TEXT_PRIMARY};
            }}
            """
        )
        self.cmd_k_btn.clicked.connect(self.main_window.open_command_palette)
        layout.addWidget(self.cmd_k_btn)

        # 5. Window Controls
        ctrl_btn_style = (
            f"""
            QPushButton {{
                background: transparent;
                border: none;
                border-radius: 4px;
                width: 26px;
                height: 24px;
            }}
            QPushButton:hover {{
                background-color: {BG_SURFACE};
            }}
            """
        )

        self.btn_min = QPushButton()
        self.btn_min.setIcon(get_icon("fa5s.minus", color=TEXT_SECONDARY, scale_factor=0.7))
        self.btn_min.setStyleSheet(ctrl_btn_style)
        self.btn_min.clicked.connect(self.main_window.showMinimized)
        layout.addWidget(self.btn_min)

        self.btn_max = QPushButton()
        self.btn_max.setIcon(get_icon("fa5s.square", color=TEXT_SECONDARY, scale_factor=0.6))
        self.btn_max.setStyleSheet(ctrl_btn_style)
        self.btn_max.clicked.connect(self._toggle_maximize)
        layout.addWidget(self.btn_max)

        self.btn_close = QPushButton()
        self.btn_close.setIcon(get_icon("fa5s.times", color=TEXT_SECONDARY, scale_factor=0.8))
        self.btn_close.setStyleSheet(
            f"""
            QPushButton {{
                background: transparent;
                border: none;
                border-radius: 4px;
                width: 26px;
                height: 24px;
            }}
            QPushButton:hover {{
                background-color: #EF4444;
            }}
            """
        )
        self.btn_close.clicked.connect(self.main_window.close)
        layout.addWidget(self.btn_close)

        bridge.status_changed.connect(self._on_status_changed)
        bridge.telemetry_updated.connect(self._on_telemetry_updated)

    def _on_telemetry_updated(self, telem: object) -> None:
        accuracy = getattr(telem, "english_accuracy_percent", 100.0)
        if accuracy >= 95.0:
            self.flow_pill.setText(f"FLOW STATE • {accuracy:.1f}% CLEAN")
            self.flow_pill.show()
        else:
            self.flow_pill.hide()

    def _on_status_changed(self, is_paused: bool) -> None:
        if is_paused:
            self.status_pill.setText("MUTED")
            self.status_pill.setStyleSheet(
                "background-color: rgba(245, 158, 11, 0.15); color: #F59E0B; "
                "border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 9px; "
                "padding: 1px 8px; font-size: 9px; font-weight: 700; letter-spacing: 0.5px;"
            )
        else:
            self.status_pill.setText("ACTIVE")
            self.status_pill.setStyleSheet(
                "background-color: rgba(16, 185, 129, 0.15); color: #10B981; "
                "border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 9px; "
                "padding: 1px 8px; font-size: 9px; font-weight: 700; letter-spacing: 0.5px;"
            )

    def _toggle_maximize(self) -> None:
        if self.main_window.isMaximized():
            self.main_window.showNormal()
            self.btn_max.setIcon(get_icon("fa5s.square", color=TEXT_SECONDARY, scale_factor=0.6))
        else:
            self.main_window.showMaximized()
            self.btn_max.setIcon(get_icon("fa5s.clone", color=TEXT_SECONDARY, scale_factor=0.6))

    # --- Window dragging logic ---
    def mousePressEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_pos = event.globalPosition().toPoint() - self.main_window.frameGeometry().topLeft()
            event.accept()

    def mouseMoveEvent(self, event: QMouseEvent) -> None:
        if event.buttons() == Qt.MouseButton.LeftButton and self._drag_pos is not None:
            if not self.main_window.isMaximized():
                self.main_window.move(event.globalPosition().toPoint() - self._drag_pos)
                event.accept()

    def mouseReleaseEvent(self, event: QMouseEvent) -> None:
        self._drag_pos = None

    def mouseDoubleClickEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._toggle_maximize()
