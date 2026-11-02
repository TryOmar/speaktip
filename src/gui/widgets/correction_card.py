"""
Correction Card Widget
======================
High-contrast diff-style card presenting coach evaluations.
Structured rows: Category & Rule header, Original, Grammatical Correction, and Native Upgrade.
Strictly zero emojis.
"""

from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QSizePolicy,
    QVBoxLayout,
)

from src.contracts import CoachFeedback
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


class CorrectionCard(QFrame):
    """Structured visual card displaying one coaching tip."""

    def __init__(self, feedback: CoachFeedback, timestamp_str: str = "", parent: QFrame | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("CorrectionCard")
        self.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Minimum)
        self.feedback = feedback

        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 12, 14, 12)
        layout.setSpacing(10)

        # ── Header bar: Category badge + Rule reason badge + optional timestamp + copy button ──
        header_layout = QHBoxLayout()
        header_layout.setContentsMargins(0, 0, 0, 0)
        header_layout.setSpacing(8)

        category_text = getattr(feedback, "category", "Grammar").upper()
        self.badge_cat = QLabel(f"[{category_text}]")
        self.badge_cat.setStyleSheet(
            f"background-color: rgba(139, 92, 246, 0.2); color: #A78BFA; "
            f"border-radius: 4px; padding: 2px 8px; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;"
        )
        header_layout.addWidget(self.badge_cat)

        self.badge_reason = QLabel(f"RULE: {feedback.reason.upper()}")
        self.badge_reason.setStyleSheet(
            f"background-color: rgba(59, 130, 246, 0.15); color: {ACCENT_PRIMARY}; "
            f"border-radius: 4px; padding: 2px 8px; font-family: {FONT_MONO}; font-size: 10px; font-weight: 600;"
        )
        header_layout.addWidget(self.badge_reason)
        header_layout.addStretch()

        if timestamp_str:
            time_lbl = QLabel(timestamp_str)
            time_lbl.setObjectName("MutedText")
            time_lbl.setStyleSheet(f"font-size: 11px; font-family: {FONT_MONO};")
            header_layout.addWidget(time_lbl)

        # Quick copy button
        self.copy_btn = QPushButton()
        self.copy_btn.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.8))
        self.copy_btn.setToolTip("Copy recommended correction to clipboard")
        self.copy_btn.setStyleSheet("border: none; background: transparent; padding: 2px;")
        self.copy_btn.clicked.connect(lambda: QApplication.clipboard().setText(feedback.corrected))
        header_layout.addWidget(self.copy_btn)

        layout.addLayout(header_layout)

        # ── Row 1: Original (Red indicator on error_span) ──
        self.orig_box = QFrame()
        self.orig_box.setObjectName("CoachDrawer")
        orig_layout = QVBoxLayout(self.orig_box)
        orig_layout.setContentsMargins(10, 8, 10, 8)
        orig_layout.setSpacing(4)

        self.orig_lbl_title = QLabel("ORIGINAL")
        self.orig_val = QLabel()
        self.orig_val.setWordWrap(True)
        orig_layout.addWidget(self.orig_lbl_title)
        orig_layout.addWidget(self.orig_val)
        layout.addWidget(self.orig_box)

        # ── Row 2: Grammatical Correction (Emerald indicator) ──
        self.corr_box = QFrame()
        self.corr_box.setObjectName("CoachDrawer")
        corr_layout = QVBoxLayout(self.corr_box)
        corr_layout.setContentsMargins(10, 8, 10, 8)
        corr_layout.setSpacing(4)

        self.corr_lbl_title = QLabel("RECOMMENDED")
        self.corr_val = QLabel()
        self.corr_val.setWordWrap(True)
        corr_layout.addWidget(self.corr_lbl_title)
        corr_layout.addWidget(self.corr_val)
        layout.addWidget(self.corr_box)

        # ── Row 3: Native Phrasing Alternative (Cobalt indicator) ──
        self.native_box: QFrame | None = None
        self.native_lbl_title: QLabel | None = None
        self.native_val: QLabel | None = None
        if feedback.better_native_alternative and feedback.better_native_alternative != feedback.corrected:
            self.native_box = QFrame()
            self.native_box.setObjectName("CoachDrawer")
            native_layout = QVBoxLayout(self.native_box)
            native_layout.setContentsMargins(10, 8, 10, 8)
            native_layout.setSpacing(4)

            self.native_lbl_title = QLabel("NATIVE PHRASING UPGRADE")
            self.native_val = QLabel(feedback.better_native_alternative)
            self.native_val.setWordWrap(True)
            native_layout.addWidget(self.native_lbl_title)
            native_layout.addWidget(self.native_val)
            layout.addWidget(self.native_box)

        self.refresh_theme()

    def refresh_theme(self) -> None:
        """Update diff highlights and indicators according to active theme palette."""
        pal = theme_manager.get_palette()
        status_err = pal.get("STATUS_ERROR", "#EF4444")
        status_act = pal.get("STATUS_ACTIVE", "#10B981")
        accent = pal.get("ACCENT_PRIMARY", "#4F46E5")
        del_bg = pal.get("DIFF_DEL_BG", "#3F1D24")
        del_text = pal.get("DIFF_DEL_TEXT", "#F87171")
        ins_bg = pal.get("DIFF_INS_BG", "#133829")
        ins_text = pal.get("DIFF_INS_TEXT", "#34D399")
        text_mut = pal.get("TEXT_MUTED", "#64748B")

        self.orig_box.setStyleSheet(f"border-left: 3px solid {status_err};")
        self.orig_lbl_title.setStyleSheet(f"color: {status_err}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;")

        if self.feedback.error_span and self.feedback.error_span in self.feedback.original:
            span_html = (
                f'<span style="background-color: {del_bg}; color: {del_text}; '
                f'text-decoration: line-through; padding: 1px 4px; border-radius: 3px;">'
                f'{self.feedback.error_span}</span>'
            )
            self.orig_val.setTextFormat(Qt.TextFormat.RichText)
            self.orig_val.setText(self.feedback.original.replace(self.feedback.error_span, span_html, 1))
        else:
            self.orig_val.setText(self.feedback.original)

        self.corr_box.setStyleSheet(f"border-left: 3px solid {status_act};")
        self.corr_lbl_title.setStyleSheet(f"color: {status_act}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;")

        if self.feedback.corrected_span and self.feedback.corrected_span in self.feedback.corrected:
            span_html = (
                f'<span style="background-color: {ins_bg}; color: {ins_text}; '
                f'font-weight: 700; padding: 1px 4px; border-radius: 3px;">'
                f'{self.feedback.corrected_span}</span>'
            )
            self.corr_val.setTextFormat(Qt.TextFormat.RichText)
            self.corr_val.setText(self.feedback.corrected.replace(self.feedback.corrected_span, span_html, 1))
        else:
            self.corr_val.setText(self.feedback.corrected)

        if self.native_box and self.native_lbl_title:
            self.native_box.setStyleSheet(f"border-left: 3px solid {accent};")
            self.native_lbl_title.setStyleSheet(f"color: {accent}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;")

        self.copy_btn.setIcon(get_icon("fa5s.copy", color=text_mut, scale_factor=0.8))
