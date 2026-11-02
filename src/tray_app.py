"""
System Tray Application
========================
Provides a pystray-based system tray icon with:
- Dynamic green/orange icon indicating active/paused state
- Menu items for pause toggle, journal access, and quit
- Global Ctrl+Alt+M hotkey for toggling pause
"""

from __future__ import annotations

import logging
import os
import threading
from datetime import date
from typing import Any, Optional

import keyboard
import pystray
from PIL import Image, ImageDraw
from pystray import MenuItem

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Icon colours
# ---------------------------------------------------------------------------
COLOR_ACTIVE = (0, 180, 0)       # Green — Listening
COLOR_PAUSED = (255, 165, 0)     # Orange — Paused / Muted


def _create_icon(color: str | tuple[int, int, int]) -> Image.Image:
    """Generate a 64×64 RGBA circle icon in the given colour.

    Args:
        color: A PIL-compatible colour value (name string or RGB tuple).

    Returns:
        A PIL Image suitable for use as a system tray icon.
    """
    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([8, 8, 56, 56], fill=color)
    return img


class TrayApp:
    """System tray application for the 24/7 Voice Coach.

    Args:
        stop_event: :class:`threading.Event` — set to signal the entire
            application to shut down.
        pause_event: :class:`threading.Event` — when *set*, the pipeline
            is **paused** (i.e., not listening).
        coach_worker: Optional reference to the coach worker (unused in tray,
            reserved for future control).
        transcriber_worker: Optional reference to the transcriber worker
            (unused in tray, reserved for future control).
    """

    def __init__(
        self,
        stop_event: threading.Event,
        pause_event: threading.Event,
        coach_worker: Optional[Any] = None,
        transcriber_worker: Optional[Any] = None,
    ) -> None:
        self._stop_event = stop_event
        self._pause_event = pause_event
        self._coach_worker = coach_worker
        self._transcriber_worker = transcriber_worker

        # Build initial icon (green = active)
        self._icon: pystray.Icon = pystray.Icon(
            name="VoiceCoach",
            icon=_create_icon(COLOR_ACTIVE),
            title="AI English Coach — Listening",
            menu=self._build_menu(),
        )

    # ------------------------------------------------------------------
    # Menu construction
    # ------------------------------------------------------------------

    def _build_menu(self) -> pystray.Menu:
        """Construct the right-click context menu."""
        return pystray.Menu(
            MenuItem(
                text=self._pause_label,
                action=self._on_toggle_pause,
                default=True,
            ),
            MenuItem(
                text="📖 Open Today's Journal",
                action=self._on_open_journal,
            ),
            MenuItem(
                text="❌ Quit Coach",
                action=self._on_quit,
            ),
        )

    def _pause_label(self, _item: Any = None) -> str:
        """Dynamic label: changes based on current pause state."""
        if self._pause_event.is_set():
            return "⏸️ Paused"
        return "🎙️ Listening"

    # ------------------------------------------------------------------
    # Menu actions
    # ------------------------------------------------------------------

    def _on_toggle_pause(self, icon: Any = None, item: Any = None) -> None:
        """Toggle between listening and paused states."""
        self._toggle_pause()

    def _on_open_journal(self, icon: Any = None, item: Any = None) -> None:
        """Open today's learning journal in the default text editor."""
        log_path = os.path.join("logs", f"english_learning_log_{date.today()}.md")
        abs_path = os.path.abspath(log_path)
        if os.path.exists(abs_path):
            logger.info("Opening journal: %s", abs_path)
            os.startfile(abs_path)
        else:
            logger.warning("Journal not found: %s", abs_path)

    def _on_quit(self, icon: Any = None, item: Any = None) -> None:
        """Signal the application to stop and tear down the tray icon."""
        logger.info("Quit requested from tray menu.")
        self._stop_event.set()
        self._icon.stop()

    # ------------------------------------------------------------------
    # Hotkey / toggle
    # ------------------------------------------------------------------

    def _toggle_pause(self) -> None:
        """Toggle the pause state and update the tray icon accordingly."""
        if self._pause_event.is_set():
            self._pause_event.clear()
            self._icon.icon = _create_icon(COLOR_ACTIVE)
            self._icon.title = "AI English Coach — Listening"
            logger.info("Resumed listening (hotkey / menu).")
        else:
            self._pause_event.set()
            self._icon.icon = _create_icon(COLOR_PAUSED)
            self._icon.title = "AI English Coach — Paused"
            logger.info("Paused listening (hotkey / menu).")

        # Force menu to re-evaluate the dynamic label
        self._icon.update_menu()

    def _register_hotkey(self) -> None:
        """Register the global Ctrl+Alt+M hotkey."""
        try:
            keyboard.add_hotkey("ctrl+alt+m", self._toggle_pause)
            logger.info("Global hotkey Ctrl+Alt+M registered.")
        except Exception:
            logger.exception("Failed to register global hotkey.")

    def _unregister_hotkeys(self) -> None:
        """Remove all registered hotkeys on exit."""
        try:
            keyboard.unhook_all_hotkeys()
            logger.info("Global hotkeys unregistered.")
        except Exception:
            logger.exception("Failed to unregister hotkeys.")

    # ------------------------------------------------------------------
    # Run
    # ------------------------------------------------------------------

    def run(self) -> None:
        """Start the system tray icon loop (blocking).

        This method should be called on the main thread or a dedicated
        thread.  It registers the global hotkey, runs the pystray event
        loop, and cleans up the hotkey on exit.
        """
        self._register_hotkey()
        try:
            logger.info("Starting system tray icon.")
            self._icon.run()
        finally:
            self._unregister_hotkeys()
            logger.info("System tray icon stopped.")
