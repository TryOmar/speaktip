"""
GUI Package
===========
Flagship PySide6 Desktop GUI with QtAwesome vector icons and Studio Dark theme.
"""

from src.gui.bridge import bridge
from src.gui.main_window import MainWindow
from src.gui.theme import load_stylesheet
from src.gui.tray_manager import TrayManager

__all__ = [
    "MainWindow",
    "TrayManager",
    "bridge",
    "load_stylesheet",
]
