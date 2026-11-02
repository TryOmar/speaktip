"""
System Tray Manager
===================
Native Windows system tray integration using QSystemTrayIcon.
Operates within the single PySide6 application event loop.
Strictly zero emojis.
"""

from __future__ import annotations

from typing import TYPE_CHECKING
from PySide6.QtCore import Qt
from PySide6.QtGui import QAction, QIcon
from PySide6.QtWidgets import QMenu, QSystemTrayIcon

from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_asset_path,
    get_icon,
    get_logo_path,
    get_logo_pixmap,
    theme_manager,
)

if TYPE_CHECKING:
    from src.gui.main_window import MainWindow


class TrayManager(QSystemTrayIcon):
    """Manages the Windows taskbar system tray icon and context menu."""

    def __init__(self, main_window: MainWindow) -> None:
        icon_path = get_asset_path("app_icon.ico")
        if icon_path.exists():
            icon = QIcon(str(icon_path))
        else:
            icon = get_icon("fa5s.microphone", color=STATUS_ACTIVE)

        super().__init__(icon, main_window)
        self.main_window = main_window
        self._is_paused = False

        self._init_menu()
        self._connect_signals()

        self.activated.connect(self._on_tray_activated)
        self.setToolTip("AI Voice Transcriber & English Coach - Active")

    def _init_menu(self) -> None:
        self.menu = QMenu()

        # 1. Open Dashboard
        self.act_show = QAction("SHOW STUDIO DASHBOARD", self)
        self.act_show.triggered.connect(self._show_dashboard)
        self.menu.addAction(self.act_show)

        # 2. Toggle Mute
        self.act_mute = QAction("MUTE LISTENING (CTRL+ALT+M)", self)
        self.act_mute.triggered.connect(self.main_window.toggle_mute)
        self.menu.addAction(self.act_mute)

        self.menu.addSeparator()

        # 3. Quick Navigate: Full Text Stream
        self.act_stream = QAction("FULL TEXT STREAM", self)
        self.act_stream.triggered.connect(lambda: self._navigate_to(1))
        self.menu.addAction(self.act_stream)

        # 4. Quick Navigate: Journal
        self.act_journal = QAction("LEARNING JOURNAL", self)
        self.act_journal.triggered.connect(lambda: self._navigate_to(2))
        self.menu.addAction(self.act_journal)

        # 5. Quick Navigate: Telemetry
        self.act_telemetry = QAction("HARDWARE TELEMETRY", self)
        self.act_telemetry.triggered.connect(lambda: self._navigate_to(3))
        self.menu.addAction(self.act_telemetry)

        # 6. Quick Navigate: Settings
        self.act_settings = QAction("SYSTEM SETTINGS", self)
        self.act_settings.triggered.connect(lambda: self._navigate_to(4))
        self.menu.addAction(self.act_settings)

        self.menu.addSeparator()

        # 7. Exit
        self.act_exit = QAction("EXIT VOICE COACH", self)
        self.act_exit.triggered.connect(self.main_window.force_exit)
        self.menu.addAction(self.act_exit)

        self.setContextMenu(self.menu)
        self.refresh_theme()

    def refresh_theme(self) -> None:
        """Update context menu stylesheet and icons to match active theme."""
        pal = theme_manager.get_palette()
        bg_card = pal.get("BG_CARD", "#111827")
        text_pri = pal.get("TEXT_PRIMARY", "#F9FAFB")
        border_subtle = pal.get("BORDER_SUBTLE", "#263042")
        bg_hover = pal.get("BG_CARD_HOVER", "#1F2937")
        accent = pal.get("ACCENT_PRIMARY", "#3B82F6")

        self.menu.setStyleSheet(
            f"""
            QMenu {{
                background-color: {bg_card};
                color: {text_pri};
                border: 1px solid {border_subtle};
                border-radius: 6px;
                padding: 4px;
            }}
            QMenu::item {{
                padding: 6px 20px 6px 12px;
                border-radius: 4px;
                font-size: 11px;
                font-weight: 600;
                color: {text_pri};
            }}
            QMenu::item:selected {{
                background-color: {bg_hover};
                color: {accent};
            }}
            QMenu::separator {{
                height: 1px;
                background: {border_subtle};
                margin: 4px 6px;
            }}
            """
        )

        self.act_show.setIcon(get_icon("fa5s.desktop", color=accent))
        if self._is_paused:
            self.act_mute.setIcon(get_icon("fa5s.microphone", color=pal.get("STATUS_ACTIVE", "#10B981")))
        else:
            self.act_mute.setIcon(get_icon("fa5s.microphone-slash", color=pal.get("STATUS_PAUSED", "#F59E0B")))
        self.act_stream.setIcon(get_icon("fa5s.align-left", color=text_pri))
        self.act_journal.setIcon(get_icon("fa5s.book-open", color=text_pri))
        self.act_telemetry.setIcon(get_icon("fa5s.chart-line", color=text_pri))
        self.act_settings.setIcon(get_icon("fa5s.cog", color=text_pri))
        self.act_exit.setIcon(get_icon("fa5s.power-off", color=pal.get("STATUS_ERROR", "#EF4444")))

        # Update tray icon to adaptive logo pixmap
        logo_pix = get_logo_pixmap(width=32, height=32)
        if not logo_pix.isNull():
            self.setIcon(QIcon(logo_pix))

    def _connect_signals(self) -> None:
        bridge.status_changed.connect(self._on_status_changed)

    def _on_status_changed(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        if is_paused:
            self.setToolTip("AI Voice Transcriber & English Coach - Paused / Muted")
            self.act_mute.setText("RESUME LISTENING (CTRL+ALT+M)")
            self.act_mute.setIcon(get_icon("fa5s.microphone", color=STATUS_ACTIVE))
        else:
            self.setToolTip("AI Voice Transcriber & English Coach - Active")
            self.act_mute.setText("MUTE LISTENING (CTRL+ALT+M)")
            self.act_mute.setIcon(get_icon("fa5s.microphone-slash", color=STATUS_PAUSED))

    def _show_dashboard(self) -> None:
        self.main_window.switch_view(0)
        self.main_window.show_and_activate()

    def _navigate_to(self, view_index: int) -> None:
        self.main_window.switch_view(view_index)
        self.main_window.show_and_activate()

    def _on_tray_activated(self, reason: QSystemTrayIcon.ActivationReason) -> None:
        if reason in (
            QSystemTrayIcon.ActivationReason.Trigger,
            QSystemTrayIcon.ActivationReason.DoubleClick,
        ):
            if self.main_window.isVisible():
                self.main_window.hide()
            else:
                self.main_window.show_and_activate()
