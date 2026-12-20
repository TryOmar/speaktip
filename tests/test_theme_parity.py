"""
Theme & Parity Unit Tests
=========================
Verifies ThemeManager dual-palette lifecycle, QSS stylesheet compiler,
adaptive dark/light app logos, CmdKModal theme awareness,
AnalyticsView pyqtgraph theme adaptation, and MainWindow theme toggle propagation.
Strictly zero emojis.
"""

from __future__ import annotations

import pytest
from PySide6.QtCore import Qt
from PySide6.QtGui import QColor, QImage
from PySide6.QtWidgets import QApplication

from src.gui.main_window import MainWindow
from src.gui.theme import (
    DARK_PALETTE,
    LIGHT_PALETTE,
    compile_stylesheet,
    get_logo_path,
    get_logo_pixmap,
    theme_manager,
)
from src.gui.views.analytics_view import AnalyticsView
from src.gui.views.journal_view import JournalView
from src.gui.views.settings_view import SettingsView
from src.gui.widgets.cmd_k_modal import CmdKModal
from src.gui.widgets.compact_hud import CompactHudBar
from src.journal import JournalWriter


@pytest.fixture(scope="session")
def qapp():
    app = QApplication.instance()
    if app is None:
        app = QApplication([])
    return app


def test_dual_palettes_tokens():
    """Verify both dark and light palettes define all required tokens."""
    required_tokens = [
        "BG_WINDOW",
        "BG_RAIL",
        "BG_CARD",
        "BG_CARD_HOVER",
        "BG_HERO",
        "BG_PILL",
        "BG_DIFF_BOX",
        "BORDER_SUBTLE",
        "BORDER_CARD",
        "BORDER_HERO",
        "TEXT_PRIMARY",
        "TEXT_SECONDARY",
        "TEXT_MUTED",
        "ACCENT_PRIMARY",
        "ACCENT_TEXT",
        "STATUS_ACTIVE",
        "STATUS_PAUSED",
        "STATUS_ERROR",
        "DIFF_DEL_BG",
        "DIFF_DEL_TEXT",
        "DIFF_INS_BG",
        "DIFF_INS_TEXT",
    ]
    for token in required_tokens:
        assert token in DARK_PALETTE, f"Missing token {token} in DARK_PALETTE"
        assert token in LIGHT_PALETTE, f"Missing token {token} in LIGHT_PALETTE"
        assert DARK_PALETTE[token].startswith("#"), f"Invalid hex color for {token} in DARK_PALETTE"
        assert LIGHT_PALETTE[token].startswith("#"), f"Invalid hex color for {token} in LIGHT_PALETTE"


def test_compiled_stylesheet_has_no_unexpanded_tokens():
    """Verify compile_stylesheet compiles cleanly with no unexpanded mustache tokens."""
    dark_qss = compile_stylesheet(DARK_PALETTE)
    light_qss = compile_stylesheet(LIGHT_PALETTE)

    assert "{{" not in dark_qss, "Unresolved token found in dark_qss"
    assert "}}" not in dark_qss, "Unresolved token found in dark_qss"
    assert "{{" not in light_qss, "Unresolved token found in light_qss"
    assert "}}" not in light_qss, "Unresolved token found in light_qss"

    # Both must define scoped selectors
    assert "QFrame#CmdKCard" in dark_qss
    assert "QFrame#CmdKCard" in light_qss
    assert "QFrame#AIInspectorDrawer" in dark_qss
    assert "QFrame#AIInspectorDrawer" in light_qss
    assert "QMenu" in dark_qss
    assert "QMenu" in light_qss


def test_adaptive_logos_exist_and_scale(qapp):
    """Verify adaptive light/dark app logos resolve to valid files and non-null pixmaps."""
    dark_path = get_logo_path("dark")
    light_path = get_logo_path("light")

    assert dark_path.exists(), f"Dark logo path does not exist: {dark_path}"
    assert light_path.exists(), f"Light logo path does not exist: {light_path}"

    dark_pix = get_logo_pixmap("dark", width=32, height=32)
    light_pix = get_logo_pixmap("light", width=32, height=32)

    assert not dark_pix.isNull(), "Dark logo pixmap is null"
    assert not light_pix.isNull(), "Light logo pixmap is null"
    assert dark_pix.width() <= 32 and dark_pix.height() <= 32
    assert light_pix.width() <= 32 and light_pix.height() <= 32


def test_cmdk_modal_theme_awareness(qapp):
    """Verify CmdKModal updates styles and icons in both light and dark modes."""
    modal = CmdKModal()

    # Dark Mode
    theme_manager.current_mode = "dark"
    modal.refresh_theme()
    assert DARK_PALETTE["BG_CARD"] in modal.card.styleSheet()
    assert DARK_PALETTE["BG_DIFF_BOX"] in modal.search_box.styleSheet()
    assert DARK_PALETTE["TEXT_PRIMARY"] in modal.search_edit.styleSheet()

    # Light Mode
    theme_manager.current_mode = "light"
    modal.refresh_theme()
    assert LIGHT_PALETTE["BG_CARD"] in modal.card.styleSheet()
    assert LIGHT_PALETTE["BG_DIFF_BOX"] in modal.search_box.styleSheet()
    assert LIGHT_PALETTE["TEXT_PRIMARY"] in modal.search_edit.styleSheet()

    # Reset back to dark
    theme_manager.current_mode = "dark"
    modal.refresh_theme()
    modal.deleteLater()


def test_analytics_view_theme_adaptation(qapp):
    """Verify AnalyticsView pyqtgraph plots adapt background and axes to theme changes."""
    view = AnalyticsView()

    # 1. Dark Mode
    theme_manager.current_mode = "dark"
    view.refresh_theme()

    dark_bg = QColor(DARK_PALETTE["BG_CARD"])
    assert view.plot_latency.backgroundBrush().color() == dark_bg
    assert view.plot_hardware.backgroundBrush().color() == dark_bg

    # 2. Light Mode
    theme_manager.current_mode = "light"
    view.refresh_theme()

    light_bg = QColor(LIGHT_PALETTE["BG_CARD"])
    assert view.plot_latency.backgroundBrush().color() == light_bg
    assert view.plot_hardware.backgroundBrush().color() == light_bg

    # Reset back to dark
    theme_manager.current_mode = "dark"
    view.refresh_theme()
    view.deleteLater()


def test_main_window_theme_toggle_propagation(qapp):
    """Verify MainWindow._toggle_theme toggles theme and propagates to all child components."""
    window = MainWindow()

    # Initial mode should be dark
    theme_manager.current_mode = "dark"
    window.refresh_theme()
    assert theme_manager.current_mode == "dark"
    assert "Obsidian Dark" in window.btn_theme_toggle.text()

    # Toggle to Light
    window._toggle_theme()
    assert theme_manager.current_mode == "light"
    assert "Whisper Light" in window.btn_theme_toggle.text()

    # Verify Analytics plot background in Light mode
    light_bg = QColor(LIGHT_PALETTE["BG_CARD"])
    assert window.view_analytics.plot_latency.backgroundBrush().color() == light_bg

    # Toggle back to Dark
    window._toggle_theme()
    assert theme_manager.current_mode == "dark"
    assert "Obsidian Dark" in window.btn_theme_toggle.text()

    dark_bg = QColor(DARK_PALETTE["BG_CARD"])
    assert window.view_analytics.plot_latency.backgroundBrush().color() == dark_bg

    window.close()
    window.deleteLater()


def test_theme_manager_is_dark_theme():
    """Verify ThemeManager.is_dark_theme reflects current_mode."""
    theme_manager.current_mode = "dark"
    assert theme_manager.is_dark_theme() is True
    theme_manager.current_mode = "light"
    assert theme_manager.is_dark_theme() is False
    theme_manager.current_mode = "dark"


def test_settings_view_theme_refresh(qapp):
    """Verify SettingsView.refresh_theme handles dark and light mode without exceptions."""
    view = SettingsView()
    theme_manager.current_mode = "dark"
    view.refresh_theme()
    assert view.save_btn.icon() is not None

    theme_manager.current_mode = "light"
    view.refresh_theme()
    assert view.save_btn.icon() is not None

    theme_manager.current_mode = "dark"
    view.refresh_theme()
    view.deleteLater()


def test_compact_hud_theme_refresh(qapp):
    """Verify CompactHudBar.refresh_theme adapts style and labels."""
    hud = CompactHudBar()
    theme_manager.current_mode = "dark"
    hud.refresh_theme()
    assert "rgba(9, 13, 22, 0.95)" in hud.container.styleSheet()

    theme_manager.current_mode = "light"
    hud.refresh_theme()
    assert "rgba(255, 255, 255, 0.98)" in hud.container.styleSheet()

    theme_manager.current_mode = "dark"
    hud.refresh_theme()
    hud.deleteLater()


def test_journal_view_theme_refresh(qapp):
    """Verify JournalView.refresh_theme updates icons and palettes without exceptions."""
    view = JournalView()
    theme_manager.current_mode = "dark"
    view.refresh_theme()
    assert view.refresh_btn.icon() is not None

    theme_manager.current_mode = "light"
    view.refresh_theme()
    assert view.refresh_btn.icon() is not None

    theme_manager.current_mode = "dark"
    view.refresh_theme()
    view.deleteLater()


def test_journal_writer_atomic_save_and_corruption_resilience(tmp_path):
    """Verify JournalWriter atomic write and recovery from corrupt JSON."""
    writer = JournalWriter(logs_dir=tmp_path)
    item = {"text": "Hello world", "corrected": "Hello, world."}

    # 1. Normal save and reload
    writer.save_starred([item])
    loaded = writer.load_starred()
    assert len(loaded) == 1
    assert loaded[0]["text"] == "Hello world"

    # 2. Corrupt JSON handling
    writer.starred_file.write_text("{malformed: json", encoding="utf-8")
    assert writer.load_starred() == []

    # 3. Recovery via save
    writer.add_starred(item)
    assert writer.is_starred("Hello world") is True


def test_waveform_meter_bidirectional_theme_conversion(qapp):
    """Verify WaveformMeterWidget cleanly and repeatedly converts between Dark and Light mode."""
    window = MainWindow()
    waveform = window.view_dashboard.waveform

    # 1. Start in Dark Mode
    theme_manager.current_mode = "dark"
    window.refresh_theme()
    img_dark_1 = QImage(600, 164, QImage.Format.Format_ARGB32)
    waveform.render(img_dark_1)
    assert waveform._is_dark is True
    # Center pixel should be dark background (#111722: R ~ 17, G ~ 23, B ~ 34)
    pixel_dark_1 = img_dark_1.pixelColor(300, 40)
    assert pixel_dark_1.red() < 50 and pixel_dark_1.green() < 50 and pixel_dark_1.blue() < 60

    # 2. Toggle to Light Mode
    window._toggle_theme()
    assert theme_manager.current_mode == "light"
    img_light = QImage(600, 164, QImage.Format.Format_ARGB32)
    waveform.render(img_light)
    assert waveform._is_dark is False
    # Center pixel should be pure white / crisp light (#FFFFFF / #F8FAFC: R > 240, G > 240, B > 240)
    pixel_light = img_light.pixelColor(300, 40)
    assert pixel_light.red() > 240 and pixel_light.green() > 240 and pixel_light.blue() > 240

    # 3. Toggle back to Dark Mode (must NOT get stuck in light mode)
    window._toggle_theme()
    assert theme_manager.current_mode == "dark"
    img_dark_2 = QImage(600, 164, QImage.Format.Format_ARGB32)
    waveform.render(img_dark_2)
    assert waveform._is_dark is True
    pixel_dark_2 = img_dark_2.pixelColor(300, 40)
    assert pixel_dark_2.red() < 50 and pixel_dark_2.green() < 50 and pixel_dark_2.blue() < 60

    # 4. Toggle to Light Mode again
    window._toggle_theme()
    assert theme_manager.current_mode == "light"
    waveform.render(img_light)
    assert waveform._is_dark is False

    # 5. Restore to Dark Mode for other tests
    theme_manager.current_mode = "dark"
    window.refresh_theme()
    window.close()
    window.deleteLater()
