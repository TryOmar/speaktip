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
)


class CorrectionCard(QFrame):
    """Structured visual card displaying one coaching tip."""

    def __init__(self, feedback: CoachFeedback, timestamp_str: str = "", parent: QFrame | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("CorrectionCard")
        self.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Minimum)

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

        badge_reason = QLabel(f"RULE: {feedback.reason.upper()}")
        badge_reason.setStyleSheet(
            f"background-color: rgba(59, 130, 246, 0.15); color: {ACCENT_PRIMARY}; "
            f"border-radius: 4px; padding: 2px 8px; font-family: {FONT_MONO}; font-size: 10px; font-weight: 600;"
        )
        header_layout.addWidget(badge_reason)
        header_layout.addStretch()

        if timestamp_str:
            time_lbl = QLabel(timestamp_str)
            time_lbl.setObjectName("MutedText")
            time_lbl.setStyleSheet(f"font-size: 11px; font-family: {FONT_MONO};")
            header_layout.addWidget(time_lbl)

        # Quick copy button
        copy_btn = QPushButton()
        copy_btn.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.8))
        copy_btn.setToolTip("Copy recommended correction to clipboard")
        copy_btn.setStyleSheet("border: none; background: transparent; padding: 2px;")
        copy_btn.clicked.connect(lambda: QApplication.clipboard().setText(feedback.corrected))
        header_layout.addWidget(copy_btn)

        layout.addLayout(header_layout)

        # ── Row 1: Original (Red indicator on error_span) ──
        orig_box = QFrame()
        orig_box.setObjectName("CoachDrawer")
        orig_box.setStyleSheet("border-left: 3px solid #EF4444;")
        orig_layout = QVBoxLayout(orig_box)
        orig_layout.setContentsMargins(10, 8, 10, 8)
        orig_layout.setSpacing(4)

        orig_lbl_title = QLabel("ORIGINAL")
        orig_lbl_title.setStyleSheet(f"color: {STATUS_ERROR}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;")

        orig_val = QLabel()
        orig_val.setWordWrap(True)
        if feedback.error_span and feedback.error_span in feedback.original:
            span_html = (
                f'<span style="background-color: #3F1D24; color: #F87171; '
                f'text-decoration: line-through; padding: 1px 4px; border-radius: 3px;">'
                f'{feedback.error_span}</span>'
            )
            orig_val.setTextFormat(Qt.TextFormat.RichText)
            orig_val.setText(feedback.original.replace(feedback.error_span, span_html, 1))
        else:
            orig_val.setText(feedback.original)

        self.orig_val = orig_val
        orig_layout.addWidget(orig_lbl_title)
        orig_layout.addWidget(orig_val)
        layout.addWidget(orig_box)

        # ── Row 2: Grammatical Correction (Emerald indicator) ──
        corr_box = QFrame()
        corr_box.setObjectName("CoachDrawer")
        corr_box.setStyleSheet("border-left: 3px solid #10B981;")
        corr_layout = QVBoxLayout(corr_box)
        corr_layout.setContentsMargins(10, 8, 10, 8)
        corr_layout.setSpacing(4)

        corr_lbl_title = QLabel("RECOMMENDED")
        corr_lbl_title.setStyleSheet(f"color: {STATUS_ACTIVE}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;")

        corr_val = QLabel()
        corr_val.setWordWrap(True)
        if feedback.corrected_span and feedback.corrected_span in feedback.corrected:
            span_html = (
                f'<span style="background-color: #133829; color: #34D399; '
                f'font-weight: 700; padding: 1px 4px; border-radius: 3px;">'
                f'{feedback.corrected_span}</span>'
            )
            corr_val.setTextFormat(Qt.TextFormat.RichText)
            corr_val.setText(feedback.corrected.replace(feedback.corrected_span, span_html, 1))
        else:
            corr_val.setText(feedback.corrected)

        self.corr_val = corr_val
        corr_layout.addWidget(corr_lbl_title)
        corr_layout.addWidget(corr_val)
        layout.addWidget(corr_box)

        # ── Row 3: Native Phrasing Alternative (Cobalt indicator) ──
        self.native_val: QLabel | None = None
        if feedback.better_native_alternative and feedback.better_native_alternative != feedback.corrected:
            native_box = QFrame()
            native_box.setObjectName("CoachDrawer")
            native_box.setStyleSheet("border-left: 3px solid #4F46E5;")
            native_layout = QVBoxLayout(native_box)
            native_layout.setContentsMargins(10, 8, 10, 8)
            native_layout.setSpacing(4)

            native_lbl_title = QLabel("NATIVE PHRASING UPGRADE")
            native_lbl_title.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;")
            native_val = QLabel(feedback.better_native_alternative)
            native_val.setWordWrap(True)
            self.native_val = native_val
            native_layout.addWidget(native_lbl_title)
            native_layout.addWidget(native_val)
            layout.addWidget(native_box)
