"""
Timeline Row Card Widget
========================
Speechify & Whisper Flow inspired 2-column activity row:
Left column: Tabular timestamp + latency readout.
Right column: Metadata context, [LATEST] badge, BiDi Arabic/English utterance,
and expandable inline Coach Insight diff drawer.
Strictly zero emojis.
"""

from __future__ import annotations

import re
from typing import Optional

from PySide6.QtCore import Qt, QTimer
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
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
    TEXT_PRIMARY,
    TEXT_SECONDARY,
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
    """Speechify 2-column timeline activity card with inline grammar diff drawer."""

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
        self.is_starred: bool = getattr(segment, "is_starred", False)
        if not self.is_starred:
            try:
                self.is_starred = JournalWriter().is_starred(self.segment.text)
            except Exception:
                pass

        self.setObjectName("TimelineRowCard")
        self.setProperty("hasError", "false")
        self._init_ui()

        try:
            bridge.starred_toggled.connect(self._on_starred_toggled)
        except Exception:
            pass

    def _init_ui(self) -> None:
        root_layout = QHBoxLayout(self)
        root_layout.setContentsMargins(16, 12, 16, 12)
        root_layout.setSpacing(16)

        # ── Left Column (Fixed 76px): Tabular Timestamp + STT Latency (Zero Box Clutter) ──
        left_col = QVBoxLayout()
        left_col.setContentsMargins(0, 0, 0, 0)
        left_col.setSpacing(3)
        left_col.setAlignment(Qt.AlignmentFlag.AlignTop)

        # Tabular Monospace Time (e.g. 04:17 PM)
        time_str = self.segment.timestamp.strftime("%I:%M %p")
        self.lbl_time = QLabel(time_str)
        self.lbl_time.setObjectName("MutedText")
        self.lbl_time.setFixedWidth(76)
        self.lbl_time.setStyleSheet(
            f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 600;"
        )
        left_col.addWidget(self.lbl_time)

        # Latency Sub-label (Emerald < 400ms, Amber < 900ms, Crimson >= 900ms)
        lat = self.segment.inference_latency_ms
        lat_color = STATUS_ACTIVE if lat < 400 else (STATUS_PAUSED if lat < 900 else STATUS_ERROR)
        self.lbl_latency = QLabel(f"{lat:.0f} ms")
        self.lbl_latency.setFixedWidth(76)
        self.lbl_latency.setStyleSheet(
            f"color: {lat_color}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 600;"
        )
        left_col.addWidget(self.lbl_latency)

        root_layout.addLayout(left_col)

        # ── Right Column: Metadata Row + Utterance + Expandable Diff Drawer ──
        right_col = QVBoxLayout()
        right_col.setContentsMargins(0, 0, 0, 0)
        right_col.setSpacing(6)

        # 1. Top Metadata Row
        meta_row = QHBoxLayout()
        meta_row.setContentsMargins(0, 0, 0, 0)
        meta_row.setSpacing(8)

        # Source context capsule
        self.capsule_context = QLabel("Dictated in Voice Coach")
        self.capsule_context.setObjectName("MutedText")
        self.capsule_context.setStyleSheet(f"font-size: 11px; font-weight: 600;")
        meta_row.addWidget(self.capsule_context)

        # Language tag pill ([EN] or [AR])
        lang = (self.segment.detected_language or "en").upper()
        self.pill_lang = QLabel(f"[{lang}]")
        self.pill_lang.setStyleSheet(
            f"background-color: rgba(100, 116, 139, 0.15); color: {TEXT_MUTED}; "
            f"border-radius: 4px; padding: 1px 5px; font-family: {FONT_MONO}; font-size: 9px; font-weight: 700;"
        )
        meta_row.addWidget(self.pill_lang)

        # [LATEST] Indigo Pill
        self.pill_latest = QLabel("LATEST")
        self.pill_latest.setStyleSheet(
            f"background-color: {ACCENT_PRIMARY}; color: #FFFFFF; "
            f"border-radius: 4px; padding: 1px 6px; font-family: {FONT_MONO}; font-size: 9px; font-weight: 700;"
        )
        self.pill_latest.setVisible(self.is_latest)
        meta_row.addWidget(self.pill_latest)

        meta_row.addStretch()

        # 1-Click Copy Button
        self.btn_copy = QPushButton()
        self.btn_copy.setFixedSize(24, 24)
        self.btn_copy.setToolTip("Copy Text")
        self.btn_copy.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.85))
        self.btn_copy.setStyleSheet(
            "QPushButton { background: transparent; border: none; border-radius: 4px; padding: 2px; } "
            "QPushButton:hover { background-color: rgba(255, 255, 255, 0.08); }"
        )
        self.btn_copy.clicked.connect(self._copy_text)
        meta_row.addWidget(self.btn_copy)

        # Interactive Star Bookmark Button
        self.btn_star = QPushButton()
        self.btn_star.setFixedSize(24, 24)
        self.btn_star.setToolTip("Bookmark to Starred")
        self.btn_star.setStyleSheet(
            "QPushButton { background: transparent; border: none; border-radius: 4px; padding: 2px; } "
            "QPushButton:hover { background-color: rgba(255, 255, 255, 0.08); }"
        )
        self._update_star_icon()
        self.btn_star.clicked.connect(self.toggle_star)
        meta_row.addWidget(self.btn_star)

        right_col.addLayout(meta_row)

        # 2. Utterance Text Surface (Clean typography, word-wrapped, zero box borders)
        self.lbl_text = QLabel()
        self.lbl_text.setObjectName("UtteranceLabel")
        self.lbl_text.setWordWrap(True)
        self.lbl_text.setTextFormat(Qt.TextFormat.RichText)
        self.text_lbl = self.lbl_text  # Backward compatibility alias
        self.latest_badge = self.pill_latest  # Backward compatibility alias
        self._render_text()
        right_col.addWidget(self.lbl_text)

        # 3. Expandable Coaching Insight Drawer (Hidden when perfect)
        self.drawer = QFrame()
        self.drawer.setObjectName("CoachDrawer")
        self.drawer.hide()

        drawer_layout = QVBoxLayout(self.drawer)
        drawer_layout.setContentsMargins(12, 10, 12, 10)
        drawer_layout.setSpacing(6)

        # Top Drawer Row: Category Pill + Corrected text
        d_top = QHBoxLayout()
        d_top.setSpacing(8)

        self.pill_category = QLabel("[GRAMMAR]")
        self.pill_category.setStyleSheet(
            f"background-color: rgba(245, 158, 11, 0.16); color: {STATUS_PAUSED}; "
            f"border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 4px; "
            f"padding: 1px 6px; font-family: {FONT_MONO}; font-size: 9px; font-weight: 700;"
        )
        d_top.addWidget(self.pill_category)

        self.lbl_corrected = QLabel("")
        self.lbl_corrected.setTextFormat(Qt.TextFormat.RichText)
        self.lbl_corrected.setWordWrap(True)
        self.lbl_corrected.setStyleSheet(f"font-size: 13px; font-family: {FONT_UI};")
        d_top.addWidget(self.lbl_corrected, stretch=1)
        drawer_layout.addLayout(d_top)

        # Native Phrasing & Rule Explanation
        self.lbl_rule = QLabel("")
        self.lbl_rule.setObjectName("SecondaryText")
        self.lbl_rule.setWordWrap(True)
        self.lbl_rule.setStyleSheet(f"font-size: 12px; font-family: {FONT_UI};")
        drawer_layout.addWidget(self.lbl_rule)

        right_col.addWidget(self.drawer)
        root_layout.addLayout(right_col, stretch=1)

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

        # Retrieve dynamic theme tokens
        pal = theme_manager.get_palette()
        del_bg = pal.get("DIFF_DEL_BG", "#3F1D24")
        del_text = pal.get("DIFF_DEL_TEXT", "#F87171")
        txt_col = pal.get("TEXT_PRIMARY", "#F8FAFC")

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
            f'<div style="font-family: {FONT_UI}; font-size: 14px; line-height: 22px; color: {txt_col};">'
            f'{bidi_text}</div>'
        )
        self.lbl_text.setText(html)

    def refresh_theme(self) -> None:
        """Refresh typography, diff colors, and drawer colors upon active theme change."""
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

    def set_latest(self, is_latest: bool) -> None:
        """Toggle [LATEST] status pill badge."""
        self.is_latest = is_latest
        self.pill_latest.setVisible(is_latest)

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
        else:
            self.btn_star.setIcon(get_icon("fa5r.star", TEXT_MUTED, scale_factor=0.85))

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
        self.btn_copy.setIcon(get_icon("fa5s.check", STATUS_ACTIVE, scale_factor=0.85))
        QTimer.singleShot(1500, lambda: self.btn_copy.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.85)))
