"""
Dual-Lane Studio Soundwave Monitor
==================================
Independent 60-FPS soundwave visualizer separating:
  - Lane 1: Near-End User Microphone ([YOU - MIC]) post-AEC and post-Bleed-Gate
  - Lane 2: Far-End System Speaker Loopback ([<SOURCE> - SPK])
Features logarithmic dBFS scaling (-52 dBFS to -6 dBFS), Silero VAD readouts,
Echo Blocked ghost trace, live word-by-word streaming tickers, and dynamic
active application attribution.
Strictly zero emojis. Full Obsidian Dark (#111722) and Whisper Light (#FFFFFF) parity.
"""

from __future__ import annotations

from collections import deque
import math
import time
from typing import Optional

from PySide6.QtCore import Qt, QTimer, QRectF
from PySide6.QtGui import QColor, QFont, QFontMetrics, QLinearGradient, QPainter, QPainterPath, QPen
from PySide6.QtWidgets import QFrame, QWidget

from src.contracts import AudioLevelSample, PartialTranscriptSegment
from src.gui.theme import FONT_MONO, FONT_UI, theme_manager


def _rms_to_dbfs(rms: float) -> float:
    if rms <= 1e-5:
        return -60.0
    return max(-60.0, min(0.0, 20.0 * math.log10(rms)))


def _dbfs_to_norm_bar(dbfs: float) -> float:
    """Maps -52 dBFS .. -6 dBFS linearly to 0.08 .. 1.0 height.
    Normal speech (-32 dBFS to -14 dBFS) animates at 40% to 85% height."""
    if dbfs <= -52.0:
        return 0.0
    return min(1.0, max(0.08, 0.08 + 0.92 * ((dbfs + 52.0) / 46.0)))


class WaveformMeterWidget(QFrame):
    """
    Dual-Lane 60-FPS Studio Soundwave Monitor with Live Word-by-Word Streaming:
      - Top Lane (82px): Near-End User Microphone ([YOU - MIC])
      - Bottom Lane (82px): Far-End System Speaker Loopback ([<SOURCE> - SPK])
    Total fixed height: 164px.
    Strictly zero emojis. Full Obsidian Dark (#111722) and Whisper Light (#FFFFFF) parity.
    """

    NUM_BARS = 60

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("WaveformMeterWidget")
        self.setFixedHeight(164)
        self.setFrameShape(QFrame.Shape.NoFrame)
        self.setStyleSheet("background: transparent; border: none;")

        # Rolling history buffers for scrolling soundwaves
        self._you_bars: deque[float] = deque([0.0] * self.NUM_BARS, maxlen=self.NUM_BARS)
        self._you_raw_bars: deque[float] = deque([0.0] * self.NUM_BARS, maxlen=self.NUM_BARS)
        self._spk_bars: deque[float] = deque([0.0] * self.NUM_BARS, maxlen=self.NUM_BARS)

        # Backward compatibility properties for tests
        self._history = self._you_bars
        self._current_rms: float = 0.0
        self._current_vad: float = 0.0

        # Live target states updated from AudioCaptureWorker
        self._you_rms: float = 0.0
        self._you_raw_rms: float = 0.0
        self._you_vad: float = 0.0
        self._spk_rms: float = 0.0
        self._spk_vad: float = 0.0
        self._erle_db: float = 0.0
        self._aec_active: bool = False
        self._bleed_blocked: bool = False
        self._is_double_talk: bool = False
        self._speaker_label: str = "SPEAKER"
        self._is_dark: bool = True
        self._is_listening: bool = True
        self._is_paused: bool = False
        self._solo_mode: bool = False
        self._filter_track: str = "all"  # "all", "you", or "discord"

        # Live Word-by-Word Streaming ticker text and timestamps
        self._you_partial_text: str = ""
        self._spk_partial_text: str = ""
        self._you_partial_ts: float = 0.0
        self._spk_partial_ts: float = 0.0

        # Cached QFont objects for zero-allocation 60-FPS render loop
        self._font_badge = QFont(FONT_UI, 8, QFont.Weight.Bold)
        self._font_mono = QFont(FONT_MONO, 8)
        self._font_status = QFont(FONT_UI, 8, QFont.Weight.Bold)
        self._font_live = QFont(FONT_UI)
        self._font_live.setPixelSize(12)
        self._font_live.setWeight(QFont.Weight.Medium)

        self._anim_timer = QTimer(self)
        self._anim_timer.setInterval(33)  # ~30 FPS bar advance
        self._anim_timer.timeout.connect(self._tick_animation)
        self._anim_timer.start()

    def hideEvent(self, event) -> None:
        """Energy saver: stop animation timer when hidden or minimized."""
        self._anim_timer.stop()
        super().hideEvent(event)

    def showEvent(self, event) -> None:
        """Resume animation timer when visible."""
        if not self._anim_timer.isActive():
            self._anim_timer.start(33)
        super().showEvent(event)

    def set_theme(self, is_dark: bool) -> None:
        self._is_dark = is_dark
        if hasattr(theme_manager, "current_mode"):
            theme_manager.current_mode = "dark" if is_dark else "light"
        self.update()

    def refresh_theme(self) -> None:
        """Synchronize with global theme_manager."""
        is_dark = (
            theme_manager.is_dark_theme()
            if hasattr(theme_manager, "is_dark_theme")
            else (getattr(theme_manager, "current_mode", "dark") == "dark")
        )
        self.set_theme(is_dark)

    def set_listening(self, listening: bool) -> None:
        self._is_listening = listening
        self._is_paused = not listening
        if not listening:
            self.reset()
        self.update()

    def set_paused(self, is_paused: bool) -> None:
        self.set_listening(not is_paused)

    def set_solo_mode(self, solo: bool) -> None:
        self._solo_mode = solo
        self.update()

    def set_track_filter(self, track: str) -> None:
        """Filter lane visibility: 'all', 'you', or 'discord'."""
        self._filter_track = track
        self.update()

    def set_partial_transcript(self, seg: PartialTranscriptSegment | object) -> None:
        """Slot for bridge.partial_transcript_ready signal."""
        track = getattr(seg, "track", "you")
        text = getattr(seg, "text", "")
        now = time.monotonic()
        if track == "you":
            self._you_partial_text = text
            self._you_partial_ts = now
        else:
            self._spk_partial_text = text
            self._spk_partial_ts = now
        self.update()

    def set_config(self, cfg_dict: dict) -> None:
        """Slot for bridge.config_updated signal."""
        audio = cfg_dict.get("audio", cfg_dict)
        coaching_mode = audio.get("coaching_mode") or cfg_dict.get("coach", {}).get("coaching_mode", "coach_you_only")
        loopback_enabled = audio.get("enable_speaker_loopback", True)
        self._solo_mode = (coaching_mode == "mic_only") or not loopback_enabled
        self.update()

    def reset(self) -> None:
        self._you_bars = deque([0.0] * self.NUM_BARS, maxlen=self.NUM_BARS)
        self._you_raw_bars = deque([0.0] * self.NUM_BARS, maxlen=self.NUM_BARS)
        self._spk_bars = deque([0.0] * self.NUM_BARS, maxlen=self.NUM_BARS)
        self._history = self._you_bars
        self._you_rms = 0.0
        self._you_raw_rms = 0.0
        self._you_vad = 0.0
        self._spk_rms = 0.0
        self._spk_vad = 0.0
        self._erle_db = 0.0
        self._aec_active = False
        self._bleed_blocked = False
        self._is_double_talk = False
        self._current_rms = 0.0
        self._current_vad = 0.0
        self._you_partial_text = ""
        self._spk_partial_text = ""
        self._you_partial_ts = 0.0
        self._spk_partial_ts = 0.0
        self.update()

    def update_level(self, sample: AudioLevelSample | float, vad_prob: float = 0.0) -> None:
        """
        Accepts either an AudioLevelSample contract object or legacy (rms, vad_prob)
        floats so all existing GUI unit tests pass without modification.
        """
        if isinstance(sample, AudioLevelSample):
            self._you_rms = float(sample.rms)
            self._you_raw_rms = float(getattr(sample, "raw_mic_rms", sample.rms))
            self._you_vad = float(sample.vad_probability)
            self._spk_rms = float(getattr(sample, "discord_rms", 0.0))
            self._spk_vad = float(getattr(sample, "discord_vad_probability", 0.0))
            self._erle_db = float(getattr(sample, "erle_db", 0.0))
            self._aec_active = bool(getattr(sample, "aec_active", False))
            self._bleed_blocked = bool(getattr(sample, "bleed_gate_closed", False))
            self._is_double_talk = bool(getattr(sample, "is_double_talk", False))
            label = getattr(sample, "active_speaker_label", "SPEAKER") or "SPEAKER"
            self._speaker_label = str(label).upper()
        else:
            self._you_rms = float(sample)
            self._you_raw_rms = float(sample)
            self._you_vad = float(vad_prob)

        self._current_rms = self._you_rms
        self._current_vad = self._you_vad

    def update_sample(self, sample: AudioLevelSample) -> None:
        """Structured AudioLevelSample slot."""
        self.update_level(sample)

    def _tick_animation(self) -> None:
        now = time.monotonic()
        if self._you_partial_text and (now - self._you_partial_ts > 2.5) and self._you_vad < 0.35:
            self._you_partial_text = ""
        if self._spk_partial_text and (now - self._spk_partial_ts > 2.5) and self._spk_vad < 0.35:
            self._spk_partial_text = ""

        if not self._is_listening:
            return

        you_db = _rms_to_dbfs(self._you_rms)
        raw_db = _rms_to_dbfs(self._you_raw_rms)
        spk_db = _rms_to_dbfs(self._spk_rms)

        you_norm = _dbfs_to_norm_bar(you_db) if self._you_rms > 0.001 else 0.0
        raw_norm = _dbfs_to_norm_bar(raw_db) if self._you_raw_rms > 0.001 else 0.0
        spk_norm = _dbfs_to_norm_bar(spk_db) if (self._spk_rms > 0.001 and not self._solo_mode) else 0.0

        self._you_bars.append(you_norm)
        self._you_raw_bars.append(raw_norm)
        self._spk_bars.append(spk_norm)
        self.update()

    def paintEvent(self, _event) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)

        w = float(self.width())
        h = float(self.height())
        mid_y = 82.0

        is_dark = (
            theme_manager.is_dark_theme()
            if hasattr(theme_manager, "is_dark_theme")
            else (theme_manager.current_mode == "dark" if hasattr(theme_manager, "current_mode") else self._is_dark)
        )
        self._is_dark = is_dark

        if is_dark:
            # Obsidian Dark Palette
            card_border_color = QColor("#1E293B")
            divider_color = QColor("#1E293B")
            inactive_bar_color = QColor("#263248")
            muted_telemetry_color = QColor("#94A3B8")
            live_active_color = QColor("#E2E8F0")
            live_idle_color = QColor("#475569")
        else:
            # Whisper Light Palette
            card_border_color = QColor("#E2E8F0")
            divider_color = QColor("#F1F5F9")
            inactive_bar_color = QColor("#CBD5E1")
            muted_telemetry_color = QColor("#64748B")
            live_active_color = QColor("#334155")
            live_idle_color = QColor("#94A3B8")

        # Card background & border
        card_rect = QRectF(0.75, 0.75, w - 1.5, h - 1.5)
        card_path = QPainterPath()
        card_path.addRoundedRect(card_rect, 8.0, 8.0)

        if is_dark:
            card_bg = QColor("#111722")
            painter.fillPath(card_path, card_bg)
        else:
            # Pure white #FFFFFF with soft inner tint #F8FAFC
            bg_gradient = QLinearGradient(0.0, 0.0, 0.0, h)
            bg_gradient.setColorAt(0.0, QColor("#FFFFFF"))
            bg_gradient.setColorAt(0.5, QColor("#FFFFFF"))
            bg_gradient.setColorAt(1.0, QColor("#F8FAFC"))
            painter.fillPath(card_path, bg_gradient)

        painter.strokePath(card_path, QPen(card_border_color, 1.5))
        painter.setBrush(Qt.BrushStyle.NoBrush)

        # Track filter layout: Side-by-side columns or single-track expansion
        mid_x = w / 2.0
        track_filter = getattr(self, "_filter_track", "all")

        if track_filter == "you":
            lane_you_rect = QRectF(0, 0, w, h)
            lane_spk_rect = None
        elif track_filter == "discord":
            lane_you_rect = None
            lane_spk_rect = QRectF(0, 0, w, h)
        else:
            lane_you_rect = QRectF(0, 0, mid_x, h)
            lane_spk_rect = QRectF(mid_x, 0, w - mid_x, h)
            # Center vertical divider separating Left (Mic) and Right (Speaker)
            painter.setPen(QPen(divider_color, 1.0))
            painter.drawLine(int(mid_x), 12, int(mid_x), int(h - 12))

        # Draw Lane 1: Left Half (YOU - MIC)
        if lane_you_rect is not None:
            self._draw_lane(
                painter=painter,
                lane_rect=lane_you_rect,
                badge_text="YOU - MIC",
                badge_color=QColor("#8B5CF6"),
                bars=self._you_bars,
                ghost_bars=self._you_raw_bars if (self._aec_active or self._erle_db > 0.5 or self._bleed_blocked) else None,
                rms=self._you_rms,
                vad_prob=self._you_vad,
                status_text=self._get_mic_status_text(),
                status_color=self._get_mic_status_color(),
                partial_text=self._you_partial_text,
                is_solo=False,
                inactive_bar_color=inactive_bar_color,
                muted_telemetry_color=muted_telemetry_color,
                live_active_color=live_active_color,
                live_idle_color=live_idle_color,
                is_dark=is_dark,
            )

        # Draw Lane 2: Right Half (DYNAMIC SPEAKER SOURCE)
        if lane_spk_rect is not None:
            if self._solo_mode:
                spk_badge = "SPEAKER (OFF)"
                spk_accent = muted_telemetry_color
                spk_status = "DISABLED"
                spk_status_color = muted_telemetry_color
                spk_partial = ""
            else:
                is_media = self._speaker_label in {
                    "YOUTUBE", "CHROME", "EDGE", "BRAVE", "FIREFOX", "VIDEO", "SPOTIFY"
                }
                label = self._speaker_label if self._speaker_label not in ("", "SPEAKER") else "DISCORD"
                spk_badge = f"{label} - SPK"
                spk_accent = QColor("#F59E0B") if is_media else QColor("#06B6D4")
                if self._aec_active and self._erle_db > 0.5:
                    spk_status = f"AEC -{self._erle_db:.1f} dB"
                    spk_status_color = QColor("#10B981")  # Emerald green: echo cancellation
                elif self._spk_rms > 0.004:
                    spk_status = "STREAM ACTIVE"
                    spk_status_color = spk_accent
                else:
                    spk_status = "SILENT"
                    spk_status_color = muted_telemetry_color
                spk_partial = self._spk_partial_text

            self._draw_lane(
                painter=painter,
                lane_rect=lane_spk_rect,
                badge_text=spk_badge,
                badge_color=spk_accent,
                bars=self._spk_bars,
                ghost_bars=None,
                rms=self._spk_rms if not self._solo_mode else 0.0,
                vad_prob=self._spk_vad if not self._solo_mode else 0.0,
                status_text=spk_status,
                status_color=spk_status_color,
                partial_text=spk_partial,
                is_solo=self._solo_mode,
                inactive_bar_color=inactive_bar_color,
                muted_telemetry_color=muted_telemetry_color,
                live_active_color=live_active_color,
                live_idle_color=live_idle_color,
                is_dark=is_dark,
            )

    def _get_mic_status_text(self) -> str:
        if not self._is_listening:
            return "MUTED"
        if (self._you_vad >= 0.65 and self._spk_rms > 0.006 and not self._solo_mode) or self._is_double_talk:
            return "DOUBLE-TALK"
        if self._bleed_blocked:
            return "ECHO BLOCKED"
        if self._spk_rms > 0.006 and not self._solo_mode and (self._aec_active or self._erle_db > 0.5):
            return "ECHO CANCELED"
        if self._you_vad >= 0.5:
            return "SPEAKING"
        return "LISTENING"

    def _get_mic_status_color(self) -> QColor:
        if not self._is_listening:
            return QColor("#F59E0B")
        if (self._you_vad >= 0.65 and self._spk_rms > 0.006 and not self._solo_mode) or self._is_double_talk:
            return QColor("#8B5CF6")  # Violet: double-talk detected
        if (self._spk_rms > 0.006 and not self._solo_mode and (self._aec_active or self._erle_db > 0.5 or self._bleed_blocked)):
            return QColor("#10B981")  # Emerald green: echo successfully canceled
        if self._you_vad >= 0.5:
            return QColor("#8B5CF6")  # Violet: user speech detected
        return QColor("#64748B")

    def _draw_lane(
        self,
        painter: QPainter,
        lane_rect: QRectF,
        badge_text: str,
        badge_color: QColor,
        bars: deque[float],
        ghost_bars: deque[float] | None,
        rms: float,
        vad_prob: float,
        status_text: str,
        status_color: QColor,
        partial_text: str,
        is_solo: bool,
        inactive_bar_color: QColor,
        muted_telemetry_color: QColor,
        live_active_color: QColor,
        live_idle_color: QColor,
        is_dark: bool,
    ) -> None:
        lane_x = lane_rect.left()
        lane_top = lane_rect.top()
        lane_w = lane_rect.width()
        lane_h = lane_rect.height()

        painter.setBrush(Qt.BrushStyle.NoBrush)

        is_side_by_side = lane_h >= 120.0

        if is_side_by_side:
            # ── 1. Row A: Top Bar (Badge + Status + Telemetry) ──
            row_a_top = lane_top + 10.0

            # Dynamic badge sizing: accommodate text with comfortable padding
            fm_badge = QFontMetrics(self._font_badge)
            badge_text_w = fm_badge.horizontalAdvance(badge_text)
            badge_w = max(88.0, float(badge_text_w + 36.0))
            badge_h = 24.0
            badge_rect = QRectF(lane_x + 14.0, row_a_top, badge_w, badge_h)

            bp = QPainterPath()
            bp.addRoundedRect(badge_rect, 6.0, 6.0)
            badge_bg = QColor(badge_color)
            badge_bg.setAlpha(26 if is_dark else 18)
            painter.fillPath(bp, badge_bg)
            badge_pen = QColor(badge_color)
            badge_pen.setAlpha(75 if is_dark else 55)
            painter.strokePath(bp, QPen(badge_pen, 1.0))

            # 6px status dot
            dot_rect = QRectF(badge_rect.left() + 10.0, badge_rect.center().y() - 3.0, 6.0, 6.0)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(badge_color if not is_solo else inactive_bar_color)
            painter.drawEllipse(dot_rect)
            painter.setBrush(Qt.BrushStyle.NoBrush)

            # Bold track label with dynamic breathing room
            label_rect = QRectF(badge_rect.left() + 24.0, badge_rect.top(), badge_w - 34.0, badge_h)
            painter.setFont(self._font_badge)
            badge_text_color = (
                (badge_color.lighter(125) if is_dark else badge_color.darker(115))
                if not is_solo
                else muted_telemetry_color
            )
            painter.setPen(badge_text_color)
            painter.drawText(label_rect, Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft, badge_text)

            # Dynamic status pill on far right
            fm_status = QFontMetrics(self._font_status)
            status_text_w = fm_status.horizontalAdvance(status_text)
            status_w = max(78.0, float(status_text_w + 24.0))
            status_h = 24.0
            status_x = lane_x + lane_w - 14.0 - status_w
            status_rect = QRectF(status_x, row_a_top, status_w, status_h)

            sp = QPainterPath()
            sp.addRoundedRect(status_rect, 5.0, 5.0)
            s_bg = QColor(status_color)
            s_bg.setAlpha(28 if is_dark else 20)
            painter.fillPath(sp, s_bg)
            s_border = QColor(status_color)
            s_border.setAlpha(180 if is_dark else 150)
            painter.strokePath(sp, QPen(s_border, 1.0))

            status_text_color = status_color.lighter(120) if is_dark else status_color.darker(115)
            painter.setFont(self._font_status)
            painter.setPen(status_text_color)
            painter.drawText(status_rect, Qt.AlignmentFlag.AlignCenter, status_text)

            # Tabular Monospace Telemetry badge
            telem_w = 114.0
            telem_x = status_x - 10.0 - telem_w
            if lane_w >= 350.0 and telem_x > (badge_rect.right() + 10.0):
                telem_rect = QRectF(telem_x, row_a_top + 1.0, telem_w, 22.0)
                dbfs = _rms_to_dbfs(rms)
                vad_pct = int(round(vad_prob * 100.0))
                metrics_str = f"{dbfs:5.1f} dB  |  VAD {vad_pct:2d}%"
                painter.setFont(self._font_mono)
                painter.setPen(muted_telemetry_color)
                painter.drawText(
                    telem_rect,
                    Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter,
                    metrics_str,
                )

            # ── 2. Row B: Center Scrolling Soundwave Bars ──
            wave_left = lane_x + 14.0
            wave_right = lane_x + lane_w - 14.0
            wave_w = max(40.0, wave_right - wave_left)
            bar_cy = lane_top + 72.0
            max_bar_h = 44.0

            n = len(bars)
            step = wave_w / float(n)
            bar_w = 3.5 if step >= 6.5 else max(2.0, step - 2.0)

            if ghost_bars is not None:
                ghost_color = QColor("#64748B" if is_dark else "#94A3B8")
                ghost_color.setAlpha(45)
                painter.setPen(Qt.PenStyle.NoPen)
                painter.setBrush(ghost_color)
                for i, g_val in enumerate(ghost_bars):
                    gbh = max(2.5, g_val * max_bar_h)
                    gbx = wave_left + i * step
                    painter.drawRoundedRect(QRectF(gbx, bar_cy - gbh / 2.0, bar_w, gbh), 1.5, 1.5)

            for i, val in enumerate(bars):
                bh = max(2.5, val * max_bar_h)
                bx = wave_left + i * step
                bar_rect = QRectF(bx, bar_cy - bh / 2.0, bar_w, bh)

                if val < 0.05 or is_solo:
                    painter.setPen(Qt.PenStyle.NoPen)
                    painter.setBrush(inactive_bar_color)
                    painter.drawRoundedRect(bar_rect, 1.5, 1.5)
                else:
                    grad = QLinearGradient(bx, bar_rect.top(), bx, bar_rect.bottom())
                    c_top = QColor(badge_color).lighter(125)
                    c_mid = QColor(badge_color)
                    c_bot = QColor(badge_color).darker(115)

                    if vad_prob < 0.5:
                        alpha = 180 if is_dark else 160
                        c_top.setAlpha(alpha)
                        c_mid.setAlpha(alpha)
                        c_bot.setAlpha(alpha)
                    else:
                        c_top.setAlpha(255)
                        c_mid.setAlpha(255)
                        c_bot.setAlpha(240)

                    grad.setColorAt(0.0, c_top)
                    grad.setColorAt(0.5, c_mid)
                    grad.setColorAt(1.0, c_bot)

                    painter.setPen(Qt.PenStyle.NoPen)
                    painter.setBrush(grad)
                    painter.drawRoundedRect(bar_rect, 1.5, 1.5)

            # ── 3. Row C: Streaming Live Ticker (Bottom) ──
            row_c_top = lane_top + 120.0
            row_c_h = 28.0

            bar_rect = QRectF(lane_x + 14.0, lane_top + 127.0, 3.0, 14.0)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(badge_color if not is_solo else inactive_bar_color)
            painter.drawRoundedRect(bar_rect, 1.5, 1.5)
            painter.setBrush(Qt.BrushStyle.NoBrush)

            text_x = lane_x + 23.0
            text_w = max(40.0, lane_w - (text_x - lane_x) - 14.0)
            live_rect = QRectF(text_x, row_c_top, text_w, row_c_h)

            painter.setFont(self._font_live)

            if is_solo:
                live_str = "Speaker loopback disabled in Solo Mode"
                live_color = live_idle_color
            elif partial_text and partial_text.strip():
                live_str = f'Live: "{partial_text.strip()}"'
                live_color = live_active_color
            else:
                live_str = "Waiting for speech..."
                live_color = live_idle_color

            elided_text = painter.fontMetrics().elidedText(
                live_str, Qt.TextElideMode.ElideRight, int(live_rect.width())
            )
            painter.setPen(live_color)
            painter.drawText(
                live_rect,
                Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter,
                elided_text,
            )
        else:
            # ── Compact 82px Height Mode ──
            row_a_cy = lane_top + 22.0

            fm_badge = QFontMetrics(self._font_badge)
            badge_text_w = fm_badge.horizontalAdvance(badge_text)
            badge_w = max(90.0, float(badge_text_w + 36.0))
            badge_h = 26.0
            badge_rect = QRectF(lane_x + 16.0, lane_top + 9.0, badge_w, badge_h)

            bp = QPainterPath()
            bp.addRoundedRect(badge_rect, 6.0, 6.0)
            badge_bg = QColor(badge_color)
            badge_bg.setAlpha(26 if is_dark else 18)
            painter.fillPath(bp, badge_bg)
            badge_pen = QColor(badge_color)
            badge_pen.setAlpha(75 if is_dark else 55)
            painter.strokePath(bp, QPen(badge_pen, 1.0))

            dot_rect = QRectF(badge_rect.left() + 10.0, badge_rect.center().y() - 3.0, 6.0, 6.0)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(badge_color if not is_solo else inactive_bar_color)
            painter.drawEllipse(dot_rect)
            painter.setBrush(Qt.BrushStyle.NoBrush)

            label_rect = QRectF(badge_rect.left() + 24.0, badge_rect.top(), badge_w - 34.0, badge_h)
            painter.setFont(self._font_badge)
            badge_text_color = (
                (badge_color.lighter(125) if is_dark else badge_color.darker(115))
                if not is_solo
                else muted_telemetry_color
            )
            painter.setPen(badge_text_color)
            painter.drawText(label_rect, Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft, badge_text)

            fm_status = QFontMetrics(self._font_status)
            status_text_w = fm_status.horizontalAdvance(status_text)
            status_w = max(78.0, float(status_text_w + 24.0))
            status_h = 24.0
            status_x = lane_x + lane_w - 16.0 - status_w
            status_y = row_a_cy - 12.0
            status_rect = QRectF(status_x, status_y, status_w, status_h)

            sp = QPainterPath()
            sp.addRoundedRect(status_rect, 5.0, 5.0)
            s_bg = QColor(status_color)
            s_bg.setAlpha(28 if is_dark else 20)
            painter.fillPath(sp, s_bg)
            s_border = QColor(status_color)
            s_border.setAlpha(180 if is_dark else 150)
            painter.strokePath(sp, QPen(s_border, 1.0))

            status_text_color = status_color.lighter(120) if is_dark else status_color.darker(115)
            painter.setFont(self._font_status)
            painter.setPen(status_text_color)
            painter.drawText(status_rect, Qt.AlignmentFlag.AlignCenter, status_text)

            telem_w = 124.0
            telem_right = status_x - 10.0
            telem_left = telem_right - telem_w
            telem_rect = QRectF(telem_left, row_a_cy - 11.0, telem_w, 22.0)

            dbfs = _rms_to_dbfs(rms)
            vad_pct = int(round(vad_prob * 100.0))
            metrics_str = f"{dbfs:5.1f} dB  |  VAD {vad_pct:2d}%"

            painter.setFont(self._font_mono)
            painter.setPen(muted_telemetry_color)
            painter.drawText(
                telem_rect,
                Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter,
                metrics_str,
            )

            wave_left = badge_rect.right() + 14.0
            wave_right = max(wave_left + 60.0, telem_left - 12.0)
            wave_w = wave_right - wave_left
            max_bar_h = 32.0

            n = len(bars)
            step = wave_w / float(n)
            bar_w = 3.5 if step >= 6.5 else max(2.0, step - 2.0)

            if ghost_bars is not None:
                ghost_color = QColor("#64748B" if is_dark else "#94A3B8")
                ghost_color.setAlpha(45)
                painter.setPen(Qt.PenStyle.NoPen)
                painter.setBrush(ghost_color)
                for i, g_val in enumerate(ghost_bars):
                    gbh = max(2.5, g_val * max_bar_h)
                    gbx = wave_left + i * step
                    painter.drawRoundedRect(QRectF(gbx, row_a_cy - gbh / 2.0, bar_w, gbh), 1.5, 1.5)
                painter.setBrush(Qt.BrushStyle.NoBrush)

            for i, val in enumerate(bars):
                bh = max(2.5, val * max_bar_h)
                bx = wave_left + i * step
                bar_rect = QRectF(bx, row_a_cy - bh / 2.0, bar_w, bh)

                if val < 0.05 or is_solo:
                    painter.setPen(Qt.PenStyle.NoPen)
                    painter.setBrush(inactive_bar_color)
                    painter.drawRoundedRect(bar_rect, 1.5, 1.5)
                else:
                    grad = QLinearGradient(bx, bar_rect.top(), bx, bar_rect.bottom())
                    c_top = QColor(badge_color).lighter(125)
                    c_mid = QColor(badge_color)
                    c_bot = QColor(badge_color).darker(115)

                    if vad_prob < 0.5:
                        alpha = 180 if is_dark else 160
                        c_top.setAlpha(alpha)
                        c_mid.setAlpha(alpha)
                        c_bot.setAlpha(alpha)
                    else:
                        c_top.setAlpha(255)
                        c_mid.setAlpha(255)
                        c_bot.setAlpha(240)

                    grad.setColorAt(0.0, c_top)
                    grad.setColorAt(0.5, c_mid)
                    grad.setColorAt(1.0, c_bot)

                    painter.setPen(Qt.PenStyle.NoPen)
                    painter.setBrush(grad)
                    painter.drawRoundedRect(bar_rect, 1.5, 1.5)

            painter.setBrush(Qt.BrushStyle.NoBrush)

            row_b_top = lane_top + 52.0
            row_b_h = 30.0

            bar_rect = QRectF(lane_x + 18.0, lane_top + 60.0, 3.0, 14.0)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(badge_color if not is_solo else inactive_bar_color)
            painter.drawRoundedRect(bar_rect, 1.5, 1.5)
            painter.setBrush(Qt.BrushStyle.NoBrush)

            text_x = lane_x + 29.0
            text_w = max(40.0, lane_w - (text_x - lane_x) - 16.0)
            live_rect = QRectF(text_x, row_b_top, text_w, row_b_h)

            painter.setFont(self._font_live)

            if is_solo:
                live_str = "Speaker loopback disabled in Solo Mode"
                live_color = live_idle_color
            elif partial_text and partial_text.strip():
                live_str = f'Live: "{partial_text.strip()}"'
                live_color = live_active_color
            else:
                live_str = "Waiting for speech..."
                live_color = live_idle_color

            elided_text = painter.fontMetrics().elidedText(
                live_str, Qt.TextElideMode.ElideRight, int(live_rect.width())
            )
            painter.setPen(live_color)
            painter.drawText(
                live_rect,
                Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter,
                elided_text,
            )

