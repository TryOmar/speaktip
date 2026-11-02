"""
Dual Theme & Design System Engine
=================================
Whisper Flow Crisp Light & Studio Obsidian Dark theme palettes,
ThemeManager lifecycle, and qtawesome vector icon helpers.
Strictly zero emojis are defined or loaded here.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional

DARK_PALETTE: Dict[str, str] = {
    "BG_WINDOW": "#0B0F17",
    "BG_RAIL": "#0F1623",
    "BG_SURFACE": "#111827",
    "BG_HERO": "#131C2E",
    "BG_ELEVATED": "#1F2937",
    "BORDER_SUBTLE": "#1E293B",
    "BORDER_FOCUS": "#3B82F6",
    "TEXT_PRIMARY": "#F8FAFC",
    "TEXT_SECONDARY": "#94A3B8",
    "TEXT_MUTED": "#64748B",
    "ACCENT_PRIMARY": "#6366F1",
    "ACCENT_BG_TINT": "rgba(99, 102, 241, 0.14)",
    "STATUS_ACTIVE": "#10B981",
    "STATUS_PAUSED": "#F59E0B",
    "STATUS_ERROR": "#EF4444",
    "DIFF_DEL_BG": "#3F1D24",
    "DIFF_DEL_TEXT": "#F87171",
    "DIFF_INS_BG": "#133829",
    "DIFF_INS_TEXT": "#34D399",
}

LIGHT_PALETTE: Dict[str, str] = {
    "BG_WINDOW": "#F8FAFC",
    "BG_RAIL": "#F1F5F9",
    "BG_SURFACE": "#FFFFFF",
    "BG_HERO": "#FEFCE8",          # Whisper Flow warm cream callout surface
    "BG_ELEVATED": "#F1F5F9",
    "BORDER_SUBTLE": "#E2E8F0",
    "BORDER_FOCUS": "#4F46E5",
    "TEXT_PRIMARY": "#0F172A",
    "TEXT_SECONDARY": "#475569",
    "TEXT_MUTED": "#64748B",
    "ACCENT_PRIMARY": "#4F46E5",
    "ACCENT_BG_TINT": "#EEF2FF",
    "STATUS_ACTIVE": "#059669",
    "STATUS_PAUSED": "#D97706",
    "STATUS_ERROR": "#DC2626",
    "DIFF_DEL_BG": "#FEE2E2",
    "DIFF_DEL_TEXT": "#B91C1C",
    "DIFF_INS_BG": "#D1FAE5",
    "DIFF_INS_TEXT": "#047857",
}

# Typography Family Constants
FONT_UI = '"Inter", "IBM Plex Sans Arabic", "Segoe UI", sans-serif'
FONT_MONO = '"JetBrains Mono", "Consolas", monospace'

# Backward Compatibility Constants (Pointing to dark defaults)
BG_CANVAS = DARK_PALETTE["BG_WINDOW"]
BG_SURFACE = DARK_PALETTE["BG_SURFACE"]
BG_ELEVATED = DARK_PALETTE["BG_ELEVATED"]
BG_HOVER = "#1E293B"
BG_INPUT = "#060911"
BORDER_SUBTLE = DARK_PALETTE["BORDER_SUBTLE"]
BORDER_FOCUS = DARK_PALETTE["BORDER_FOCUS"]
TEXT_PRIMARY = DARK_PALETTE["TEXT_PRIMARY"]
TEXT_SECONDARY = DARK_PALETTE["TEXT_SECONDARY"]
TEXT_MUTED = DARK_PALETTE["TEXT_MUTED"]
ACCENT_PRIMARY = DARK_PALETTE["ACCENT_PRIMARY"]
STATUS_EMERALD = DARK_PALETTE["STATUS_ACTIVE"]
STATUS_AMBER = DARK_PALETTE["STATUS_PAUSED"]
STATUS_CRIMSON = DARK_PALETTE["STATUS_ERROR"]
BG_PRIMARY = BG_CANVAS
STATUS_ACTIVE = STATUS_EMERALD
STATUS_PAUSED = STATUS_AMBER
STATUS_ERROR = STATUS_CRIMSON

_STYLES_DIR = Path(__file__).resolve().parent.parent.parent / "assets" / "styles"
_IMAGES_DIR = Path(__file__).resolve().parent.parent.parent / "assets" / "images"


class ThemeManager:
    """Manages active theme state and runtime QSS stylesheet application."""

    def __init__(self, initial_mode: str = "dark") -> None:
        self.current_mode: str = initial_mode if initial_mode in ("dark", "light") else "dark"

    def get_palette(self) -> Dict[str, str]:
        """Return the active palette dictionary."""
        return DARK_PALETTE if self.current_mode == "dark" else LIGHT_PALETTE

    def get_token(self, key: str) -> str:
        """Retrieve token hex code from active palette, with dark fallback."""
        pal = self.get_palette()
        if key in pal:
            return pal[key]
        return DARK_PALETTE.get(key, "#FFFFFF")

    def load_stylesheet(self, mode: Optional[str] = None) -> str:
        """Load and return the QSS stylesheet for given mode (or active mode)."""
        target_mode = mode if mode in ("dark", "light") else self.current_mode
        filename = f"studio_{target_mode}.qss"
        qss_path = _STYLES_DIR / filename
        if qss_path.exists():
            return qss_path.read_text(encoding="utf-8")
        # Fallback to dark
        dark_path = _STYLES_DIR / "studio_dark.qss"
        if dark_path.exists():
            return dark_path.read_text(encoding="utf-8")
        return ""

    def apply_theme(self, target: Any, mode: Optional[str] = None) -> None:
        """Apply QSS stylesheet to QApplication or top-level QWidget."""
        if mode in ("dark", "light"):
            self.current_mode = mode
        qss = self.load_stylesheet(self.current_mode)
        if target is not None and hasattr(target, "setStyleSheet"):
            target.setStyleSheet(qss)

    def toggle_theme(self, target: Any = None) -> str:
        """Switch between dark and light themes."""
        new_mode = "light" if self.current_mode == "dark" else "dark"
        self.apply_theme(target, new_mode)
        return new_mode


# Shared singleton instance
theme_manager = ThemeManager(initial_mode="dark")


def load_stylesheet(mode: str = "dark") -> str:
    """Module-level helper to load stylesheet."""
    return theme_manager.load_stylesheet(mode)


def get_asset_path(filename: str) -> Path:
    """Return the absolute path to an image asset."""
    return _IMAGES_DIR / filename


def get_icon(name: str, color_key: str = "TEXT_SECONDARY", scale_factor: float = 1.0, size: int = 16, color: Optional[str] = None):
    """Safely obtain a vector icon via qtawesome with automatic token resolution and fallback."""
    try:
        import qtawesome as qta
        # Resolve color from palette or explicit color argument
        target_color = color if color is not None else color_key
        pal = theme_manager.get_palette()
        resolved_color = pal.get(target_color, target_color)
        # Attempt to load icon
        try:
            return qta.icon(name, color=resolved_color, scale_factor=scale_factor)
        except Exception:
            # Fallback mappings if specific glyph is missing
            fallbacks = {
                "mdi6.waveform": "fa5s.wave-square",
                "mdi6.view-dashboard": "fa5s.home",
                "mdi6.microphone": "fa5s.microphone",
                "mdi6.book-open-page-variant": "fa5s.book-open",
                "mdi6.chart-timeline-variant": "fa5s.chart-bar",
                "mdi6.cog": "fa5s.cog",
                "mdi6.lightning-bolt": "fa5s.bolt",
                "mdi6.check-circle": "fa5s.check-circle",
                "mdi6.content-copy": "fa5s.copy",
                "mdi6.weather-sunny": "fa5s.sun",
                "mdi6.weather-night": "fa5s.moon",
                "mdi6.open-in-new": "fa5s.external-link-alt",
            }
            fb_name = fallbacks.get(name, "fa5s.circle")
            return qta.icon(fb_name, color=resolved_color, scale_factor=scale_factor)
    except Exception:
        from PySide6.QtGui import QIcon
        return QIcon()
