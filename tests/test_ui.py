"""
UI Component Tests
===================
Unit tests for the notification dispatcher and system tray icon helpers.
All OS-level calls (toasts, tray icons, hotkeys) are mocked.
"""

from __future__ import annotations

import time
from unittest.mock import MagicMock, patch

import pytest
from PIL import Image

from src.contracts import CoachFeedback
from src.notifier import Notifier
from src.tray_app import _create_icon


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

def _make_feedback(has_error: bool = True) -> CoachFeedback:
    """Create a sample CoachFeedback for testing."""
    return CoachFeedback(
        has_error=has_error,
        original="I go to school yesterday",
        corrected="I went to school yesterday",
        reason="past tense required",
        better_native_alternative="I headed to school yesterday",
    )


# ---------------------------------------------------------------------------
# Test 1: Icon generation
# ---------------------------------------------------------------------------

class TestIconGeneration:
    """Validate that _create_icon produces valid PIL images."""

    def test_green_icon_is_correct_size(self) -> None:
        img = _create_icon("green")
        assert isinstance(img, Image.Image)
        assert img.size == (64, 64)

    def test_orange_icon_is_correct_size(self) -> None:
        img = _create_icon("orange")
        assert isinstance(img, Image.Image)
        assert img.size == (64, 64)

    def test_icon_mode_is_rgba(self) -> None:
        img = _create_icon("green")
        assert img.mode == "RGBA"

    def test_icon_with_rgb_tuple(self) -> None:
        img = _create_icon((0, 180, 0))
        assert isinstance(img, Image.Image)
        assert img.size == (64, 64)


# ---------------------------------------------------------------------------
# Test 2: Notifier cooldown
# ---------------------------------------------------------------------------

class TestNotifierCooldown:
    """Ensure the cooldown mechanism prevents rapid-fire toasts."""

    @patch("src.notifier.WindowsToaster")
    def test_second_notify_within_cooldown_is_suppressed(
        self, mock_toaster_cls: MagicMock
    ) -> None:
        """Two calls in quick succession → only the first should fire."""
        mock_toaster_instance = MagicMock()
        mock_toaster_cls.return_value = mock_toaster_instance

        notifier = Notifier(cooldown_sec=2, enable_toasts=True)
        feedback = _make_feedback(has_error=True)

        first = notifier.notify(feedback)
        second = notifier.notify(feedback)

        assert first is True
        assert second is False
        # The underlying show_toast should have been called exactly once
        assert mock_toaster_instance.show_toast.call_count == 1

    @patch("src.notifier.WindowsToaster")
    def test_notify_after_cooldown_expires(
        self, mock_toaster_cls: MagicMock
    ) -> None:
        """After the cooldown elapses, the next call should succeed."""
        mock_toaster_instance = MagicMock()
        mock_toaster_cls.return_value = mock_toaster_instance

        notifier = Notifier(cooldown_sec=0, enable_toasts=True)
        feedback = _make_feedback(has_error=True)

        first = notifier.notify(feedback)
        second = notifier.notify(feedback)

        assert first is True
        assert second is True
        assert mock_toaster_instance.show_toast.call_count == 2

    @patch("src.notifier.WindowsToaster")
    def test_no_error_feedback_skipped(
        self, mock_toaster_cls: MagicMock
    ) -> None:
        """Feedback with has_error=False should never trigger a toast."""
        mock_toaster_instance = MagicMock()
        mock_toaster_cls.return_value = mock_toaster_instance

        notifier = Notifier(cooldown_sec=0, enable_toasts=True)
        feedback = _make_feedback(has_error=False)

        result = notifier.notify(feedback)

        assert result is False
        mock_toaster_instance.show_toast.assert_not_called()


# ---------------------------------------------------------------------------
# Test 3: Notifier mute / unmute
# ---------------------------------------------------------------------------

class TestNotifierMute:
    """Verify mute/unmute toggles prevent and allow notifications."""

    @patch("src.notifier.WindowsToaster")
    def test_muted_notifier_does_not_fire(
        self, mock_toaster_cls: MagicMock
    ) -> None:
        mock_toaster_instance = MagicMock()
        mock_toaster_cls.return_value = mock_toaster_instance

        notifier = Notifier(cooldown_sec=0, enable_toasts=True)
        notifier.mute()

        feedback = _make_feedback(has_error=True)
        result = notifier.notify(feedback)

        assert result is False
        assert notifier.is_muted is True
        mock_toaster_instance.show_toast.assert_not_called()

    @patch("src.notifier.WindowsToaster")
    def test_unmuted_notifier_fires_again(
        self, mock_toaster_cls: MagicMock
    ) -> None:
        mock_toaster_instance = MagicMock()
        mock_toaster_cls.return_value = mock_toaster_instance

        notifier = Notifier(cooldown_sec=0, enable_toasts=True)
        notifier.mute()
        notifier.unmute()

        feedback = _make_feedback(has_error=True)
        result = notifier.notify(feedback)

        assert result is True
        assert notifier.is_muted is False
        mock_toaster_instance.show_toast.assert_called_once()

    @patch("src.notifier.WindowsToaster")
    def test_enable_toasts_false_suppresses(
        self, mock_toaster_cls: MagicMock
    ) -> None:
        """Constructing with enable_toasts=False should suppress all toasts."""
        mock_toaster_instance = MagicMock()
        mock_toaster_cls.return_value = mock_toaster_instance

        notifier = Notifier(cooldown_sec=0, enable_toasts=False)
        feedback = _make_feedback(has_error=True)
        result = notifier.notify(feedback)

        assert result is False
        mock_toaster_instance.show_toast.assert_not_called()
