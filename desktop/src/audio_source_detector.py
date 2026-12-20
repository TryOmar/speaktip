"""
Dynamic Windows Audio Source Detector
====================================
Uses pycaw (IAudioSessionManager2 + IAudioMeterInformation) and Win32
GetWindowTextW to identify active desktop applications producing sound.
Strictly zero emojis.
"""

from __future__ import annotations

import ctypes
import logging
import threading
import time
from dataclasses import dataclass
from typing import Optional

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class DetectedAudioSource:
    badge_label: str       # e.g. "YOUTUBE", "CHROME", "DISCORD", "VIDEO", "SPEAKER"
    subtitle_label: str    # e.g. "Received via YouTube (Chrome)", "Received via Discord"
    process_name: str      # e.g. "chrome.exe"


DEFAULT_SPEAKER_SOURCE = DetectedAudioSource(
    badge_label="SPEAKER",
    subtitle_label="Received via System Speaker",
    process_name="system",
)

BROWSER_PROCESSES = {
    "chrome.exe": "Chrome",
    "msedge.exe": "Edge",
    "brave.exe": "Brave",
    "firefox.exe": "Firefox",
    "opera.exe": "Opera",
}

KNOWN_APP_MAP = {
    "discord.exe": ("DISCORD", "Received via Discord"),
    "spotify.exe": ("SPOTIFY", "Received via Spotify"),
    "zoom.exe": ("ZOOM", "Received via Zoom Meeting"),
    "ms-teams.exe": ("TEAMS", "Received via Microsoft Teams"),
    "teams.exe": ("TEAMS", "Received via Microsoft Teams"),
    "vlc.exe": ("VIDEO", "Received via VLC Media Player"),
    "mpv.exe": ("VIDEO", "Received via MPV Video Player"),
    "video.ui.exe": ("VIDEO", "Received via Windows Media Player"),
    "wmplayer.exe": ("VIDEO", "Received via Windows Media Player"),
    "potplayermini64.exe": ("VIDEO", "Received via PotPlayer"),
}


def _get_process_window_titles(pid: int) -> list[str]:
    """Retrieves visible top-level window titles belonging to pid via Win32 user32."""
    titles: list[str] = []
    try:
        user32 = ctypes.windll.user32
        WNDENUMPROC = ctypes.WINFUNCTYPE(
            ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p
        )

        def _enum_cb(hwnd, _lparam):
            if user32.IsWindowVisible(hwnd):
                proc_id = ctypes.c_ulong()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(proc_id))
                if proc_id.value == pid:
                    length = user32.GetWindowTextLengthW(hwnd)
                    if length > 0:
                        buf = ctypes.create_unicode_buffer(length + 1)
                        user32.GetWindowTextW(hwnd, buf, length + 1)
                        if buf.value:
                            titles.append(buf.value)
            return True

        user32.EnumWindows(WNDENUMPROC(_enum_cb), 0)
    except Exception:
        pass
    return titles


def _collect_browser_family_titles(proc) -> list[str]:
    """
    Chrome/Edge run audio inside a child utility process
    (--type=utility --utility-sub-type=audio.mojom.AudioService),
    while the visible window title lives on the parent browser process.
    """
    titles: list[str] = []
    try:
        titles.extend(_get_process_window_titles(proc.pid))
    except Exception:
        pass

    if titles:
        return titles

    try:
        parent = proc.parent()
        if parent is not None:
            titles.extend(_get_process_window_titles(parent.pid))
    except Exception:
        pass
    return titles


class WindowsAudioSourceDetector:
    """
    Queries Windows Core Audio Session Peak Meters (IAudioMeterInformation) to
    identify the exact application outputting sound to the default render endpoint.
    Includes a 3.0-second holdover cache so VAD hangover completion retains the
    app that just finished speaking.
    """

    def __init__(self, poll_interval_sec: float = 0.25, holdover_sec: float = 3.0) -> None:
        self.poll_interval_sec = poll_interval_sec
        self.holdover_sec = holdover_sec
        self._lock = threading.Lock()
        self._last_poll_time: float = 0.0
        self._last_active_time: float = 0.0
        self._cached_source: DetectedAudioSource = DEFAULT_SPEAKER_SOURCE

    def get_active_source(self) -> DetectedAudioSource:
        now = time.monotonic()
        with self._lock:
            if (now - self._last_poll_time) < self.poll_interval_sec:
                return self._cached_source
            self._last_poll_time = now

        detected = self._scan_wasapi_sessions()
        with self._lock:
            if detected is not None:
                self._cached_source = detected
                self._last_active_time = now
            elif (now - self._last_active_time) > self.holdover_sec:
                self._cached_source = DEFAULT_SPEAKER_SOURCE
            return self._cached_source

    def _scan_wasapi_sessions(self) -> Optional[DetectedAudioSource]:
        try:
            import comtypes
            from pycaw.pycaw import AudioUtilities, IAudioMeterInformation

            try:
                comtypes.CoInitialize()
            except Exception:
                pass

            sessions = AudioUtilities.GetAllSessions()
            best_peak = 0.002  # Minimum digital peak threshold (-54 dBFS)
            best_proc = None

            for session in sessions:
                if session.Process is None:
                    continue
                try:
                    name_low = session.Process.name().lower()
                    if "python" in name_low:  # Ignore our own application sound cues
                        continue
                    meter = session._ctl.QueryInterface(IAudioMeterInformation)
                    peak = float(meter.GetPeakValue())
                    if peak > best_peak:
                        best_peak = peak
                        best_proc = session.Process
                except Exception:
                    continue

            if best_proc is None:
                return None

            proc_name = best_proc.name()
            proc_low = proc_name.lower()

            # 1. Check dedicated communication & media apps (Discord, Zoom, VLC, Spotify)
            if proc_low in KNOWN_APP_MAP:
                badge, subtitle = KNOWN_APP_MAP[proc_low]
                return DetectedAudioSource(
                    badge_label=badge,
                    subtitle_label=subtitle,
                    process_name=proc_name,
                )

            # 2. Check Web Browsers & inspect window title for YouTube / Meet / Twitch
            if proc_low in BROWSER_PROCESSES:
                browser_pretty = BROWSER_PROCESSES[proc_low]
                titles = " | ".join(_collect_browser_family_titles(best_proc)).lower()
                if "youtube" in titles:
                    return DetectedAudioSource(
                        badge_label="YOUTUBE",
                        subtitle_label=f"Received via YouTube ({browser_pretty})",
                        process_name=proc_name,
                    )
                if "meet.google" in titles or "google meet" in titles:
                    return DetectedAudioSource(
                        badge_label="MEET",
                        subtitle_label=f"Received via Google Meet ({browser_pretty})",
                        process_name=proc_name,
                    )
                if "twitch" in titles:
                    return DetectedAudioSource(
                        badge_label="TWITCH",
                        subtitle_label=f"Received via Twitch ({browser_pretty})",
                        process_name=proc_name,
                    )
                return DetectedAudioSource(
                    badge_label=browser_pretty.upper(),
                    subtitle_label=f"Received via {browser_pretty} Browser",
                    process_name=proc_name,
                )

            # 3. Any other desktop executable
            clean_name = proc_name.rsplit(".", 1)[0].upper()[:12]
            return DetectedAudioSource(
                badge_label=clean_name,
                subtitle_label=f"Received via {proc_name}",
                process_name=proc_name,
            )
        except Exception as exc:
            logger.debug("Audio session scan fallback: %s", exc)
            return None
