"""
Main Window — Studio Desktop Application Shell
===============================================
Speechify & Whisper Flow inspired flagship desktop shell hosting:
- 220px Left Navigation Rail with clean vector icons
- Lower sidebar Fluency Accelerator milestone card
- 1-Click Theme Switcher (Obsidian Dark <-> Whisper Light)
- Screen-Share Stealth HUD (Alt+H) integration
- Stacked modular views, global shortcuts, and system tray lifecycle.
Strictly zero emojis.
"""

from __future__ import annotations

import sys
from pathlib import Path

from PySide6.QtCore import QSettings, Qt
from PySide6.QtGui import QCloseEvent, QIcon, QKeySequence, QPixmap, QShortcut
from PySide6.QtWidgets import (
    QApplication,
    QButtonGroup,
    QFrame,
    QHBoxLayout,
    QLabel,
    QMainWindow,
    QProgressBar,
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
    FONT_MONO,
    FONT_UI,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_asset_path,
    get_icon,
    get_logo_pixmap,
    load_stylesheet,
    theme_manager,
)
from src.gui.tray_manager import TrayManager
from src.gui.views.ai_analytics_view import AIAnalyticsView
from src.gui.views.analytics_view import AnalyticsView
from src.gui.views.dashboard_view import DashboardView
from src.gui.views.journal_view import JournalView
from src.gui.views.plain_stream_view import PlainStreamView
from src.gui.views.settings_view import SettingsView
from src.gui.widgets.cmd_k_modal import CmdKModal
from src.gui.widgets.frameless_titlebar import FramelessTitleBar
from src.gui.widgets.stealth_hud import StealthHUDWindow
from src.gui.widgets.theme_toggle_button import ThemeToggleButton


class MainWindow(QMainWindow):
    """Studio desktop shell for AI Voice Transcriber & English Coach."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)

        self._is_paused = False
        self._force_quit = False

        self._setup_window_properties()
        self._init_ui()
        self.hud = StealthHUDWindow()
        self._setup_shortcuts()
        self._setup_tray()
        self._connect_signals()

    def _setup_window_properties(self) -> None:
        self.setWindowFlags(Qt.WindowType.FramelessWindowHint | Qt.WindowType.Window)
        self.setWindowTitle("AI Voice Transcriber & English Coach — Studio Edition")
        self.resize(1260, 820)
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

        # ── Left Navigation Rail (Speechify Benchmark: 220px fixed) ──
        self.nav_rail = QFrame()
        self.nav_rail.setObjectName("LeftNavRail")
        self.nav_rail.setFixedWidth(220)

        rail_layout = QVBoxLayout(self.nav_rail)
        rail_layout.setContentsMargins(14, 18, 14, 16)
        rail_layout.setSpacing(10)

        # Brand Header (Soundwave icon + Title)
        brand_layout = QHBoxLayout()
        brand_layout.setSpacing(10)

        self.logo_label = QLabel()
        self.logo_label.setPixmap(get_logo_pixmap(width=32, height=32))
        brand_layout.addWidget(self.logo_label)

        brand_text_layout = QVBoxLayout()
        brand_text_layout.setSpacing(1)
        brand_title = QLabel("Voice Coach Pro")
        brand_title.setObjectName("BrandTitle")
        brand_sub = QLabel("Speechify & Flow Edition")
        brand_sub.setObjectName("BrandSubtitle")
        brand_text_layout.addWidget(brand_title)
        brand_text_layout.addWidget(brand_sub)
        brand_layout.addLayout(brand_text_layout)
        brand_layout.addStretch()

        rail_layout.addLayout(brand_layout)
        rail_layout.addSpacing(12)

        # Navigation Buttons (Speechify / Whisper Flow style)
        self.nav_group = QButtonGroup(self)
        self.nav_group.setExclusive(True)

        nav_items = [
            ("Home / Live Feed", "fa5s.home", 0),
            ("Plain Text Stream", "fa5s.align-left", 1),
            ("Grammar Journal", "fa5s.book-open", 2),
            ("Hardware Metrics", "fa5s.chart-bar", 3),
            ("System Settings", "fa5s.cog", 4),
            ("AI Requests & Quotas", "fa5s.brain", 5),
        ]

        self.nav_buttons = []
        for text, icon_name, index in nav_items:
            btn = QPushButton(f"  {text}")
            btn.setObjectName("NavButton")
            btn.setCheckable(True)
            btn.setIcon(get_icon(icon_name, TEXT_SECONDARY))
            btn.clicked.connect(lambda checked, idx=index: self.switch_view(idx))
            self.nav_group.addButton(btn, index)
            self.nav_buttons.append(btn)
            rail_layout.addWidget(btn)

        self.nav_buttons[0].setChecked(True)
        rail_layout.addStretch()

        # Lower Sidebar "Fluency Milestone Card" (Whisper Flow Trial Style)
        self.milestone_card = QFrame()
        self.milestone_card.setObjectName("MilestoneCard")
        mc_layout = QVBoxLayout(self.milestone_card)
        mc_layout.setContentsMargins(10, 10, 10, 10)
        mc_layout.setSpacing(6)

        lbl_mc_title = QLabel("FLUENCY ACCELERATOR")
        lbl_mc_title.setObjectName("CardTitle")
        mc_layout.addWidget(lbl_mc_title)

        self.lbl_milestone_val = QLabel("96.4% Clean Utterances")
        self.lbl_milestone_val.setObjectName("CardValue")
        mc_layout.addWidget(self.lbl_milestone_val)

        self.milestone_bar = QProgressBar()
        self.milestone_bar.setRange(0, 100)
        self.milestone_bar.setValue(96)
        self.milestone_bar.setTextVisible(False)
        self.milestone_bar.setFixedHeight(6)
        mc_layout.addWidget(self.milestone_bar)

        rail_layout.addWidget(self.milestone_card)
        rail_layout.addSpacing(6)

        # Bottom Footer: 1-Click Vector Theme Switcher & Quick Mute
        footer_layout = QVBoxLayout()
        footer_layout.setSpacing(8)

        self.btn_theme_toggle = ThemeToggleButton(self)
        self.btn_theme_toggle.clicked.connect(self._toggle_theme)
        footer_layout.addWidget(self.btn_theme_toggle)

        self.status_text = QLabel("LISTENING")
        self.status_text.hide()

        self.mute_rail_btn = QPushButton("Status: Listening")
        self.mute_rail_btn.setObjectName("NavButton")
        self.mute_rail_btn.setIcon(get_icon("fa5s.microphone", STATUS_ACTIVE))
        self.mute_rail_btn.clicked.connect(self.toggle_mute)
        footer_layout.addWidget(self.mute_rail_btn)

        rail_layout.addLayout(footer_layout)
        root_layout.addWidget(self.nav_rail)

        # ── Right Stacked Content Area ──
        self.stack = QStackedWidget(self)
        self.stack.setObjectName("CentralWorkspace")

        self.view_dashboard = DashboardView(self)
        self.view_plain = PlainStreamView(self)
        self.view_journal = JournalView(parent=self)
        self.view_analytics = AnalyticsView(self)
        self.view_settings = SettingsView(parent=self)
        self.view_ai_analytics = AIAnalyticsView(parent=self)

        self.stack.addWidget(self.view_dashboard)   # Index 0
        self.stack.addWidget(self.view_plain)       # Index 1
        self.stack.addWidget(self.view_journal)     # Index 2
        self.stack.addWidget(self.view_analytics)   # Index 3
        self.stack.addWidget(self.view_settings)    # Index 4
        self.stack.addWidget(self.view_ai_analytics) # Index 5

        root_layout.addWidget(self.stack, stretch=1)
        main_vbox.addWidget(body_widget, stretch=1)

        self._setup_command_palette()

    def _setup_command_palette(self) -> None:
        """Initialize CmdKModal and register global actions."""
        self.cmd_k = CmdKModal(self)
        self.cmd_k.register_command("Jump to Live Monitor", "Navigation", "Ctrl+1", "fa5s.home", lambda: self.switch_view(0))
        self.cmd_k.register_command("Jump to Plain Text Stream", "Navigation", "Ctrl+2", "fa5s.align-left", lambda: self.switch_view(1))
        self.cmd_k.register_command("Jump to Learning Journal", "Navigation", "Ctrl+3", "fa5s.book-open", lambda: self.switch_view(2))
        self.cmd_k.register_command("Jump to Hardware Metrics", "Navigation", "Ctrl+4", "fa5s.chart-bar", lambda: self.switch_view(3))
        self.cmd_k.register_command("Jump to System Settings", "Navigation", "Ctrl+5", "fa5s.cog", lambda: self.switch_view(4))
        self.cmd_k.register_command("Jump to AI Requests & Quotas", "Navigation", "Ctrl+6", "fa5s.brain", lambda: self.switch_view(5))
        self.cmd_k.register_command("Toggle Mute Microphone", "Audio", "Ctrl+Alt+M", "fa5s.microphone-slash", self.toggle_mute)
        self.cmd_k.register_command("Toggle Stealth Floating HUD", "HUD", "Alt+H", "fa5s.external-link-alt", self.toggle_compact_hud)
        self.cmd_k.register_command("Toggle Theme (Dark / Light)", "Appearance", "", "fa5s.adjust", self._toggle_theme)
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
        self.hud.toggle_visibility()

    def _toggle_theme(self) -> None:
        """Toggle active theme between Dark Obsidian and Whisper Light."""
        new_mode = theme_manager.toggle_theme(self)
        is_dark = (theme_manager.current_mode == "dark")
        if hasattr(self.view_dashboard, "set_theme"):
            self.view_dashboard.set_theme(is_dark)
        elif hasattr(self.view_dashboard.waveform, "set_theme"):
            self.view_dashboard.waveform.set_theme(is_dark)
        self.refresh_theme()

    def refresh_theme(self) -> None:
        """Propagate active theme across brand logo, title bar, controls, views, and tray."""
        pal = theme_manager.get_palette()
        mode = theme_manager.current_mode
        is_dark = (theme_manager.current_mode == "dark")

        if hasattr(self.view_dashboard, "set_theme"):
            self.view_dashboard.set_theme(is_dark)
        elif hasattr(self.view_dashboard.waveform, "set_theme"):
            self.view_dashboard.waveform.set_theme(is_dark)

        if hasattr(self, "btn_theme_toggle") and hasattr(self.btn_theme_toggle, "refresh_theme"):
            self.btn_theme_toggle.refresh_theme()

        # Update brand logo
        self.logo_label.setPixmap(get_logo_pixmap(width=32, height=32))

        # Update custom frameless titlebar
        if hasattr(self, "title_bar") and hasattr(self.title_bar, "refresh_theme"):
            self.title_bar.refresh_theme()

        # Update navigation rail button icons
        nav_icons = [
            "fa5s.home",
            "fa5s.align-left",
            "fa5s.book-open",
            "fa5s.chart-bar",
            "fa5s.cog",
            "fa5s.brain",
        ]
        for i, icon_name in enumerate(nav_icons):
            if i < len(self.nav_buttons):
                self.nav_buttons[i].setIcon(get_icon(icon_name, pal.get("TEXT_SECONDARY")))

        # Update mute button icon
        if self._is_paused:
            self.mute_rail_btn.setIcon(get_icon("fa5s.play", pal.get("STATUS_PAUSED")))
        else:
            self.mute_rail_btn.setIcon(get_icon("fa5s.microphone", pal.get("STATUS_ACTIVE")))

        # Update stacked views
        for view in (
            self.view_dashboard,
            self.view_plain,
            self.view_journal,
            self.view_analytics,
            self.view_settings,
            self.view_ai_analytics,
        ):
            if hasattr(view, "refresh_theme"):
                view.refresh_theme()

        # Update command palette
        if hasattr(self, "cmd_k") and hasattr(self.cmd_k, "refresh_theme"):
            self.cmd_k.refresh_theme()

        # Update floating HUD
        if hasattr(self, "hud") and hasattr(self.hud, "refresh_theme"):
            self.hud.refresh_theme()

        # Update system tray
        if hasattr(self, "tray") and hasattr(self.tray, "refresh_theme"):
            self.tray.refresh_theme()

    def _setup_shortcuts(self) -> None:
        self.hotkey_mute = QShortcut(QKeySequence("Ctrl+Alt+M"), self)
        self.hotkey_mute.activated.connect(self.toggle_mute)

        self.hotkey_cmdk = QShortcut(QKeySequence("Ctrl+K"), self)
        self.hotkey_cmdk.activated.connect(self.open_command_palette)

        self.hotkey_hud = QShortcut(QKeySequence("Alt+H"), self)
        self.hotkey_hud.activated.connect(self.toggle_compact_hud)

        for i in range(6):
            sc = QShortcut(QKeySequence(f"Ctrl+{i+1}"), self)
            sc.activated.connect(lambda idx=i: self.switch_view(idx))

    def _setup_tray(self) -> None:
        self.tray = TrayManager(self)
        self.tray.show()

    def _connect_signals(self) -> None:
        bridge.status_changed.connect(self._on_status_changed)
        # Wire HUD requests from Dashboard
        self.view_dashboard.header_bar.hud_toggle_requested.connect(self.toggle_compact_hud)
        self.view_dashboard.hero_banner.launch_hud_clicked.connect(self.toggle_compact_hud)

    def switch_view(self, index: int) -> None:
        """Switch current active view in QStackedWidget."""
        if 0 <= index < self.stack.count():
            self.stack.setCurrentIndex(index)
            if index < len(self.nav_buttons):
                self.nav_buttons[index].setChecked(True)
            if index == 2:
                self.view_journal.refresh_log_files()

    def toggle_mute(self) -> None:
        """Toggle active listening state across the application."""
        self._is_paused = not self._is_paused
        bridge.status_changed.emit(self._is_paused)

    def _on_status_changed(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        self.status_text.setText("MUTED" if is_paused else "LISTENING")
        if is_paused:
            self.mute_rail_btn.setText("Status: Paused")
            self.mute_rail_btn.setIcon(get_icon("fa5s.pause", STATUS_PAUSED))
        else:
            self.mute_rail_btn.setText("Status: Listening")
            self.mute_rail_btn.setIcon(get_icon("fa5s.microphone", STATUS_ACTIVE))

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
