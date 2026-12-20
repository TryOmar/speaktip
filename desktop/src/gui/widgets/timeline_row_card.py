"""
Timeline Row Card Widget
========================
Speechify & Whisper Flow inspired activity cards with asymmetric visual hierarchy:
- [YOU - MIC]: Hero Spotlight Card with elevated purple-tinted surface, crisp border,
  thick 4px glowing violet accent bar, 48px left indent, 15px SemiBold bright white transcript,
  and prominent solid violet [YOU] badge.
- [DISCORD / SPEAKER]: Compact Context Strip with low 8px 14px padding, flat subtle slate
  background, thin 2px teal indicator, 48px right indent, 13px muted slate text,
  and inline single horizontal flow.
- Full theme parity across Obsidian Dark & Whisper Light. Strictly zero emojis.
"""

from __future__ import annotations

import re
from typing import Optional

from PySide6.QtCore import QMargins, QRectF, Qt, QTimer
from PySide6.QtGui import QColor, QPainter
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QGraphicsDropShadowEffect,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from src.contracts import CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    FONT_MONO,
    FONT_UI,
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_MUTED,
    get_icon,
    theme_manager,
)
from src.journal import JournalWriter

ARABIC_RE = re.compile(r'[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]')


def has_arabic(text: str) -> bool:
    """Return True if text contains any Arabic characters."""
    return bool(ARABIC_RE.search(text))


def format_bidi_text(text: str) -> str:
    """Wraps mixed Arabic/English clauses in Unicode First-Strong Isolation (FSI/PDI) so punctuation never inverts."""
    return f"\u2068{text}\u2069"


class TimelineRowCard(QFrame):
    """
    Asymmetric Activity Timeline Card:
    - [YOU]: Elevated Hero Spotlight Card (right track, 48px left indent).
    - [SPEAKER]: Minimalist Compact Context Strip (left track, 48px right indent).
    """

    def __init__(
        self,
        segment: TranscriptSegment,
        is_latest: bool = True,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.segment = segment
        self.feedback: Optional[CoachFeedback] = None
        self.is_latest = is_latest
        self.is_expanded = False
        self._is_hovered = False
        self.is_starred: bool = getattr(segment, "is_starred", False)
        if not self.is_starred:
            try:
                self.is_starred = JournalWriter().is_starred(self.segment.text)
            except Exception:
                pass

        speaker_label = getattr(self.segment, "speaker_label", "YOU")
        speaker_upper = str(speaker_label).upper() if speaker_label else "YOU"
        track = getattr(self.segment, "track", "you")
        self.is_you = (track == "you" and speaker_upper in ("YOU", ""))

        self.setObjectName("TimelineRowCard")
        self.setProperty("trackType", "you" if self.is_you else "speaker")
        self.setProperty("hasError", "false")
        self._init_ui()

        try:
            bridge.starred_toggled.connect(self._on_starred_toggled)
        except Exception:
            pass

    def _init_ui(self) -> None:
        speaker_label = getattr(self.segment, "speaker_label", "YOU")
        speaker_upper = str(speaker_label).upper() if speaker_label else "YOU"

        # Tabular Monospace Time (e.g. 10:13 PM)
        time_str = self.segment.timestamp.strftime("%I:%M %p")
        self.lbl_time = QLabel(time_str)
        self.lbl_time.setObjectName("MutedText")
        self.lbl_time.setStyleSheet(
            f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600; color: {TEXT_MUTED};"
        )

        # Latency Readout (Emerald < 400ms, Amber < 900ms, Crimson >= 900ms)
        lat = self.segment.inference_latency_ms
        lat_color = STATUS_ACTIVE if lat < 400 else (STATUS_PAUSED if lat < 900 else STATUS_ERROR)
        self.lbl_latency = QLabel(f"{lat:.0f} ms")
        self.lbl_latency.setStyleSheet(
            f"color: {lat_color}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 600;"
        )

        # Language tag pill ([EN] or [AR])
        lang = (self.segment.detected_language or "en").upper()
        self.pill_lang = QLabel(f"[{lang}]")
        self.pill_lang.setStyleSheet(
            f"background-color: rgba(100, 116, 139, 0.15); color: {TEXT_MUTED}; "
            f"border-radius: 4px; padding: 1px 5px; font-family: {FONT_MONO}; font-size: 9px; font-weight: 700;"
        )

        # [LATEST] Pill
        self.pill_latest = QLabel("LATEST")
        self.pill_latest.setStyleSheet(
            f"background-color: {ACCENT_PRIMARY}; color: #FFFFFF; "
            f"border-radius: 4px; padding: 1px 6px; font-family: {FONT_MONO}; font-size: 9px; font-weight: 700;"
        )
        self.pill_latest.setVisible(self.is_latest)
        self.latest_badge = self.pill_latest

        # 1-Click Copy Button
        self.btn_copy = QPushButton()
        self.btn_copy.setFixedSize(22, 22)
        self.btn_copy.setToolTip("Copy Text")
        self.btn_copy.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.8))
        self.btn_copy.setStyleSheet(
            "QPushButton { background: transparent; border: none; border-radius: 4px; padding: 2px; } "
            "QPushButton:hover { background-color: rgba(255, 255, 255, 0.08); }"
        )
        self.btn_copy.clicked.connect(self._copy_text)

        # Bookmark Star Button
        self.btn_star = QPushButton()
        self.btn_star.setFixedSize(22, 22)
        self.btn_star.setToolTip("Bookmark to Starred")
        self.btn_star.setStyleSheet(
            "QPushButton { background: transparent; border: none; border-radius: 4px; padding: 2px; } "
            "QPushButton:hover { background-color: rgba(255, 255, 255, 0.08); }"
        )
        self._update_star_icon()
        self.btn_star.clicked.connect(self.toggle_star)

        # Utterance Text Surface
        self.lbl_text = QLabel()
        self.lbl_text.setObjectName("UtteranceLabel")
        self.lbl_text.setWordWrap(True)
        self.lbl_text.setTextFormat(Qt.TextFormat.RichText)
        self.text_lbl = self.lbl_text

        # ── Expandable Coaching Insight Drawer ──
        self.drawer = QFrame()
        self.drawer.setObjectName("CoachDrawer")
        self.drawer.hide()

        drawer_layout = QVBoxLayout(self.drawer)
        drawer_layout.setContentsMargins(12, 10, 12, 10)
        drawer_layout.setSpacing(6)

        d_top = QHBoxLayout()
        d_top.setSpacing(8)

        self.pill_category = QLabel("[GRAMMAR]")
        self.pill_category.setFixedHeight(20)
        self.pill_category.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.pill_category.setStyleSheet(
            f"background-color: rgba(245, 158, 11, 0.16); color: {STATUS_PAUSED}; "
            f"border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 4px; "
            f"padding: 1px 6px; font-family: {FONT_MONO}; font-size: 9px; font-weight: 700;"
        )
        d_top.addWidget(self.pill_category, alignment=Qt.AlignmentFlag.AlignTop)

        self.lbl_corrected = QLabel("")
        self.lbl_corrected.setTextFormat(Qt.TextFormat.RichText)
        self.lbl_corrected.setWordWrap(True)
        self.lbl_corrected.setStyleSheet(f"font-size: 13px; font-family: {FONT_UI};")
        d_top.addWidget(self.lbl_corrected, stretch=1)
        drawer_layout.addLayout(d_top)

        self.lbl_rule = QLabel("")
        self.lbl_rule.setObjectName("SecondaryText")
        self.lbl_rule.setWordWrap(True)
        self.lbl_rule.setStyleSheet(f"font-size: 12px; font-family: {FONT_UI};")
        drawer_layout.addWidget(self.lbl_rule)

        if self.is_you:
            # ─────────────────────────────────────────────────────────────
            # A. [YOU - MIC] HERO SPOTLIGHT CARD
            # ─────────────────────────────────────────────────────────────
            self.accent_color = "#8B5CF6"
            self._accent_color = "#8B5CF6"

            root_layout = QHBoxLayout(self)
            root_layout.setContentsMargins(QMargins(22, 18, 22, 18))
            root_layout.setSpacing(16)
            self.root_layout = root_layout

            # Elevated soft hover shadow
            self._shadow = QGraphicsDropShadowEffect(self)
            self.setGraphicsEffect(self._shadow)
            self._update_shadow()

            # Dummy layout for test backward compatibility
            self.left_col = QVBoxLayout()
            self.left_col.setContentsMargins(0, 0, 0, 0)
            self.left_col.setSpacing(3)

            right_col = QVBoxLayout()
            right_col.setContentsMargins(0, 0, 0, 0)
            right_col.setSpacing(12)
            self.right_col = right_col

            meta_row = QHBoxLayout()
            meta_row.setContentsMargins(0, 0, 0, 0)
            meta_row.setSpacing(10)
            self.meta_row = meta_row

            meta_row.addWidget(self.lbl_time)
            meta_row.addWidget(self.lbl_latency)

            # Prominent Solid Violet Track Pill [YOU]
            self.pill_speaker = QLabel("[YOU]")
            self.pill_speaker.setStyleSheet(
                f"background-color: #8B5CF6; color: #FFFFFF; "
                f"border: 1px solid #7C3AED; border-radius: 4px; "
                f"padding: 2px 8px; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;"
            )
            meta_row.addWidget(self.pill_speaker)

            self.capsule_context = QLabel("Spoken by You (Microphone)")
            self.capsule_context.setObjectName("MutedText")
            self.capsule_context.setStyleSheet("font-size: 11px; font-weight: 600;")
            meta_row.addWidget(self.capsule_context)

            meta_row.addWidget(self.pill_lang)
            meta_row.addWidget(self.pill_latest)
            meta_row.addStretch()
            meta_row.addWidget(self.btn_copy)
            meta_row.addWidget(self.btn_star)

            right_col.addLayout(meta_row)

            self._render_text()
            right_col.addWidget(self.lbl_text)
            right_col.addWidget(self.drawer)
            root_layout.addLayout(right_col, stretch=1)

        else:
            # ─────────────────────────────────────────────────────────────
            # B. [DISCORD / SPEAKER] COMPACT CONTEXT STRIP
            # ─────────────────────────────────────────────────────────────
            if speaker_upper in ("DISCORD", "ZOOM", "TEAMS", "MEET"):
                badge_color = "#06B6D4"  # Teal
                source_app = getattr(self.segment, "source_app", "Discord")
                context_text = source_app if source_app.startswith("Received") else f"Received via {source_app}"
            else:
                badge_color = "#F59E0B"  # Amber for Media / System
                source_app = getattr(self.segment, "source_app", "System Speaker")
                context_text = source_app if source_app.startswith("Received") else f"Received via {source_app}"

            self.accent_color = badge_color
            self._accent_color = badge_color

            # Low-padding 8px 14px context row
            root_layout = QVBoxLayout(self)
            root_layout.setContentsMargins(QMargins(14, 8, 14, 8))
            root_layout.setSpacing(6)
            self.root_layout = root_layout

            # Flat subtle strip (no heavy drop shadow)
            self.setGraphicsEffect(None)

            # Dummy layouts for backward compatibility
            self.left_col = QVBoxLayout()
            self.right_col = root_layout

            # Single horizontal flow inline layout
            inline_row = QHBoxLayout()
            inline_row.setContentsMargins(0, 0, 0, 0)
            inline_row.setSpacing(10)
            self.meta_row = inline_row

            inline_row.addWidget(self.lbl_time)

            # Muted Speaker Pill ([DISCORD], [ZOOM], etc.)
            r_c = int(badge_color[1:3], 16)
            g_c = int(badge_color[3:5], 16)
            b_c = int(badge_color[5:7], 16)
            self.pill_speaker = QLabel(f"[{speaker_label}]")
            self.pill_speaker.setStyleSheet(
                f"background-color: rgba({r_c}, {g_c}, {b_c}, 0.15); color: {badge_color}; "
                f"border: 1px solid rgba({r_c}, {g_c}, {b_c}, 0.35); border-radius: 4px; "
                f"padding: 1px 6px; font-family: {FONT_MONO}; font-size: 9px; font-weight: 700;"
            )
            inline_row.addWidget(self.pill_speaker)

            self.capsule_context = QLabel(context_text)
            self.capsule_context.setObjectName("MutedText")
            self.capsule_context.setStyleSheet("font-size: 11px; font-weight: 500;")
            self.capsule_context.hide()

            # Inline spoken text
            self._render_text()
            inline_row.addWidget(self.lbl_text, stretch=1)

            inline_row.addWidget(self.lbl_latency)
            inline_row.addWidget(self.pill_lang)
            inline_row.addWidget(self.pill_latest)
            inline_row.addWidget(self.btn_copy)
            inline_row.addWidget(self.btn_star)

            root_layout.addLayout(inline_row)
            root_layout.addWidget(self.drawer)

    def _update_shadow(self) -> None:
        """Update soft hover elevation shadow based on current hover and theme mode."""
        if not self.is_you:
            return
        is_dark = (
            theme_manager.is_dark_theme()
            if hasattr(theme_manager, "is_dark_theme")
            else True
        )
        if hasattr(self, "_shadow") and self._shadow:
            if self._is_hovered:
                self._shadow.setBlurRadius(20)
                self._shadow.setOffset(0, 3)
                self._shadow.setColor(QColor(0, 0, 0, 75 if is_dark else 35))
            else:
                self._shadow.setBlurRadius(8)
                self._shadow.setOffset(0, 1)
                self._shadow.setColor(QColor(0, 0, 0, 30 if is_dark else 15))

    def enterEvent(self, event) -> None:
        self._is_hovered = True
        self._update_shadow()
        self.update()
        super().enterEvent(event)

    def leaveEvent(self, event) -> None:
        self._is_hovered = False
        self._update_shadow()
        self.update()
        super().leaveEvent(event)

    def paintEvent(self, event) -> None:
        super().paintEvent(event)
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)

        h = float(self.height())
        margin_left = float(self.contentsRect().left())

        if self.is_you:
            # Thick 4px glowing violet accent bar on the left
            stripe_w = 4.0
            stripe_h = max(8.0, h - 24.0)
            stripe_rect = QRectF(margin_left + 8.0, 12.0, stripe_w, stripe_h)
            color = QColor(getattr(self, "accent_color", "#8B5CF6"))
            color.setAlpha(255 if self._is_hovered else 220)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(color)
            painter.drawRoundedRect(stripe_rect, 2.0, 2.0)
        else:
            # Thin 2px teal indicator for speaker context strip
            stripe_w = 2.0
            stripe_h = max(6.0, h - 16.0)
            stripe_rect = QRectF(margin_left + 6.0, 8.0, stripe_w, stripe_h)
            color = QColor(getattr(self, "accent_color", "#06B6D4"))
            color.setAlpha(220 if self._is_hovered else 180)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(color)
            painter.drawRoundedRect(stripe_rect, 1.0, 1.0)

    def _render_text(self) -> None:
        raw_text = self.segment.text
        is_ar = has_arabic(raw_text)
        ar_count = len(ARABIC_RE.findall(raw_text))
        en_count = len(re.findall(r'[a-zA-Z]', raw_text))

        if is_ar and ar_count >= en_count:
            self.lbl_text.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        else:
            self.lbl_text.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)

        # Apply BiDi wrap
        bidi_text = format_bidi_text(raw_text)

        pal = theme_manager.get_palette()
        del_bg = pal.get("DIFF_DEL_BG", "#3F1D24")
        del_text = pal.get("DIFF_DEL_TEXT", "#F87171")
        is_dark = (
            theme_manager.is_dark_theme()
            if hasattr(theme_manager, "is_dark_theme")
            else True
        )

        if self.is_you:
            font_size = "15px"
            font_weight = "600"
            line_height = "1.45"
            txt_col = pal.get("TEXT_PRIMARY", "#F8FAFC" if is_dark else "#0F172A")
        else:
            font_size = "13px"
            font_weight = "500"
            line_height = "1.35"
            txt_col = pal.get("TEXT_SECONDARY", "#94A3B8" if is_dark else "#475569")

        # If feedback exists with error_span, highlight inline with strikethrough
        if self.feedback and self.feedback.has_error and self.feedback.error_span:
            span = self.feedback.error_span
            if span in bidi_text:
                styled_span = (
                    f'<span style="color: {del_text}; text-decoration: line-through; '
                    f'background-color: {del_bg}; padding: 0 3px; border-radius: 2px;">{span}</span>'
                )
                bidi_text = bidi_text.replace(span, styled_span, 1)

        html = (
            f'<div style="font-family: {FONT_UI}; font-size: {font_size}; font-weight: {font_weight}; line-height: {line_height}; color: {txt_col};">'
            f'{bidi_text}</div>'
        )
        self.lbl_text.setText(html)
        self.lbl_text.setStyleSheet(f"font-size: {font_size}; font-weight: {font_weight}; line-height: {line_height}; color: {txt_col};")

    def refresh_theme(self) -> None:
        """Refresh typography, diff colors, and drawer colors upon active theme change."""
        self._update_shadow()
        self._render_text()
        if self.feedback and self.feedback.has_error:
            pal = theme_manager.get_palette()
            active_col = pal.get("STATUS_ACTIVE", "#10B981")
            corr = self.feedback.corrected
            self.lbl_corrected.setText(
                f'<span style="color: {active_col}; font-weight: 600;">{corr}</span>'
            )
        self.style().unpolish(self)
        self.style().polish(self)
        self.update()

    def set_latest(self, is_latest: bool) -> None:
        """Toggle [LATEST] status pill badge."""
        self.is_latest = is_latest
        self.pill_latest.setVisible(is_latest)

    def append_utterance(self, segment: TranscriptSegment) -> None:
        """Append consecutive utterance text to this card and update timestamp/latency."""
        new_text = (segment.text or "").strip()
        if new_text:
            current_text = (self.segment.text or "").strip()
            if current_text:
                self.segment.text = f"{current_text} {new_text}"
            else:
                self.segment.text = new_text

        self.segment.timestamp = segment.timestamp
        self.segment.inference_latency_ms = segment.inference_latency_ms

        time_str = self.segment.timestamp.strftime("%I:%M %p")
        self.lbl_time.setText(time_str)

        lat = self.segment.inference_latency_ms
        lat_color = STATUS_ACTIVE if lat < 400 else (STATUS_PAUSED if lat < 900 else STATUS_ERROR)
        self.lbl_latency.setText(f"{lat:.0f} ms")
        self.lbl_latency.setStyleSheet(
            f"color: {lat_color}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 600;"
        )

        self._render_text()

    def attach_feedback(self, feedback: CoachFeedback) -> None:
        """Attach incoming coach feedback and reveal diff drawer if error flagged."""
        self.feedback = feedback
        if feedback.has_error:
            self.setProperty("hasError", "true")
            self.style().unpolish(self)
            self.style().polish(self)
            self.capsule_context.setText("Coaching Flagged")

            cat = (feedback.category or "Grammar").upper()
            self.pill_category.setText(f"[{cat}]")

            corr = feedback.corrected
            self.lbl_corrected.setText(
                f'<span style="color: {STATUS_ACTIVE}; font-weight: 600;">{corr}</span>'
            )

            alt = feedback.better_native_alternative or ""
            reason = feedback.reason or ""
            rule_text = f'"{alt}" — {reason}' if alt else reason
            self.lbl_rule.setText(rule_text)

            self.drawer.show()
            self.is_expanded = True
        else:
            self.setProperty("hasError", "false")
            self.style().unpolish(self)
            self.style().polish(self)
            self.capsule_context.setText("Coaching Verified")
            self.drawer.hide()
            self.is_expanded = False

        if self.is_starred:
            try:
                JournalWriter().add_starred({
                    "time": self.segment.timestamp.strftime("%Y-%m-%d %H:%M:%S"),
                    "text": self.segment.text,
                    "language": self.segment.detected_language or "en",
                    "corrected": feedback.corrected if feedback else "",
                    "better_native_alternative": feedback.better_native_alternative if feedback else "",
                    "reason": feedback.reason if feedback else "",
                    "category": getattr(feedback, "category", "Grammar") if feedback else "Grammar",
                    "status": "STARRED",
                    "mastered": False,
                })
            except Exception:
                pass

        self._render_text()

    def _update_star_icon(self) -> None:
        """Update star icon appearance based on current is_starred state."""
        if self.is_starred:
            self.btn_star.setIcon(get_icon("fa5s.star", "#F59E0B", scale_factor=0.85))
            self.btn_star.setToolTip("Starred (Click to remove)")
        else:
            self.btn_star.setIcon(get_icon("fa5.star", TEXT_MUTED, scale_factor=0.85))
            self.btn_star.setToolTip("Bookmark to Starred")

    def toggle_star(self) -> None:
        """Toggle star bookmark state, update UI icon, and persist to starred_corrections.json."""
        self.is_starred = not self.is_starred
        self._update_star_icon()

        item = {
            "time": self.segment.timestamp.strftime("%Y-%m-%d %H:%M:%S"),
            "text": self.segment.text,
            "language": self.segment.detected_language or "en",
            "corrected": self.feedback.corrected if self.feedback else "",
            "better_native_alternative": self.feedback.better_native_alternative if self.feedback else "",
            "reason": self.feedback.reason if self.feedback else "",
            "category": getattr(self.feedback, "category", "Grammar") if self.feedback else "Grammar",
            "status": "STARRED" if self.is_starred else "REMOVED",
            "mastered": False,
        }
        writer = JournalWriter()
        if self.is_starred:
            writer.add_starred(item)
        else:
            writer.remove_starred(self.segment.text)

        try:
            bridge.starred_toggled.emit(self.segment.text, self.is_starred)
        except Exception:
            pass

    def _save_bookmark(self) -> None:
        """Backward-compatibility alias."""
        self.toggle_star()

    def _on_starred_toggled(self, text: str, is_starred: bool) -> None:
        """Synchronize star icon when bookmark status changes externally."""
        if self.segment and self.segment.text.strip().lower() == text.strip().lower():
            if self.is_starred != is_starred:
                self.is_starred = is_starred
                self._update_star_icon()

    def _copy_text(self) -> None:
        txt = self.segment.text
        if self.feedback and self.feedback.corrected:
            txt = self.feedback.corrected
        QApplication.clipboard().setText(txt)
        self.btn_copy.setIcon(get_icon("fa5s.check", STATUS_ACTIVE, scale_factor=0.8))
        QTimer.singleShot(1500, lambda: self.btn_copy.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.8)))
