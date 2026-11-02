"""
Main Window — Studio Desktop Application Shell
===============================================
Flagship desktop frame hosting the left navigation rail,
stacked modular views, global hotkeys, and system tray lifecycle.
Strictly zero emojis.
"""

from __future__ import annotations

import sys
from pathlib import Path

from PySide6.QtCore import QSettings, Qt
from PySide6.QtGui import QCloseEvent, QIcon, QKeySequence, QPixmap, QShortcut
from PySide6.QtWidgets import (
    QButtonGroup,
    QFrame,
    QHBoxLayout,
    QLabel,
    QMainWindow,
    QPushButton,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_ELEVATED,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_asset_path,
    get_icon,
    load_stylesheet,
)
from src.gui.tray_manager import TrayManager
from src.gui.views.analytics_view import AnalyticsView
from src.gui.views.dashboard_view import DashboardView
from src.gui.views.journal_view import JournalView
from src.gui.views.plain_stream_view import PlainStreamView
from src.gui.views.settings_view import SettingsView
from src.gui.widgets.cmd_k_modal import CmdKModal
from src.gui.widgets.compact_hud import CompactHudBar
from src.gui.widgets.frameless_titlebar import FramelessTitleBar


class MainWindow(QMainWindow):
    """Studio desktop shell for AI Voice Transcriber & English Coach."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)

        self._is_paused = False
        self._force_quit = False

        self._setup_window_properties()
        self._init_ui()
        self.hud = CompactHudBar(main_window=self)
        self._setup_shortcuts()
        self._setup_tray()
        self._connect_signals()

    def _setup_window_properties(self) -> None:
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint | Qt.WindowType.Window)
        self.setWindowTitle("AI Voice Transcriber & English Coach — Studio Edition")
        self.resize(1240, 800)
        self.setMinimumSize(1024, 680)

        # Restore geometry if saved
        settings = QSettings("VoiceCoach", "StudioApp")
        geo = settings.value("geometry")
        if geo:
            self.restoreGeometry(geo)

        # Set Application Icon
        icon_path = get_asset_path("app_icon.ico")
        if icon_path.exists():
            self.setWindowIcon(QIcon(str(icon_path)))

        # Load stylesheet
        sheet = load_stylesheet()
        if sheet:
            self.setStyleSheet(sheet)

    def _init_ui(self) -> None:
        central_widget = QWidget(self)
        self.setCentralWidget(central_widget)

        main_vbox = QVBoxLayout(central_widget)
        main_vbox.setContentsMargins(0, 0, 0, 0)
        main_vbox.setSpacing(0)

        # 1. Custom Frameless Titlebar
        self.title_bar = FramelessTitleBar(self)
        main_vbox.addWidget(self.title_bar)

        # 2. Main Content Body (Nav Rail + View Stack)
        body_widget = QWidget()
        root_layout = QHBoxLayout(body_widget)
        root_layout.setContentsMargins(0, 0, 0, 0)
        root_layout.setSpacing(0)

        # --- Left Navigation Rail ---
        self.nav_rail = QFrame()
        self.nav_rail.setFixedWidth(220)
        self.nav_rail.setStyleSheet(
            f"""
            QFrame {{
                background-color: {BG_PRIMARY};
                border-right: 1px solid {BORDER_SUBTLE};
            }}
            """
        )
        rail_layout = QVBoxLayout(self.nav_rail)
        rail_layout.setContentsMargins(14, 18, 14, 16)
        rail_layout.setSpacing(10)

        # 1. Brand Logo & Title Header
        brand_layout = QHBoxLayout()
        brand_layout.setSpacing(10)

        logo_path = get_asset_path("app_logo.png")
        self.logo_label = QLabel()
        if logo_path.exists():
            pix = QPixmap(str(logo_path)).scaled(34, 34, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
            self.logo_label.setPixmap(pix)
        else:
            self.logo_label.setPixmap(get_icon("fa5s.wave-square", color=ACCENT_PRIMARY).pixmap(32, 32))
        brand_layout.addWidget(self.logo_label)

        brand_text_layout = QVBoxLayout()
        brand_text_layout.setSpacing(1)
        brand_title = QLabel("VOICE COACH")
        brand_title.setStyleSheet("font-size: 13px; font-weight: 800; letter-spacing: 0.6px; color: #F9FAFB;")
        brand_sub = QLabel("STUDIO PRO")
        brand_sub.setStyleSheet("font-size: 10px; font-weight: 600; color: #3B82F6; letter-spacing: 1px;")
        brand_text_layout.addWidget(brand_title)
        brand_text_layout.addWidget(brand_sub)
        brand_layout.addLayout(brand_text_layout)
        brand_layout.addStretch()

        rail_layout.addLayout(brand_layout)
        rail_layout.addSpacing(16)

        # 2. Navigation Buttons
        self.nav_group = QButtonGroup(self)
        self.nav_group.setExclusive(True)

        nav_items = [
            ("LIVE MONITOR", "fa5s.broadcast-tower", 0),
            ("FULL TEXT STREAM", "fa5s.align-left", 1),
            ("LEARNING JOURNAL", "fa5s.book-open", 2),
            ("HARDWARE METRICS", "fa5s.chart-line", 3),
            ("SYSTEM SETTINGS", "fa5s.cog", 4),
        ]

        self.nav_buttons = []
        for text, icon_name, index in nav_items:
            btn = QPushButton(f"  {text}")
            btn.setCheckable(True)
            btn.setIcon(get_icon(icon_name, color=TEXT_SECONDARY))
            btn.setStyleSheet(
                f"""
                QPushButton {{
                    background-color: transparent;
                    color: {TEXT_SECONDARY};
                    text-align: left;
                    padding: 10px 14px;
                    border: 1px solid transparent;
                    border-radius: 6px;
                    font-size: 11px;
                    font-weight: 600;
                    letter-spacing: 0.5px;
                }}
                QPushButton:hover {{
                    background-color: {BG_SURFACE};
                    color: {TEXT_PRIMARY};
                    border: 1px solid {BORDER_SUBTLE};
                }}
                QPushButton:checked {{
                    background-color: {BG_ELEVATED};
                    color: {ACCENT_PRIMARY};
                    border: 1px solid {ACCENT_PRIMARY};
                }}
                """
            )
            btn.clicked.connect(lambda checked, idx=index: self.switch_view(idx))
            self.nav_group.addButton(btn, index)
            self.nav_buttons.append(btn)
            rail_layout.addWidget(btn)

        self.nav_buttons[0].setChecked(True)
        rail_layout.addStretch()

        # 3. Bottom Listening Status & Quick Mute
        status_box = QFrame()
        status_box.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 6px; padding: 6px;"
        )
        s_layout = QVBoxLayout(status_box)
        s_layout.setContentsMargins(8, 8, 8, 8)
        s_layout.setSpacing(6)

        s_indicator_row = QHBoxLayout()
        s_indicator_row.setSpacing(6)

        self.status_dot = QLabel()
        self.status_dot.setFixedSize(8, 8)
        self.status_dot.setStyleSheet(f"background-color: {STATUS_ACTIVE}; border-radius: 4px;")
        s_indicator_row.addWidget(self.status_dot)

        self.status_text = QLabel("LISTENING")
        self.status_text.setStyleSheet(f"color: {STATUS_ACTIVE}; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;")
        s_indicator_row.addWidget(self.status_text)
        s_indicator_row.addStretch()
        s_layout.addLayout(s_indicator_row)

        self.mute_rail_btn = QPushButton("MUTE (CTRL+ALT+M)")
        self.mute_rail_btn.setProperty("class", "btnSecondary")
        self.mute_rail_btn.setIcon(get_icon("fa5s.microphone-slash", color=STATUS_PAUSED))
        self.mute_rail_btn.clicked.connect(self.toggle_mute)
        s_layout.addWidget(self.mute_rail_btn)

        rail_layout.addWidget(status_box)
        root_layout.addWidget(self.nav_rail)

        # --- Right Stacked Content Area ---
        self.stack = QStackedWidget(self)
        self.stack.setStyleSheet(f"background-color: {BG_PRIMARY};")

        self.view_dashboard = DashboardView(self)
        self.view_plain = PlainStreamView(self)
        self.view_journal = JournalView(parent=self)
        self.view_analytics = AnalyticsView(self)
        self.view_settings = SettingsView(parent=self)

        self.stack.addWidget(self.view_dashboard)   # Index 0
        self.stack.addWidget(self.view_plain)       # Index 1
        self.stack.addWidget(self.view_journal)     # Index 2
        self.stack.addWidget(self.view_analytics)   # Index 3
        self.stack.addWidget(self.view_settings)    # Index 4

        root_layout.addWidget(self.stack, stretch=1)
        main_vbox.addWidget(body_widget, stretch=1)

        self._setup_command_palette()

    def _setup_command_palette(self) -> None:
        """Initialize CmdKModal and register global actions."""
        self.cmd_k = CmdKModal(self)
        self.cmd_k.register_command("Jump to Live Monitor", "Navigation", "Ctrl+1", "fa5s.broadcast-tower", lambda: self.switch_view(0))
        self.cmd_k.register_command("Jump to Full Text Stream", "Navigation", "Ctrl+2", "fa5s.align-left", lambda: self.switch_view(1))
        self.cmd_k.register_command("Jump to Learning Journal", "Navigation", "Ctrl+3", "fa5s.book-open", lambda: self.switch_view(2))
        self.cmd_k.register_command("Jump to Hardware Metrics", "Navigation", "Ctrl+4", "fa5s.chart-line", lambda: self.switch_view(3))
        self.cmd_k.register_command("Jump to System Settings", "Navigation", "Ctrl+5", "fa5s.cog", lambda: self.switch_view(4))
        self.cmd_k.register_command("Toggle Mute Microphone", "Audio", "Ctrl+Alt+M", "fa5s.microphone-slash", self.toggle_mute)
        self.cmd_k.register_command("Toggle Compact Floating HUD", "HUD", "Alt+H", "fa5s.window-restore", self.toggle_compact_hud)
        self.cmd_k.register_command("Hot-Swap Whisper: small", "Model", "", "fa5s.bolt", lambda: bridge.model_reload_requested.emit("small"))
        self.cmd_k.register_command("Hot-Swap Whisper: large-v3-turbo", "Model", "", "fa5s.bolt", lambda: bridge.model_reload_requested.emit("large-v3-turbo"))
        self.cmd_k.register_command("Reload Settings Defaults", "System", "", "fa5s.sync-alt", self.view_settings.load_settings)
        self.cmd_k.register_command("Export Transcript to .TXT", "Export", "", "fa5s.file-download", self.view_plain._export_txt)
        self.cmd_k.register_command("Quit Voice Coach Pro", "System", "Alt+F4", "fa5s.power-off", self.force_exit)

    def open_command_palette(self) -> None:
        """Display universal command palette centered on screen."""
        self.cmd_k.show_centered(self)

    def toggle_compact_hud(self) -> None:
        """Toggle always-on-top, screen-share stealth mini-bar."""
        if self.hud.isVisible():
            self.hud.hide()
        else:
            screen = self.screen() or QApplication.primaryScreen()
            if screen is not None:
                geo = screen.availableGeometry()
                self.hud.move(geo.x() + (geo.width() - self.hud.width()) // 2, geo.y() + 16)
            self.hud.show()

    def _setup_shortcuts(self) -> None:
        self.hotkey_mute = QShortcut(QKeySequence("Ctrl+Alt+M"), self)
        self.hotkey_mute.activated.connect(self.toggle_mute)

        self.hotkey_cmdk = QShortcut(QKeySequence("Ctrl+K"), self)
        self.hotkey_cmdk.activated.connect(self.open_command_palette)

        self.hotkey_hud = QShortcut(QKeySequence("Alt+H"), self)
        self.hotkey_hud.activated.connect(self.toggle_compact_hud)

        self.hotkey_j = QShortcut(QKeySequence("J"), self)
        self.hotkey_j.activated.connect(self._navigate_next_flagged)

        self.hotkey_k = QShortcut(QKeySequence("K"), self)
        self.hotkey_k.activated.connect(self._navigate_prev_flagged)

        for i in range(5):
            sc = QShortcut(QKeySequence(f"Ctrl+{i+1}"), self)
            sc.activated.connect(lambda idx=i: self.switch_view(idx))

    def _get_flagged_cards(self) -> list:
        cards = list(self.view_dashboard._cards_by_id.values())
        return [c for c in cards if c.card_state != "fluent"]

    def _navigate_next_flagged(self) -> None:
        flagged = self._get_flagged_cards()
        if not flagged:
            return
        # Find currently expanded or focused card
        current_idx = -1
        for idx, c in enumerate(flagged):
            if c.is_expanded or c.hasFocus():
                current_idx = idx
                break
        next_idx = (current_idx + 1) % len(flagged)
        card = flagged[next_idx]
        card.setFocus()
        if not card.is_expanded:
            card.toggle_expand()

    def _navigate_prev_flagged(self) -> None:
        flagged = self._get_flagged_cards()
        if not flagged:
            return
        current_idx = 0
        for idx, c in enumerate(flagged):
            if c.is_expanded or c.hasFocus():
                current_idx = idx
                break
        prev_idx = (current_idx - 1 + len(flagged)) % len(flagged)
        card = flagged[prev_idx]
        card.setFocus()
        if not card.is_expanded:
            card.toggle_expand()

    def _setup_tray(self) -> None:
        self.tray = TrayManager(self)
        self.tray.show()

    def _connect_signals(self) -> None:
        bridge.status_changed.connect(self._on_status_changed)

    def switch_view(self, index: int) -> None:
        """Switch current active view in QStackedWidget."""
        if 0 <= index < self.stack.count():
            self.stack.setCurrentIndex(index)
            if index < len(self.nav_buttons):
                self.nav_buttons[index].setChecked(True)
            if index == 2:
                # Refresh journal entries whenever user navigates to journal
                self.view_journal.refresh_log_files()

    def toggle_mute(self) -> None:
        """Toggle active listening state across the application."""
        self._is_paused = not self._is_paused
        bridge.status_changed.emit(self._is_paused)

    def _on_status_changed(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        if is_paused:
            self.status_dot.setStyleSheet(f"background-color: {STATUS_PAUSED}; border-radius: 4px;")
            self.status_text.setText("MUTED")
            self.status_text.setStyleSheet(f"color: {STATUS_PAUSED}; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;")
            self.mute_rail_btn.setText("RESUME")
            self.mute_rail_btn.setIcon(get_icon("fa5s.microphone", color=STATUS_ACTIVE))
        else:
            self.status_dot.setStyleSheet(f"background-color: {STATUS_ACTIVE}; border-radius: 4px;")
            self.status_text.setText("LISTENING")
            self.status_text.setStyleSheet(f"color: {STATUS_ACTIVE}; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;")
            self.mute_rail_btn.setText("MUTE (CTRL+ALT+M)")
            self.mute_rail_btn.setIcon(get_icon("fa5s.microphone-slash", color=STATUS_PAUSED))

    def show_and_activate(self) -> None:
        """Restore window from tray, unminimize, and bring to focus."""
        self.showNormal()
        self.activateWindow()
        self.raise_()

    def force_exit(self) -> None:
        """Explicit exit triggered from tray or quit menu."""
        self._force_quit = True
        try:
            self.hud.close()
        except Exception:
            pass
        self.tray.hide()
        self.close()

    def closeEvent(self, event: QCloseEvent) -> None:
        """Minimize to system tray on window close unless explicitly quitting."""
        settings = QSettings("VoiceCoach", "StudioApp")
        settings.setValue("geometry", self.saveGeometry())

        if self._force_quit:
            event.accept()
        else:
            event.ignore()
            self.hide()
            if self.tray.isVisible():
                self.tray.showMessage(
                    "AI English Coach",
                    "Voice Coach is still running 24/7 in your system tray.\nDouble-click the tray icon to restore.",
                    QIcon(str(get_asset_path("app_icon.ico"))),
                    2500,
                )
