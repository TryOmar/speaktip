"""
Correction Card Widget
======================
High-contrast diff-style card presenting coach evaluations.
Three structured rows: Original, Grammatical Correction, and Native Upgrade.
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
    QVBoxLayout,
)

from src.contracts import CoachFeedback
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_ERROR,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
)


class CorrectionCard(QFrame):
    """Structured visual card displaying one coaching tip."""

    def __init__(self, feedback: CoachFeedback, timestamp_str: str = "", parent: QFrame | None = None) -> None:
        super().__init__(parent)
        self.setStyleSheet(
            f"""
            QFrame {{
                background-color: {BG_SURFACE};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 8px;
                padding: 10px;
            }}
            """
        )

        layout = QVBoxLayout(self)
        layout.setContentsMargins(10, 8, 10, 8)
        layout.setSpacing(8)

        # Header bar: Category badge + Rule reason badge + optional timestamp
        header_layout = QHBoxLayout()
        header_layout.setContentsMargins(0, 0, 0, 0)
        header_layout.setSpacing(8)

        category_text = getattr(feedback, "category", "Grammar").upper()
        self.badge_cat = QLabel(f"[{category_text}]")
        self.badge_cat.setStyleSheet(
            "background-color: rgba(139, 92, 246, 0.2); color: #A78BFA; "
            "border-radius: 4px; padding: 2px 8px; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;"
        )
        header_layout.addWidget(self.badge_cat)

        badge_reason = QLabel(f"RULE: {feedback.reason.upper()}")
        badge_reason.setStyleSheet(
            f"background-color: rgba(59, 130, 246, 0.15); color: {ACCENT_PRIMARY}; "
            f"border-radius: 4px; padding: 2px 8px; font-size: 11px; font-weight: 600;"
        )
        header_layout.addWidget(badge_reason)
        header_layout.addStretch()

        if timestamp_str:
            time_lbl = QLabel(timestamp_str)
            time_lbl.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px;")
            header_layout.addWidget(time_lbl)

        layout.addLayout(header_layout)

        # Row 1: Original (Crimson border + Red highlight on error_span)
        orig_box = QFrame()
        orig_box.setStyleSheet(
            f"border-left: 3px solid {STATUS_ERROR}; background: #1F2937; border-radius: 4px; padding: 6px 10px;"
        )
        orig_layout = QVBoxLayout(orig_box)
        orig_layout.setContentsMargins(4, 2, 4, 2)
        orig_lbl_title = QLabel("ORIGINAL")
        orig_lbl_title.setStyleSheet(f"color: {STATUS_ERROR}; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;")

        orig_val = QLabel()
        orig_val.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 13px;")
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

        # Row 2: Grammatical Correction (Emerald border + Green highlight on corrected_span)
        corr_box = QFrame()
        corr_box.setStyleSheet(
            f"border-left: 3px solid {STATUS_ACTIVE}; background: #1F2937; border-radius: 4px; padding: 6px 10px;"
        )
        corr_layout = QHBoxLayout(corr_box)
        corr_layout.setContentsMargins(4, 2, 4, 2)

        corr_inner = QVBoxLayout()
        corr_inner.setContentsMargins(0, 0, 0, 0)
        corr_lbl_title = QLabel("RECOMMENDED")
        corr_lbl_title.setStyleSheet(f"color: {STATUS_ACTIVE}; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;")

        corr_val = QLabel()
        corr_val.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 13px; font-weight: 600;")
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
        corr_inner.addWidget(corr_lbl_title)
        corr_inner.addWidget(corr_val)
        corr_layout.addLayout(corr_inner)

        # Quick copy button
        copy_btn = QPushButton()
        copy_btn.setIcon(get_icon("fa5s.copy", color=TEXT_SECONDARY))
        copy_btn.setToolTip("Copy recommended correction to clipboard")
        copy_btn.setStyleSheet("border: none; background: transparent; padding: 4px;")
        copy_btn.clicked.connect(lambda: QApplication.clipboard().setText(feedback.corrected))
        corr_layout.addWidget(copy_btn)

        layout.addWidget(corr_box)

        # Row 3: Native Phrasing Alternative (Cobalt border)
        self.native_val: QLabel | None = None
        if feedback.better_native_alternative and feedback.better_native_alternative != feedback.corrected:
            native_box = QFrame()
            native_box.setStyleSheet(
                f"border-left: 3px solid {ACCENT_PRIMARY}; background: #1F2937; border-radius: 4px; padding: 6px 10px;"
            )
            native_layout = QVBoxLayout(native_box)
            native_layout.setContentsMargins(4, 2, 4, 2)
            native_lbl_title = QLabel("NATIVE PHRASING UPGRADE")
            native_lbl_title.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;")
            native_val = QLabel(feedback.better_native_alternative)
            native_val.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 13px;")
            native_val.setWordWrap(True)
            self.native_val = native_val
            native_layout.addWidget(native_lbl_title)
            native_layout.addWidget(native_val)
            layout.addWidget(native_box)
