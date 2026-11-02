"""
Studio Theme & Design System Engine
===================================
Linear / Raycast Dark Studio palette, vector icons, and stylesheet loader.
Strictly zero emojis are defined or loaded here.
"""

from __future__ import annotations

from pathlib import Path
from typing import Optional

# Exact Design Tokens
BG_PRIMARY = "#0B0F17"       # Deep Obsidian Canvas
BG_SURFACE = "#111827"       # Elevated Card Surface
BG_ELEVATED = "#1F2937"      # Hover / Input Control
BORDER_SUBTLE = "#263042"    # 1px hairline border
TEXT_PRIMARY = "#F9FAFB"     # High-contrast Alabaster
TEXT_SECONDARY = "#9CA3AF"   # Muted Slate
ACCENT_PRIMARY = "#3B82F6"   # Electric Cobalt
STATUS_ACTIVE = "#10B981"    # Emerald Listening
STATUS_PAUSED = "#F59E0B"    # Amber Muted
STATUS_ERROR = "#EF4444"     # Crimson Error

_STYLES_DIR = Path(__file__).resolve().parent.parent.parent / "assets" / "styles"
_IMAGES_DIR = Path(__file__).resolve().parent.parent.parent / "assets" / "images"


def load_stylesheet() -> str:
    """Load and return the master studio dark Qt stylesheet."""
    qss_path = _STYLES_DIR / "studio_dark.qss"
    if qss_path.exists():
        return qss_path.read_text(encoding="utf-8")
    return ""


def get_asset_path(filename: str) -> Path:
    """Return the absolute path to an image asset."""
    return _IMAGES_DIR / filename


def get_icon(name: str, color: str = TEXT_SECONDARY, scale_factor: float = 1.0):
    """Safely obtain a vector icon via qtawesome.

    Examples:
        get_icon('fa5s.microphone', STATUS_ACTIVE)
        get_icon('fa5s.chart-bar', ACCENT_PRIMARY)
    """
    try:
        import qtawesome as qta
        return qta.icon(name, color=color, scale_factor=scale_factor)
    except Exception:
        # Fallback to an empty QIcon if qtawesome is uninitialized
        from PySide6.QtGui import QIcon
        return QIcon()
