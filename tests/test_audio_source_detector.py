"""
Unit Tests for Windows Audio Source Detector
============================================
Tests process identification, browser window title inspection,
holdover caching, and fallback behavior.
Strictly zero emojis.
"""

from unittest.mock import MagicMock, patch
import pytest

from src.audio_source_detector import (
    DEFAULT_SPEAKER_SOURCE,
    DetectedAudioSource,
    WindowsAudioSourceDetector,
)


def _create_mock_session(proc_name: str, peak_val: float, pid: int = 1234):
    session = MagicMock()
    proc = MagicMock()
    proc.name.return_value = proc_name
    proc.pid = pid
    proc.parent.return_value = None
    session.Process = proc

    meter = MagicMock()
    meter.GetPeakValue.return_value = peak_val
    session._ctl.QueryInterface.return_value = meter
    return session, proc


def test_default_speaker_fallback_when_no_active_sessions():
    detector = WindowsAudioSourceDetector(poll_interval_sec=0.0, holdover_sec=0.1)
    with patch("pycaw.pycaw.AudioUtilities.GetAllSessions", return_value=[]):
        source = detector.get_active_source()
        assert source == DEFAULT_SPEAKER_SOURCE
        assert source.badge_label == "SPEAKER"


def test_discord_detection():
    detector = WindowsAudioSourceDetector(poll_interval_sec=0.0, holdover_sec=3.0)
    session, _ = _create_mock_session("Discord.exe", 0.35)

    with patch("pycaw.pycaw.AudioUtilities.GetAllSessions", return_value=[session]):
        source = detector.get_active_source()
        assert source.badge_label == "DISCORD"
        assert source.subtitle_label == "Received via Discord"
        assert source.process_name == "Discord.exe"


def test_vlc_video_detection():
    detector = WindowsAudioSourceDetector(poll_interval_sec=0.0, holdover_sec=3.0)
    session, _ = _create_mock_session("vlc.exe", 0.42)

    with patch("pycaw.pycaw.AudioUtilities.GetAllSessions", return_value=[session]):
        source = detector.get_active_source()
        assert source.badge_label == "VIDEO"
        assert "VLC Media Player" in source.subtitle_label


def test_chrome_youtube_window_title_detection():
    detector = WindowsAudioSourceDetector(poll_interval_sec=0.0, holdover_sec=3.0)
    session, proc = _create_mock_session("chrome.exe", 0.50, pid=4321)

    with patch("pycaw.pycaw.AudioUtilities.GetAllSessions", return_value=[session]):
        with patch(
            "src.audio_source_detector._get_process_window_titles",
            return_value=["(15) Never Gonna Give You Up - YouTube - Google Chrome"],
        ):
            source = detector.get_active_source()
            assert source.badge_label == "YOUTUBE"
            assert source.subtitle_label == "Received via YouTube (Chrome)"


def test_chrome_generic_website_detection():
    detector = WindowsAudioSourceDetector(poll_interval_sec=0.0, holdover_sec=3.0)
    session, proc = _create_mock_session("chrome.exe", 0.50, pid=4321)

    with patch("pycaw.pycaw.AudioUtilities.GetAllSessions", return_value=[session]):
        with patch(
            "src.audio_source_detector._get_process_window_titles",
            return_value=["Documentation - Python Software Foundation - Google Chrome"],
        ):
            source = detector.get_active_source()
            assert source.badge_label == "CHROME"
            assert source.subtitle_label == "Received via Chrome Browser"


def test_holdover_caching_behavior():
    detector = WindowsAudioSourceDetector(poll_interval_sec=0.0, holdover_sec=2.0)
    session, _ = _create_mock_session("Spotify.exe", 0.8)

    with patch("pycaw.pycaw.AudioUtilities.GetAllSessions", return_value=[session]):
        source = detector.get_active_source()
        assert source.badge_label == "SPOTIFY"

    # Now simulate audio stops (peak = 0.0)
    with patch("pycaw.pycaw.AudioUtilities.GetAllSessions", return_value=[]):
        # Within holdover window, retains SPOTIFY
        cached = detector.get_active_source()
        assert cached.badge_label == "SPOTIFY"
