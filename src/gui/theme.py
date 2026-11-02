"""
Studio Theme & Design System Engine
===================================
Linear / Raycast Dark Studio palette, vector icons, and stylesheet loader.
Strictly zero emojis are defined or loaded here.
"""

from __future__ import annotations

from pathlib import Path
from typing import Optional

# Exact Design System Tokens (Linear & Raycast Benchmark)
BG_CANVAS = "#090D16"         # Root application background
BG_SURFACE = "#0F1623"        # Feed cards and sidebars
BG_ELEVATED = "#161F30"       # Expanded drawers and popovers
BG_HOVER = "#1E293B"          # Interactive row or button hover
BG_INPUT = "#060911"          # Deep recessed search and inputs
BORDER_SUBTLE = "#1E293B"     # 1px hairline card and section dividers (rgba(255,255,255,0.07))
BORDER_FOCUS = "#38BDF8"      # Active keyboard focus ring
TEXT_PRIMARY = "#F8FAFC"      # Utterance text and primary headers
TEXT_SECONDARY = "#94A3B8"    # Secondary explanations and labels
TEXT_MUTED = "#64748B"        # Timestamps and bypassed Arabic
ACCENT_PRIMARY = "#6366F1"    # Phrasing upgrades and brand cues (Indigo)
STATUS_EMERALD = "#10B981"    # Active VAD listening and fluent state
STATUS_AMBER = "#F59E0B"      # Subtle grammar correction flag
STATUS_CRIMSON = "#F43F5E"    # Hardware mute or critical fault

# Typography Family Constants
FONT_UI = '"Inter", "IBM Plex Sans Arabic", "Segoe UI", sans-serif'
FONT_MONO = '"JetBrains Mono", "Consolas", monospace'

# Backward Compatibility Aliases
BG_PRIMARY = BG_CANVAS
STATUS_ACTIVE = STATUS_EMERALD
STATUS_PAUSED = STATUS_AMBER
STATUS_ERROR = STATUS_CRIMSON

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
