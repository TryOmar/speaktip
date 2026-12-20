"""
Windows Toast Notification Dispatcher
======================================
Sends native Windows 10/11 toast notifications for English coaching tips.
Respects cooldown intervals and mute state to avoid notification fatigue.
"""

from __future__ import annotations

import logging
import time

from windows_toasts import Toast, WindowsToaster

from src.contracts import CoachFeedback

logger = logging.getLogger(__name__)


class Notifier:
    """Dispatches Windows native toast notifications for coaching feedback.

    Args:
        cooldown_sec: Minimum seconds between consecutive toasts.
        enable_toasts: If False, suppresses all toast display (useful for testing).
    """

    def __init__(self, cooldown_sec: int = 15, enable_toasts: bool = True) -> None:
        self._cooldown_sec = cooldown_sec
        self._enabled = enable_toasts
        self._last_toast_time: float = 0.0
        self._toaster = WindowsToaster("AI English Coach")

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def notify(self, feedback: CoachFeedback) -> bool:
        """Show a toast notification for the given feedback.

        Returns True if a toast was actually dispatched, False otherwise.
        A toast is skipped when:
        - ``feedback.has_error`` is False (nothing to correct)
        - notifications are muted via :meth:`mute`
        - the cooldown window has not elapsed since the last toast
        - toasts are disabled (``enable_toasts=False``)
        """
        if not feedback.has_error:
            logger.debug("No error in feedback — skipping notification.")
            return False

        if not self._enabled:
            logger.debug("Notifications are muted — skipping.")
            return False

        now = time.monotonic()
        elapsed = now - self._last_toast_time
        if elapsed < self._cooldown_sec:
            logger.debug(
                "Cooldown active (%.1fs / %ds) — skipping toast.",
                elapsed,
                self._cooldown_sec,
            )
            return False

        # Build toast content (strictly zero emojis)
        toast_body = (
            f"[COACH TIP]\n"
            f'RECOMMENDED: "{feedback.corrected}"\n'
            f'ORIGINAL: "{feedback.original}"\n'
            f"NATIVE PHRASING: {feedback.better_native_alternative} ({feedback.reason})"
        )

        toast = Toast(text_fields=[toast_body])

        try:
            self._toaster.show_toast(toast)
            logger.info("Toast dispatched: %s → %s", feedback.original, feedback.corrected)
        except Exception:
            logger.exception("Failed to show toast notification.")
            return False

        self._last_toast_time = now
        return True

    def mute(self) -> None:
        """Suppress all future notifications until :meth:`unmute` is called."""
        self._enabled = False
        logger.info("Notifications muted.")

    def unmute(self) -> None:
        """Re-enable notifications after a :meth:`mute` call."""
        self._enabled = True
        logger.info("Notifications unmuted.")

    @property
    def is_muted(self) -> bool:
        """Return True if notifications are currently muted."""
        return not self._enabled
