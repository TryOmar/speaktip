"""
Journal View — Daily Learning & Correction History
===================================================
Visual log explorer that parses daily markdown files from logs/,
providing searchable tables for coaching corrections and raw transcripts,
My Weak Spots & Insights analysis, interactive Practice Past Mistakes drills,
and real-time Starred Bookmarks synchronization.
Strictly zero emojis.
"""

from __future__ import annotations

from collections import Counter
import csv
from datetime import date, datetime
import json
from pathlib import Path
import re
from typing import Any, Dict, List, Optional, Tuple

from PySide6.QtCore import QSize, Qt, QTimer
from PySide6.QtGui import (
    QAbstractTextDocumentLayout,
    QColor,
    QFont,
    QPainter,
    QTextDocument,
)
from PySide6.QtWidgets import (
    QApplication,
    QComboBox,
    QDialog,
    QFileDialog,
    QFrame,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
    QMenu,
    QProgressBar,
    QPushButton,
    QScrollArea,
    QSizePolicy,
    QStyle,
    QStyledItemDelegate,
    QStyleOptionViewItem,
    QTabWidget,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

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

# Canonical Grammar Mistake Categories
MISTAKE_CATEGORIES: Tuple[str, ...] = (
    "Verb Tense",
    "Prepositions",
    "Articles & Determiners",
    "Word Choice / Vocabulary",
    "Sentence Structure / Syntax",
    "Fluency / Filler Words",
)

# Category Styling Map for visually differentiated category tags & progress bars
CATEGORY_BADGE_STYLES: Dict[str, Dict[str, str]] = {
    "Verb Tense": {
        "bg": "rgba(139, 92, 246, 0.15)",
        "fg": "#A78BFA",
        "border": "rgba(139, 92, 246, 0.35)",
        "bar": "#8B5CF6",
    },
    "Prepositions": {
        "bg": "rgba(245, 158, 11, 0.15)",
        "fg": "#FBBF24",
        "border": "rgba(245, 158, 11, 0.35)",
        "bar": "#F59E0B",
    },
    "Articles & Determiners": {
        "bg": "rgba(244, 63, 94, 0.15)",
        "fg": "#FB7185",
        "border": "rgba(244, 63, 94, 0.35)",
        "bar": "#F43F5E",
    },
    "Word Choice / Vocabulary": {
        "bg": "rgba(14, 165, 233, 0.15)",
        "fg": "#38BDF8",
        "border": "rgba(14, 165, 233, 0.35)",
        "bar": "#0EA5E9",
    },
    "Sentence Structure / Syntax": {
        "bg": "rgba(16, 185, 129, 0.15)",
        "fg": "#34D399",
        "border": "rgba(16, 185, 129, 0.35)",
        "bar": "#10B981",
    },
    "Fluency / Filler Words": {
        "bg": "rgba(148, 163, 184, 0.15)",
        "fg": "#94A3B8",
        "border": "rgba(148, 163, 184, 0.35)",
        "bar": "#64748B",
    },
}


def classify_mistake_category(
    original: str,
    corrected: str,
    reason: str,
    given_category: str = "",
) -> str:
    """Classify a grammar mistake into one of the 6 canonical categories."""
    if given_category:
        norm = given_category.strip().title()
        for cat in MISTAKE_CATEGORIES:
            if cat.lower() in norm.lower() or norm.lower() in cat.lower():
                return cat

    r = reason.lower()
    # 1. First check explicit hints in rule/reason
    if re.search(r"\b(tense|past|present|future|participle|auxiliary|verb|irregular verb)\b", r):
        return "Verb Tense"
    if re.search(r"\b(preposition|phrasal verb)\b", r):
        return "Prepositions"
    if re.search(r"\b(article|determiner|countable|uncountable)\b", r):
        return "Articles & Determiners"
    if re.search(r"\b(syntax|word order|sentence structure|clause|run-on|comma splice|subject-verb)\b", r):
        return "Sentence Structure / Syntax"
    if re.search(r"\b(filler|fluency|hesitation|pause|repetition)\b", r):
        return "Fluency / Filler Words"
    if re.search(r"\b(word choice|vocabulary|phrasing|collocation|idiom|meaning|false friend)\b", r):
        return "Word Choice / Vocabulary"

    # 2. Check phrase patterns across original + corrected
    combined = f"{original} {corrected}".lower()
    if re.search(r"\b(discuss(?:ed)? about|married with|arrive[ds]? to|listen(?:ed|ing)? at|depend(?:ed|s|ing)? of|interested for)\b", combined) or re.search(r"(?:preposition|takes '(?:at|in|on|to|for|with)'|omit '(?:about|to|for)')", r):
        return "Prepositions"
    if re.search(r"\b(an advice|a bread|an information|a luggage|an evidence)\b", combined):
        return "Articles & Determiners"
    if re.search(r"\b(yesterday|last (?:week|month|year|night)|ago)\b", combined) and re.search(r"\b(have|has)\b", original.lower()):
        return "Verb Tense"
    if re.search(r"\b(um|uh|like like|you know)\b", combined):
        return "Fluency / Filler Words"

    return "Word Choice / Vocabulary"


class ModernTableDelegate(QStyledItemDelegate):
    """Clean SaaS Item Delegate that renders rich wrapped text without truncation."""

    def paint(self, painter: QPainter, option: QStyleOptionViewItem, index) -> None:
        painter.save()

        pal = theme_manager.get_palette()
        # Row selection & alternating backgrounds
        if option.state & QStyle.StateFlag.State_Selected:
            bg_color = QColor(pal.get("BG_CARD_HOVER", "#182238"))
            painter.fillRect(option.rect, bg_color)
        elif index.row() % 2 == 1:
            bg_color = QColor(pal.get("BG_DIFF_BOX", "#0E1525"))
            painter.fillRect(option.rect, bg_color)
        else:
            bg_color = QColor(pal.get("BG_CARD", "#131B2E"))
            painter.fillRect(option.rect, bg_color)

        # Subtle bottom row separator
        sep_color = QColor(pal.get("BORDER_SUBTLE", "#1E293B"))
        painter.setPen(sep_color)
        painter.drawLine(option.rect.bottomLeft(), option.rect.bottomRight())

        # Render content via QTextDocument
        raw_text = index.data(Qt.ItemDataRole.DisplayRole) or ""
        html = index.data(Qt.ItemDataRole.UserRole)
        if not html:
            text_color = pal.get("TEXT_PRIMARY", "#F8FAFC")
            html = f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif; font-size: 13px; line-height: 1.5; color: {text_color};">{raw_text}</div>'

        doc = QTextDocument()
        font = QFont("Segoe UI Variable Text", 10)
        doc.setDefaultFont(font)
        doc.setHtml(html)

        padding_h = 14
        padding_v = 10
        inner_width = max(10, option.rect.width() - (padding_h * 2))
        doc.setTextWidth(inner_width)

        painter.translate(option.rect.left() + padding_h, option.rect.top() + padding_v)
        clip = option.rect.translated(-option.rect.left() - padding_h, -option.rect.top() - padding_v)
        painter.setClipRect(clip)
        ctx = QAbstractTextDocumentLayout.PaintContext()
        doc.documentLayout().draw(painter, ctx)
        painter.restore()

    def sizeHint(self, option: QStyleOptionViewItem, index) -> QSize:
        raw_text = index.data(Qt.ItemDataRole.DisplayRole) or ""
        html = index.data(Qt.ItemDataRole.UserRole)
        if not html:
            html = f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif; font-size: 13px; line-height: 1.5; color: #F8FAFC;">{raw_text}</div>'

        doc = QTextDocument()
        font = QFont("Segoe UI Variable Text", 10)
        doc.setDefaultFont(font)
        doc.setHtml(html)

        padding_h = 14
        padding_v = 10
        col_width = option.widget.columnWidth(index.column()) if option.widget else option.rect.width()
        inner_width = max(10, col_width - (padding_h * 2)) if col_width > 0 else 220
        doc.setTextWidth(inner_width)

        min_height = 42
        calc_height = int(doc.size().height() + 2) + (padding_v * 2)
        return QSize(int(doc.idealWidth()) + (padding_h * 2), max(min_height, calc_height))


class StatCard(QFrame):
    """Compact Modern SaaS KPI Metric Card with icon badge and micro visual indicator."""

    def __init__(
        self,
        title: str,
        icon_name: str,
        icon_color: str,
        badge_bg: str,
        is_accuracy: bool = False,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.setObjectName("JournalStatCard")
        self._raw_text: str = ""
        self.title = title
        self.icon_name = icon_name
        self.icon_color = icon_color
        self.badge_bg = badge_bg
        self.is_accuracy = is_accuracy

        layout = QHBoxLayout(self)
        layout.setContentsMargins(14, 10, 14, 10)
        layout.setSpacing(12)

        # Icon Container
        self.icon_box = QLabel()
        self.icon_box.setFixedSize(38, 38)
        self.icon_box.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.icon_box.setPixmap(get_icon(icon_name, color=icon_color, scale_factor=0.9).pixmap(18, 18))
        self.icon_box.setStyleSheet(f"""
            QLabel {{
                background-color: {badge_bg};
                border: 1px solid rgba(255, 255, 255, 0.05);
                border-radius: 8px;
            }}
        """)
        layout.addWidget(self.icon_box)

        # Text Column
        v_layout = QVBoxLayout()
        v_layout.setContentsMargins(0, 0, 0, 0)
        v_layout.setSpacing(3)

        self.lbl_title = QLabel(title.upper())
        self.lbl_title.setObjectName("CardTitle")
        self.lbl_title.setStyleSheet("font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        v_layout.addWidget(self.lbl_title)

        val_row = QHBoxLayout()
        val_row.setContentsMargins(0, 0, 0, 0)
        val_row.setSpacing(10)

        self.lbl_val = QLabel("0")
        self.lbl_val.setStyleSheet(f"font-size: 22px; font-weight: 700; color: {icon_color};")
        val_row.addWidget(self.lbl_val)

        if is_accuracy:
            self.mini_bar = QProgressBar()
            self.mini_bar.setFixedHeight(6)
            self.mini_bar.setFixedWidth(72)
            self.mini_bar.setTextVisible(False)
            self.mini_bar.setValue(100)
            self.mini_bar.setStyleSheet("""
                QProgressBar {
                    background-color: #1E293B;
                    border: none;
                    border-radius: 3px;
                }
                QProgressBar::chunk {
                    background-color: #10B981;
                    border-radius: 3px;
                }
            """)
            val_row.addWidget(self.mini_bar)

        val_row.addStretch()
        v_layout.addLayout(val_row)
        layout.addLayout(v_layout)

    def setText(self, text: str) -> None:
        self._raw_text = text
        if ":" in text:
            val_str = text.split(":", 1)[1].strip()
            # Format raw integers with standard thousands commas (e.g. 1463 -> 1,463)
            try:
                if "%" not in val_str:
                    num_val = int(val_str)
                    display_str = f"{num_val:,}"
                else:
                    display_str = val_str
            except ValueError:
                display_str = val_str
            self.lbl_val.setText(display_str)
            if self.is_accuracy:
                try:
                    num = float(val_str.replace("%", "").strip())
                    self.mini_bar.setValue(int(num))
                except ValueError:
                    pass
        else:
            self.lbl_val.setText(text)

    def text(self) -> str:
        return self._raw_text

    def refresh_theme(self, pal: Dict[str, str]) -> None:
        self.icon_box.setPixmap(get_icon(self.icon_name, color=self.icon_color, scale_factor=0.9).pixmap(18, 18))


class ActionCellWidget(QWidget):
    """Action cell with interactive Star toggle and Copy-to-clipboard button."""

    def __init__(
        self,
        is_starred: bool,
        on_star_clicked: Any,
        on_copy_clicked: Any,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)
        layout.setSpacing(4)
        layout.setAlignment(Qt.AlignmentFlag.AlignCenter)

        # Star Button
        self.star_btn = QPushButton()
        self.star_btn.setFixedSize(28, 28)
        self.star_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.set_starred(is_starred)
        self.star_btn.clicked.connect(on_star_clicked)
        layout.addWidget(self.star_btn)

        # Copy Button
        self.copy_btn = QPushButton()
        self.copy_btn.setFixedSize(28, 28)
        self.copy_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.copy_btn.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.85))
        self.copy_btn.setToolTip("Copy to clipboard")
        self.copy_btn.setStyleSheet("""
            QPushButton {
                background: transparent;
                border: 1px solid transparent;
                border-radius: 6px;
            }
            QPushButton:hover {
                background-color: rgba(255, 255, 255, 0.08);
                border: 1px solid rgba(255, 255, 255, 0.12);
            }
        """)

        def _handle_copy():
            try:
                on_copy_clicked()
            except Exception:
                pass
            self.copy_btn.setIcon(get_icon("fa5s.check", "#10B981", scale_factor=0.85))
            QTimer.singleShot(1200, lambda: self.copy_btn.setIcon(get_icon("fa5s.copy", TEXT_MUTED, scale_factor=0.85)))

        self.copy_btn.clicked.connect(_handle_copy)
        layout.addWidget(self.copy_btn)

    def set_starred(self, is_starred: bool) -> None:
        if is_starred:
            self.star_btn.setIcon(get_icon("fa5s.star", "#F59E0B", scale_factor=0.9))
            self.star_btn.setToolTip("Starred (Click to remove)")
            self.star_btn.setStyleSheet("""
                QPushButton {
                    background: rgba(245, 158, 11, 0.15);
                    border: 1px solid rgba(245, 158, 11, 0.35);
                    border-radius: 6px;
                }
                QPushButton:hover {
                    background-color: rgba(245, 158, 11, 0.25);
                }
            """)
        else:
            self.star_btn.setIcon(get_icon("fa5.star", "#64748B", scale_factor=0.85))
            self.star_btn.setToolTip("Bookmark to Starred")
            self.star_btn.setStyleSheet("""
                QPushButton {
                    background: transparent;
                    border: 1px solid transparent;
                    border-radius: 6px;
                }
                QPushButton:hover {
                    background-color: rgba(255, 255, 255, 0.08);
                    border: 1px solid rgba(255, 255, 255, 0.12);
                }
            """)

    def click(self) -> None:
        """Forward click to star button for test compatibility."""
        self.star_btn.click()


class StarredActionCellWidget(QWidget):
    """Action cell for Starred Bookmarks table with interactive Unstar button."""

    def __init__(
        self,
        on_unstar_clicked: Any,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(6, 4, 6, 4)
        layout.setSpacing(0)
        layout.setAlignment(Qt.AlignmentFlag.AlignCenter)

        self.unstar_btn = QPushButton("Unstar")
        self.unstar_btn.setObjectName("SecondaryButton")
        self.unstar_btn.setFixedHeight(26)
        self.unstar_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.unstar_btn.setIcon(get_icon("fa5s.trash-alt", STATUS_ERROR, scale_factor=0.8))
        self.unstar_btn.setStyleSheet("""
            QPushButton {
                background-color: #131B2E;
                color: #94A3B8;
                border: 1px solid #1E293B;
                border-radius: 6px;
                padding: 2px 10px;
                font-size: 11px;
                font-weight: 600;
            }
            QPushButton:hover {
                background-color: #182238;
                color: #EF4444;
                border-color: rgba(239, 68, 68, 0.4);
            }
        """)
        self.unstar_btn.clicked.connect(on_unstar_clicked)
        layout.addWidget(self.unstar_btn)

    def click(self) -> None:
        """Forward click to unstar button for test compatibility."""
        self.unstar_btn.click()


class PracticeMistakesDialog(QDialog):
    """Interactive Flashcard & Quick Drill mode for mastering past mistakes."""

    def __init__(
        self,
        mistakes: List[Dict[str, Any]],
        logs_dir: Path,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.setObjectName("PracticeMistakesDialog")
        self.setWindowTitle("Practice Past Mistakes — Flashcard Quick Drill")
        self.setMinimumSize(600, 440)
        self.resize(700, 520)
        self.setModal(True)

        self.logs_dir = logs_dir
        self.writer = JournalWriter(logs_dir=self.logs_dir)
        # Personal mastery integrity: Exclude any remote Discord mistakes from user's flashcards
        self._all_mistakes = [
            m for m in (mistakes or [])
            if not str(m.get("original", "")).strip().startswith("[DISCORD]")
        ]
        self._filter_unmastered: bool = False
        self._active_mistakes: List[Dict[str, Any]] = []
        self._current_index: int = 0
        self._is_revealed: bool = False

        self._init_ui()
        self._refresh_active_list()

    def _update_category_style(self, cat: str) -> None:
        """Update category pill colors and badge design according to canonical category."""
        style_info = CATEGORY_BADGE_STYLES.get(cat)
        if not style_info:
            for k, v in CATEGORY_BADGE_STYLES.items():
                if k.lower() in cat.lower() or cat.lower() in k.lower():
                    style_info = v
                    break
        if not style_info:
            style_info = {
                "bg": "rgba(245, 158, 11, 0.15)",
                "fg": "#FBBF24",
                "border": "rgba(245, 158, 11, 0.35)",
            }
        self.pill_category.setStyleSheet(
            f"background-color: {style_info['bg']}; color: {style_info['fg']}; "
            f"border: 1px solid {style_info['border']}; border-radius: 12px; "
            f"padding: 0 10px; font-family: {FONT_UI}; font-size: 11px; font-weight: 700; "
            f"letter-spacing: 0.5px;"
        )

    def _init_ui(self) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(14)

        # ── 1. Top Header Row ──
        top_bar = QFrame()
        top_bar.setObjectName("TimelineRowCard")
        t_layout = QHBoxLayout(top_bar)
        t_layout.setContentsMargins(14, 10, 14, 10)
        t_layout.setSpacing(12)

        hdr_icon = QLabel()
        hdr_icon.setPixmap(get_icon("fa5s.dumbbell", ACCENT_PRIMARY, scale_factor=0.9).pixmap(20, 20))
        t_layout.addWidget(hdr_icon)

        title_lbl = QLabel("PRACTICE PAST MISTAKES")
        title_lbl.setObjectName("SectionHeader")
        title_lbl.setStyleSheet(f"font-family: {FONT_UI}; font-weight: 700; font-size: 13px;")
        t_layout.addWidget(title_lbl)

        t_layout.addStretch()

        self.btn_filter_mode = QPushButton("FILTER: ALL CARDS")
        self.btn_filter_mode.setObjectName("SecondaryButton")
        self.btn_filter_mode.setFixedHeight(28)
        self.btn_filter_mode.clicked.connect(self._toggle_filter_mode)
        t_layout.addWidget(self.btn_filter_mode)

        self.btn_close = QPushButton("CLOSE")
        self.btn_close.setObjectName("SecondaryButton")
        self.btn_close.setFixedHeight(28)
        self.btn_close.clicked.connect(self.accept)
        t_layout.addWidget(self.btn_close)

        layout.addWidget(top_bar)

        # ── 2. Flashcard Surface Frame ──
        self.card_frame = QFrame()
        self.card_frame.setObjectName("TimelineRowCard")
        card_layout = QVBoxLayout(self.card_frame)
        card_layout.setContentsMargins(20, 18, 20, 18)
        card_layout.setSpacing(14)

        # Status & Category Meta Bar (Pinned height & centered alignment so it never stretches)
        meta_bar = QWidget()
        meta_bar.setFixedHeight(30)
        meta_row = QHBoxLayout(meta_bar)
        meta_row.setContentsMargins(0, 0, 0, 0)
        meta_row.setSpacing(10)

        self.lbl_card_counter = QLabel("CARD 0 OF 0")
        self.lbl_card_counter.setObjectName("MutedText")
        self.lbl_card_counter.setFixedHeight(24)
        self.lbl_card_counter.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.lbl_card_counter.setStyleSheet(
            f"background-color: rgba(255, 255, 255, 0.05); color: #94A3B8; "
            f"border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 6px; "
            f"padding: 0 10px; font-family: {FONT_UI}; font-size: 11px; font-weight: 700;"
        )
        meta_row.addWidget(self.lbl_card_counter, alignment=Qt.AlignmentFlag.AlignVCenter)

        self.pill_category = QLabel("[CATEGORY]")
        self.pill_category.setFixedHeight(24)
        self.pill_category.setSizePolicy(QSizePolicy.Policy.Maximum, QSizePolicy.Policy.Fixed)
        self.pill_category.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self._update_category_style("Word Choice / Vocabulary")
        meta_row.addWidget(self.pill_category, alignment=Qt.AlignmentFlag.AlignVCenter)

        self.lbl_mastered_status = QLabel("[TO PRACTICE]")
        self.lbl_mastered_status.setFixedHeight(24)
        self.lbl_mastered_status.setSizePolicy(QSizePolicy.Policy.Maximum, QSizePolicy.Policy.Fixed)
        self.lbl_mastered_status.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.lbl_mastered_status.setStyleSheet(
            f"background-color: rgba(148, 163, 184, 0.12); color: #94A3B8; "
            f"border: 1px solid rgba(148, 163, 184, 0.25); border-radius: 12px; "
            f"padding: 0 10px; font-family: {FONT_UI}; font-size: 10px; font-weight: 700;"
        )
        meta_row.addWidget(self.lbl_mastered_status, alignment=Qt.AlignmentFlag.AlignVCenter)

        meta_row.addStretch()
        card_layout.addWidget(meta_bar)

        # Prompt Box (Original Utterance — Spot The Mistake Card)
        prompt_card = QFrame()
        prompt_card.setObjectName("FlashcardPromptBox")
        prompt_card.setStyleSheet(f"""
            QFrame#FlashcardPromptBox {{
                background-color: rgba(239, 68, 68, 0.06);
                border: 1px solid rgba(239, 68, 68, 0.22);
                border-left: 3px solid {STATUS_ERROR};
                border-radius: 8px;
            }}
        """)
        prompt_layout = QVBoxLayout(prompt_card)
        prompt_layout.setContentsMargins(14, 12, 14, 12)
        prompt_layout.setSpacing(6)

        hdr_row = QHBoxLayout()
        hdr_row.setSpacing(6)
        hdr_icon = QLabel()
        hdr_icon.setPixmap(get_icon("fa5s.exclamation-circle", STATUS_ERROR, scale_factor=0.8).pixmap(14, 14))
        hdr_icon.setFixedHeight(14)
        hdr_row.addWidget(hdr_icon, alignment=Qt.AlignmentFlag.AlignVCenter)

        lbl_prompt_title = QLabel("ORIGINAL UTTERANCE (SPOT THE MISTAKE)")
        lbl_prompt_title.setObjectName("SectionHeader")
        lbl_prompt_title.setStyleSheet(f"font-family: {FONT_UI}; font-size: 10px; font-weight: 700; color: #F87171; letter-spacing: 0.8px;")
        hdr_row.addWidget(lbl_prompt_title, alignment=Qt.AlignmentFlag.AlignVCenter)
        hdr_row.addStretch()
        prompt_layout.addLayout(hdr_row)

        self.lbl_original_sentence = QLabel("")
        self.lbl_original_sentence.setWordWrap(True)
        self.lbl_original_sentence.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self.lbl_original_sentence.setStyleSheet(
            f"font-family: {FONT_UI}; font-size: 15px; font-weight: 600; color: #FCA5A5; line-height: 22px;"
        )
        prompt_layout.addWidget(self.lbl_original_sentence)
        card_layout.addWidget(prompt_card)

        # Action: Reveal Button
        self.btn_reveal = QPushButton("REVEAL RECOMMENDED CORRECTION")
        self.btn_reveal.setObjectName("PrimaryButton")
        self.btn_reveal.setFixedHeight(38)
        self.btn_reveal.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_reveal.setIcon(get_icon("fa5s.eye", "#FFFFFF", scale_factor=0.85))
        self.btn_reveal.setStyleSheet(f"""
            QPushButton#PrimaryButton {{
                background-color: {ACCENT_PRIMARY};
                color: #FFFFFF;
                border: 1px solid rgba(255, 255, 255, 0.12);
                border-radius: 8px;
                font-family: {FONT_UI};
                font-size: 12px;
                font-weight: 700;
                letter-spacing: 0.5px;
            }}
            QPushButton#PrimaryButton:hover {{
                background-color: #4338CA;
            }}
            QPushButton#PrimaryButton:pressed {{
                background-color: #3730A3;
            }}
        """)
        self.btn_reveal.clicked.connect(self._reveal_correction)
        card_layout.addWidget(self.btn_reveal)

        # Solution Drawer Frame
        self.solution_frame = QFrame()
        self.solution_frame.setObjectName("CoachDrawer")
        self.solution_frame.setStyleSheet("""
            QFrame#CoachDrawer {
                background-color: rgba(15, 23, 42, 0.45);
                border: 1px solid rgba(255, 255, 255, 0.08);
                border-radius: 8px;
            }
        """)
        sol_layout = QVBoxLayout(self.solution_frame)
        sol_layout.setContentsMargins(14, 12, 14, 12)
        sol_layout.setSpacing(10)

        # 1. Recommended Correction
        corr_box = QVBoxLayout()
        corr_box.setSpacing(4)
        corr_hdr = QHBoxLayout()
        corr_hdr.setSpacing(6)
        corr_icon = QLabel()
        corr_icon.setPixmap(get_icon("fa5s.check-circle", STATUS_ACTIVE, scale_factor=0.8).pixmap(14, 14))
        corr_icon.setFixedHeight(14)
        corr_hdr.addWidget(corr_icon, alignment=Qt.AlignmentFlag.AlignVCenter)
        lbl_corr_title = QLabel("RECOMMENDED CORRECTION:")
        lbl_corr_title.setObjectName("SectionHeader")
        lbl_corr_title.setStyleSheet(f"font-family: {FONT_UI}; font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        corr_hdr.addWidget(lbl_corr_title, alignment=Qt.AlignmentFlag.AlignVCenter)
        corr_hdr.addStretch()
        corr_box.addLayout(corr_hdr)

        self.lbl_corrected = QLabel("")
        self.lbl_corrected.setWordWrap(True)
        self.lbl_corrected.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self.lbl_corrected.setStyleSheet(
            f"font-family: {FONT_UI}; font-size: 14px; font-weight: 700; color: {STATUS_ACTIVE}; padding-left: 20px;"
        )
        corr_box.addWidget(self.lbl_corrected)
        sol_layout.addLayout(corr_box)

        # 2. Native Alternative
        nat_box = QVBoxLayout()
        nat_box.setSpacing(4)
        nat_hdr = QHBoxLayout()
        nat_hdr.setSpacing(6)
        nat_icon = QLabel()
        nat_icon.setPixmap(get_icon("fa5s.magic", ACCENT_PRIMARY, scale_factor=0.8).pixmap(14, 14))
        nat_icon.setFixedHeight(14)
        nat_hdr.addWidget(nat_icon, alignment=Qt.AlignmentFlag.AlignVCenter)
        lbl_nat_title = QLabel("BETTER NATIVE ALTERNATIVE:")
        lbl_nat_title.setObjectName("SectionHeader")
        lbl_nat_title.setStyleSheet(f"font-family: {FONT_UI}; font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        nat_hdr.addWidget(lbl_nat_title, alignment=Qt.AlignmentFlag.AlignVCenter)
        nat_hdr.addStretch()
        nat_box.addLayout(nat_hdr)

        self.lbl_native = QLabel("")
        self.lbl_native.setWordWrap(True)
        self.lbl_native.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self.lbl_native.setStyleSheet(
            f"font-family: {FONT_UI}; font-size: 13px; font-weight: 600; color: #818CF8; padding-left: 20px;"
        )
        nat_box.addWidget(self.lbl_native)
        sol_layout.addLayout(nat_box)

        # 3. Rule / Reason
        rule_box = QVBoxLayout()
        rule_box.setSpacing(4)
        rule_hdr = QHBoxLayout()
        rule_hdr.setSpacing(6)
        rule_icon = QLabel()
        rule_icon.setPixmap(get_icon("fa5s.lightbulb", STATUS_PAUSED, scale_factor=0.8).pixmap(14, 14))
        rule_icon.setFixedHeight(14)
        rule_hdr.addWidget(rule_icon, alignment=Qt.AlignmentFlag.AlignVCenter)
        lbl_rule_title = QLabel("GRAMMAR RULE / REASON:")
        lbl_rule_title.setObjectName("SectionHeader")
        lbl_rule_title.setStyleSheet(f"font-family: {FONT_UI}; font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        rule_hdr.addWidget(lbl_rule_title, alignment=Qt.AlignmentFlag.AlignVCenter)
        rule_hdr.addStretch()
        rule_box.addLayout(rule_hdr)

        self.lbl_rule = QLabel("")
        self.lbl_rule.setWordWrap(True)
        self.lbl_rule.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self.lbl_rule.setObjectName("SecondaryText")
        self.lbl_rule.setStyleSheet(f"font-family: {FONT_UI}; font-size: 12px; color: {TEXT_SECONDARY}; padding-left: 20px;")
        rule_box.addWidget(self.lbl_rule)
        sol_layout.addLayout(rule_box)

        self.solution_frame.hide()
        card_layout.addWidget(self.solution_frame)

        # Vertical stretch absorbs dialog height when resized or stretched
        card_layout.addStretch(1)

        # Wrap card_frame in a QScrollArea for responsive shrink behavior
        scroll_area = QScrollArea()
        scroll_area.setWidgetResizable(True)
        scroll_area.setFrameShape(QFrame.Shape.NoFrame)
        scroll_area.setStyleSheet("QScrollArea { background: transparent; border: none; }")
        scroll_area.setWidget(self.card_frame)

        layout.addWidget(scroll_area, stretch=1)

        # ── 3. Bottom Card Controls ──
        ctrl_bar = QFrame()
        ctrl_bar.setObjectName("TimelineRowCard")
        c_layout = QHBoxLayout(ctrl_bar)
        c_layout.setContentsMargins(14, 8, 14, 8)
        c_layout.setSpacing(12)

        self.btn_prev = QPushButton("PREVIOUS")
        self.btn_prev.setObjectName("SecondaryButton")
        self.btn_prev.setFixedHeight(32)
        self.btn_prev.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_prev.setIcon(get_icon("fa5s.chevron-left", TEXT_SECONDARY))
        self.btn_prev.clicked.connect(self._prev_card)
        c_layout.addWidget(self.btn_prev)

        c_layout.addStretch()

        self.btn_master = QPushButton("MARK AS MASTERED")
        self.btn_master.setObjectName("SecondaryButton")
        self.btn_master.setFixedHeight(32)
        self.btn_master.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_master.setIcon(get_icon("fa5s.check-circle", STATUS_ACTIVE))
        self.btn_master.clicked.connect(self._toggle_mastered)
        c_layout.addWidget(self.btn_master)

        c_layout.addStretch()

        self.btn_next = QPushButton("NEXT")
        self.btn_next.setObjectName("SecondaryButton")
        self.btn_next.setFixedHeight(32)
        self.btn_next.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_next.setIcon(get_icon("fa5s.chevron-right", TEXT_SECONDARY))
        self.btn_next.clicked.connect(self._next_card)
        c_layout.addWidget(self.btn_next)

        layout.addWidget(ctrl_bar)

    def _refresh_active_list(self) -> None:
        """Filter list of mistakes based on mastery toggle."""
        if self._filter_unmastered:
            self._active_mistakes = [m for m in self._all_mistakes if not m.get("mastered", False)]
        else:
            self._active_mistakes = list(self._all_mistakes)

        self._current_index = 0
        self._render_card()

    def _toggle_filter_mode(self) -> None:
        self._filter_unmastered = not self._filter_unmastered
        if self._filter_unmastered:
            self.btn_filter_mode.setText("FILTER: UNMASTERED ONLY")
        else:
            self.btn_filter_mode.setText("FILTER: ALL CARDS")
        self._refresh_active_list()

    def _render_card(self) -> None:
        """Render the current flashcard index."""
        self._is_revealed = False
        self.solution_frame.hide()
        self.btn_reveal.show()

        total = len(self._active_mistakes)
        if total == 0:
            self.lbl_card_counter.setText("CARD 0 OF 0")
            self.pill_category.setText("[NO CARDS]")
            self._update_category_style("NONE")
            self.lbl_mastered_status.setText("")
            self.lbl_mastered_status.setStyleSheet("background: transparent; border: none;")
            self.lbl_original_sentence.setText(
                "No past mistakes found for this drill. Dictate utterances or bookmark corrections to practice."
            )
            self.btn_reveal.setEnabled(False)
            self.btn_prev.setEnabled(False)
            self.btn_next.setEnabled(False)
            self.btn_master.setEnabled(False)
            return

        self.btn_reveal.setEnabled(True)
        self.btn_prev.setEnabled(self._current_index > 0)
        self.btn_next.setEnabled(self._current_index < total - 1)
        self.btn_master.setEnabled(True)

        card = self._active_mistakes[self._current_index]
        self.lbl_card_counter.setText(f"CARD {self._current_index + 1} OF {total}")

        orig = card.get("original") or card.get("text", "")
        corr = card.get("corrected", "")
        native = card.get("native") or card.get("better_native_alternative", "")
        reason = card.get("reason", "")
        cat = card.get("category") or classify_mistake_category(orig, corr, reason)
        mastered = card.get("mastered", False)

        self.pill_category.setText(f"[{cat.upper()}]")
        self._update_category_style(cat)

        if mastered:
            self.lbl_mastered_status.setText("[MASTERED]")
            self.lbl_mastered_status.setStyleSheet(
                f"background-color: rgba(16, 185, 129, 0.15); color: {STATUS_ACTIVE}; "
                f"border: 1px solid rgba(16, 185, 129, 0.35); border-radius: 12px; "
                f"padding: 0 10px; font-family: {FONT_UI}; font-size: 10px; font-weight: 700;"
            )
            self.btn_master.setText("UNMARK MASTERED")
            self.btn_master.setIcon(get_icon("fa5s.undo", TEXT_MUTED))
            self.btn_master.setStyleSheet(f"""
                QPushButton#SecondaryButton {{
                    background-color: rgba(255, 255, 255, 0.05);
                    border: 1px solid rgba(255, 255, 255, 0.12);
                    border-radius: 6px;
                    color: {TEXT_SECONDARY};
                    font-family: {FONT_UI};
                    font-size: 11px;
                    font-weight: 600;
                    padding: 0 12px;
                }}
                QPushButton#SecondaryButton:hover {{
                    background-color: rgba(255, 255, 255, 0.09);
                    border: 1px solid rgba(255, 255, 255, 0.2);
                }}
            """)
        else:
            self.lbl_mastered_status.setText("[TO PRACTICE]")
            self.lbl_mastered_status.setStyleSheet(
                f"background-color: rgba(148, 163, 184, 0.12); color: #94A3B8; "
                f"border: 1px solid rgba(148, 163, 184, 0.25); border-radius: 12px; "
                f"padding: 0 10px; font-family: {FONT_UI}; font-size: 10px; font-weight: 700;"
            )
            self.btn_master.setText("MARK AS MASTERED")
            self.btn_master.setIcon(get_icon("fa5s.check-circle", STATUS_ACTIVE))
            self.btn_master.setStyleSheet(f"""
                QPushButton#SecondaryButton {{
                    background-color: rgba(16, 185, 129, 0.12);
                    border: 1px solid rgba(16, 185, 129, 0.35);
                    border-radius: 6px;
                    color: {STATUS_ACTIVE};
                    font-family: {FONT_UI};
                    font-size: 11px;
                    font-weight: 700;
                    padding: 0 12px;
                }}
                QPushButton#SecondaryButton:hover {{
                    background-color: rgba(16, 185, 129, 0.20);
                    border: 1px solid rgba(16, 185, 129, 0.50);
                }}
            """)

        self.lbl_original_sentence.setText(f'"{orig}"')
        self.lbl_corrected.setText(corr or "No correction recorded.")
        self.lbl_native.setText(native or "No native upgrade provided.")
        self.lbl_rule.setText(reason or "Standard English phrasing guideline.")

    def _reveal_correction(self) -> None:
        self._is_revealed = True
        self.solution_frame.show()
        self.btn_reveal.hide()

    def _next_card(self) -> None:
        if self._current_index < len(self._active_mistakes) - 1:
            self._current_index += 1
            self._render_card()

    def _prev_card(self) -> None:
        if self._current_index > 0:
            self._current_index -= 1
            self._render_card()

    def _toggle_mastered(self) -> None:
        if not self._active_mistakes:
            return
        card = self._active_mistakes[self._current_index]
        orig_text = card.get("original") or card.get("text", "")
        new_mastered = not card.get("mastered", False)
        card["mastered"] = new_mastered
        card["status"] = "MASTERED" if new_mastered else "STARRED"

        # Persist to journal writer
        self.writer.mark_mastered(orig_text, new_mastered)
        bridge.starred_toggled.emit(orig_text, True)

        self._render_card()


class JournalView(QWidget):
    """View 2: Learning Journal, Weak Spots Analysis & Practice Hub."""

    def __init__(self, logs_dir: Path | str | None = None, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("JournalView")

        if logs_dir is None:
            self.logs_dir = Path(__file__).resolve().parent.parent.parent.parent / "logs"
        else:
            self.logs_dir = Path(logs_dir)

        self._writer = JournalWriter(logs_dir=self.logs_dir)

        # Raw parsed records: (time, original, corrected, native, reason)
        self._corrections_data: List[Tuple[str, str, str, str, str]] = []
        # Raw transcripts: (time, lang, conf, lat, text)
        self._transcripts_data: List[Tuple[str, str, str, str, str]] = []
        # Starred / bookmarked items
        self._starred_data: List[Dict[str, Any]] = []
        self._active_filter_pill: str = "ALL"
        self._last_loaded_mtime: float = -1.0
        self._last_loaded_date: str = ""

        self._init_ui()
        self.refresh_log_files()

        # Real-time bookmark synchronization
        try:
            bridge.starred_toggled.connect(self._on_starred_toggled)
        except Exception:
            pass

    def _init_ui(self) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(28, 20, 28, 20)
        layout.setSpacing(14)

        # ── 1. Top Controls Bar ──
        top_bar = QFrame()
        top_bar.setObjectName("TimelineRowCard")
        top_layout = QHBoxLayout(top_bar)
        top_layout.setContentsMargins(14, 10, 14, 10)
        top_layout.setSpacing(12)

        # Unified Modern Date Selector Pill
        date_group = QFrame()
        date_group.setObjectName("JournalDateGroup")
        d_layout = QHBoxLayout(date_group)
        d_layout.setContentsMargins(8, 0, 4, 0)
        d_layout.setSpacing(6)

        cal_icon = QLabel()
        cal_icon.setPixmap(get_icon("fa5s.calendar-alt", ACCENT_PRIMARY, scale_factor=0.85).pixmap(14, 14))
        d_layout.addWidget(cal_icon)

        self.date_combo = QComboBox()
        self.date_combo.setMinimumWidth(140)
        self.date_combo.setFixedHeight(30)
        self.date_combo.setStyleSheet("""
            QComboBox {
                background: transparent;
                border: none;
                color: #F8FAFC;
                font-size: 12px;
                font-weight: 600;
                padding-left: 2px;
            }
            QComboBox::drop-down {
                border: none;
                width: 20px;
            }
        """)
        self.date_combo.currentTextChanged.connect(self._on_date_changed)
        d_layout.addWidget(self.date_combo)

        # Refresh button inside unified date pill
        self.refresh_btn = QPushButton()
        self.refresh_btn.setObjectName("SecondaryButton")
        self.refresh_btn.setFixedSize(28, 28)
        self.refresh_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.refresh_btn.setIcon(get_icon("fa5s.sync-alt", TEXT_SECONDARY, scale_factor=0.85))
        self.refresh_btn.setToolTip("Refresh journal logs")
        self.refresh_btn.setStyleSheet("""
            QPushButton {
                background: transparent;
                border: none;
                border-radius: 6px;
            }
            QPushButton:hover {
                background-color: rgba(255, 255, 255, 0.08);
            }
        """)
        self.refresh_btn.clicked.connect(lambda: self.refresh_log_files(force=True))
        d_layout.addWidget(self.refresh_btn)
        top_layout.addWidget(date_group)

        # Search Bar with Leading Magnifying Glass Icon
        self.search_input = QLineEdit()
        self.search_input.setObjectName("SearchInput")
        self.search_input.setFixedHeight(34)
        self.search_input.setPlaceholderText("Filter records by keyword, phrase, or category...")
        self.search_input.addAction(get_icon("fa5s.search", TEXT_MUTED, scale_factor=0.85), QLineEdit.ActionPosition.LeadingPosition)
        self.search_input.setStyleSheet("""
            QLineEdit#SearchInput {
                background-color: #131B2E;
                color: #F8FAFC;
                border: 1px solid #1E293B;
                border-radius: 8px;
                padding: 4px 10px 4px 6px;
                font-size: 12px;
            }
            QLineEdit#SearchInput:focus {
                border: 1px solid #6366F1;
                background-color: #182238;
            }
        """)
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(150)
        self._search_timer.timeout.connect(self._apply_filter)
        self.search_input.textChanged.connect(lambda: self._search_timer.start())
        top_layout.addWidget(self.search_input, stretch=1)

        # Practice Past Mistakes (Quick Drill) Button
        self.practice_btn = QPushButton("  Practice Past Mistakes")
        self.practice_btn.setObjectName("SecondaryButton")
        self.practice_btn.setFixedHeight(34)
        self.practice_btn.setIcon(get_icon("fa5s.dumbbell", ACCENT_PRIMARY, scale_factor=0.85))
        self.practice_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.practice_btn.setStyleSheet("""
            QPushButton#SecondaryButton {
                background-color: #131B2E;
                color: #F8FAFC;
                border: 1px solid #1E293B;
                border-radius: 8px;
                padding: 0px 14px;
                font-size: 12px;
                font-weight: 600;
            }
            QPushButton#SecondaryButton:hover {
                background-color: #182238;
                border-color: #334155;
            }
        """)
        self.practice_btn.clicked.connect(self._open_practice_dialog)
        top_layout.addWidget(self.practice_btn)

        # Export Button
        self.export_btn = QPushButton("  Export CSV")
        self.export_btn.setObjectName("PrimaryButton")
        self.export_btn.setFixedHeight(34)
        self.export_btn.setIcon(get_icon("fa5s.download", "#FFFFFF", scale_factor=0.85))
        self.export_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.export_btn.setStyleSheet("""
            QPushButton#PrimaryButton {
                background-color: #4F46E5;
                color: #FFFFFF;
                border: none;
                border-radius: 8px;
                padding: 0px 16px;
                font-size: 12px;
                font-weight: 600;
            }
            QPushButton#PrimaryButton:hover {
                background-color: #4338CA;
            }
        """)
        self.export_btn.clicked.connect(self._export_to_csv)
        top_layout.addWidget(self.export_btn)

        layout.addWidget(top_bar)

        # ── 2. Responsive 3-Column KPI Stats Row ──
        self.stats_bar = QFrame()
        self.stats_bar.setObjectName("JournalStatsRow")
        self.stats_bar.setStyleSheet("background: transparent; border: none;")
        stats_layout = QHBoxLayout(self.stats_bar)
        stats_layout.setContentsMargins(0, 0, 0, 0)
        stats_layout.setSpacing(12)

        # Card 1: Total Utterances
        self.stat_transcripts = StatCard(
            title="Total Utterances",
            icon_name="fa5s.microphone",
            icon_color="#818CF8",
            badge_bg="rgba(99, 102, 241, 0.12)",
        )
        stats_layout.addWidget(self.stat_transcripts, stretch=1)

        # Card 2: Corrections Recorded
        self.stat_corrections = StatCard(
            title="Corrections Recorded",
            icon_name="fa5s.edit",
            icon_color="#F87171",
            badge_bg="rgba(239, 68, 68, 0.12)",
        )
        stats_layout.addWidget(self.stat_corrections, stretch=1)

        # Card 3: Fluency Accuracy
        self.stat_accuracy = StatCard(
            title="Fluency Accuracy",
            icon_name="fa5s.check-circle",
            icon_color="#34D399",
            badge_bg="rgba(16, 185, 129, 0.12)",
            is_accuracy=True,
        )
        stats_layout.addWidget(self.stat_accuracy, stretch=1)

        # Collapsible Insights Toggle Button aligned cleanly to the right
        self.insights_toggle_btn = QPushButton("  My Weak Spots Insights")
        self.insights_toggle_btn.setObjectName("SecondaryButton")
        self.insights_toggle_btn.setFixedHeight(34)
        self.insights_toggle_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.insights_toggle_btn.setIcon(get_icon("fa5s.chart-line", ACCENT_PRIMARY, scale_factor=0.85))
        self.insights_toggle_btn.setStyleSheet("""
            QPushButton {
                background-color: #131B2E;
                color: #94A3B8;
                border: 1px solid #1E293B;
                border-radius: 8px;
                padding: 0 14px;
                font-size: 11px;
                font-weight: 600;
            }
            QPushButton:hover {
                background-color: #182238;
                color: #F8FAFC;
                border-color: #334155;
            }
        """)
        self.insights_toggle_btn.clicked.connect(self._toggle_insights_panel)
        stats_layout.addWidget(self.insights_toggle_btn)

        layout.addWidget(self.stats_bar)

        # ── 2b. 'My Weak Spots & Insights' 3-Column Section ──
        self.insights_panel = QFrame()
        self.insights_panel.setObjectName("JournalInsightsPanel")
        self.insights_panel.setStyleSheet("background: transparent; border: none;")
        ins_layout = QHBoxLayout(self.insights_panel)
        ins_layout.setContentsMargins(0, 0, 0, 0)
        ins_layout.setSpacing(12)

        # Card 1: Top Recurring Mistake Categories
        card_cats = QFrame()
        card_cats.setObjectName("JournalInsightCard")
        c1_layout = QVBoxLayout(card_cats)
        c1_layout.setContentsMargins(14, 12, 14, 12)
        c1_layout.setSpacing(8)

        c1_hdr = QLabel("TOP RECURRING MISTAKE CATEGORIES")
        c1_hdr.setObjectName("SectionHeader")
        c1_hdr.setStyleSheet("font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        c1_layout.addWidget(c1_hdr)

        self.lbl_top_categories = QLabel("No mistake categories recorded yet.")
        self.lbl_top_categories.setWordWrap(True)
        self.lbl_top_categories.setStyleSheet(f"font-size: 12px; font-family: {FONT_UI};")
        c1_layout.addWidget(self.lbl_top_categories)
        c1_layout.addStretch()
        ins_layout.addWidget(card_cats, stretch=1)

        # Card 2: Frequently Misused Phrases
        card_phrases = QFrame()
        card_phrases.setObjectName("JournalInsightCard")
        c2_layout = QVBoxLayout(card_phrases)
        c2_layout.setContentsMargins(14, 12, 14, 12)
        c2_layout.setSpacing(8)

        c2_hdr = QLabel("FREQUENTLY MISUSED PHRASES")
        c2_hdr.setObjectName("SectionHeader")
        c2_hdr.setStyleSheet("font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        c2_layout.addWidget(c2_hdr)

        self.lbl_misused_phrases = QLabel("No recurring phrasing mistakes detected.")
        self.lbl_misused_phrases.setWordWrap(True)
        self.lbl_misused_phrases.setStyleSheet(f"font-size: 12px; font-family: {FONT_UI};")
        c2_layout.addWidget(self.lbl_misused_phrases)
        c2_layout.addStretch()
        ins_layout.addWidget(card_phrases, stretch=1)

        # Card 3: Accuracy Trendline Comparison
        card_trends = QFrame()
        card_trends.setObjectName("JournalInsightCard")
        c3_layout = QVBoxLayout(card_trends)
        c3_layout.setContentsMargins(14, 12, 14, 12)
        c3_layout.setSpacing(6)

        c3_hdr = QLabel("ACCURACY & HISTORICAL TRENDLINES")
        c3_hdr.setObjectName("SectionHeader")
        c3_hdr.setStyleSheet("font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        c3_layout.addWidget(c3_hdr)

        self.lbl_trend_summary = QLabel("Current: 100.0% | Prior: 100.0% (Stable)")
        self.lbl_trend_summary.setWordWrap(True)
        self.lbl_trend_summary.setStyleSheet(f"font-size: 12px; font-family: {FONT_UI};")
        c3_layout.addWidget(self.lbl_trend_summary)

        self.lbl_trend_sparkline = QLabel("History: Initial benchmark logged.")
        self.lbl_trend_sparkline.setWordWrap(True)
        self.lbl_trend_sparkline.setStyleSheet(f"font-size: 11px; font-family: {FONT_UI}; color: #94A3B8;")
        c3_layout.addWidget(self.lbl_trend_sparkline)
        c3_layout.addStretch()
        ins_layout.addWidget(card_trends, stretch=1)

        layout.addWidget(self.insights_panel)

        # ── 2c. Quick Filter Pills (No Brackets, Modern SaaS Pill Styling) ──
        filter_pills_row = QHBoxLayout()
        filter_pills_row.setSpacing(8)

        pills_lbl = QLabel("FILTER CATEGORY:")
        pills_lbl.setObjectName("SectionHeader")
        pills_lbl.setStyleSheet("font-size: 10px; font-weight: 700; color: #94A3B8; letter-spacing: 0.8px;")
        filter_pills_row.addWidget(pills_lbl)

        self._filter_pills: Dict[str, QPushButton] = {}
        category_pills = [
            ("ALL", "All", None),
            ("VERB TENSE", "Verb Tense", None),
            ("PREPOSITIONS", "Prepositions", None),
            ("ARTICLES", "Articles", None),
            ("VOCABULARY", "Vocabulary", None),
            ("SYNTAX", "Syntax", None),
            ("FLUENCY", "Fluency", None),
            ("STARRED", "Starred", "fa5s.star"),
        ]

        for pill_id, label_text, icon_name in category_pills:
            p_btn = QPushButton(label_text)
            p_btn.setObjectName("FilterPillButton")
            p_btn.setCheckable(True)
            p_btn.setChecked(pill_id == "ALL")
            p_btn.setFixedHeight(28)
            p_btn.setCursor(Qt.CursorShape.PointingHandCursor)
            if icon_name:
                p_btn.setIcon(get_icon(icon_name, "#F59E0B" if pill_id == "ALL" else TEXT_MUTED, scale_factor=0.8))

            p_btn.clicked.connect(lambda checked, name=pill_id: self._set_filter_pill(name))
            filter_pills_row.addWidget(p_btn)

            # Register keys for direct uppercase and display-name lookups
            self._filter_pills[pill_id] = p_btn
            self._filter_pills[label_text] = p_btn

        # Compatibility alias
        self._filter_pills["GRAMMAR"] = self._filter_pills["ALL"]

        filter_pills_row.addStretch()
        layout.addLayout(filter_pills_row)

        # ── 3. Tabs: Corrections vs Transcripts vs Starred ──
        self.tab_widget = QTabWidget()
        self.tab_widget.setObjectName("JournalTabWidget")
        self.tab_widget.setStyleSheet("""
            QTabWidget::pane {
                border: 1px solid #1E293B;
                background-color: transparent;
                border-radius: 10px;
                top: -1px;
            }
            QTabBar::tab {
                background-color: #0E131F;
                color: #94A3B8;
                padding: 8px 18px;
                font-size: 12px;
                font-weight: 600;
                border: 1px solid #1E293B;
                border-bottom: none;
                border-top-left-radius: 8px;
                border-top-right-radius: 8px;
                margin-right: 4px;
            }
            QTabBar::tab:selected {
                background-color: #131B2E;
                color: #818CF8;
                border-color: #1E293B;
                border-bottom: 2px solid #4F46E5;
                font-weight: 700;
            }
            QTabBar::tab:hover:!selected {
                background-color: #182238;
                color: #F8FAFC;
            }
        """)

        # Tab 1: Corrections Table (Col 5 is interactive Action cell)
        self.corrections_table = self._build_table([
            ("TIME & CATEGORY", 135),
            ("ORIGINAL UTTERANCE", 240),
            ("RECOMMENDED CORRECTION", 240),
            ("NATIVE UPGRADE", 200),
            ("GRAMMAR RULE / REASON", 240),
            ("ACTION", 82),
        ], is_corrections=True)
        self.corrections_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.corrections_table.customContextMenuRequested.connect(self._show_corrections_menu)
        self.tab_widget.addTab(self.corrections_table, get_icon("fa5s.spell-check", ACCENT_PRIMARY, scale_factor=0.85), "Coaching Corrections")

        # Tab 2: Chronological Transcripts Table
        self.transcripts_table = self._build_table([
            ("TIME", 90),
            ("LANGUAGE", 80),
            ("CONFIDENCE", 95),
            ("LATENCY (MS)", 105),
            ("UTTERANCE", 450),
            ("ACTION", 75),
        ])
        self.transcripts_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.transcripts_table.customContextMenuRequested.connect(self._show_transcripts_menu)
        self.tab_widget.addTab(self.transcripts_table, get_icon("fa5s.align-left", TEXT_MUTED, scale_factor=0.85), "Raw Transcripts")

        # Tab 3: Starred Bookmarks Table
        self.starred_table = self._build_table([
            ("TIME", 130),
            ("LANGUAGE", 80),
            ("SAVED UTTERANCE", 450),
            ("AI STATUS", 110),
            ("ACTION", 90),
        ])
        self.starred_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.starred_table.customContextMenuRequested.connect(self._show_starred_menu)
        self.tab_widget.addTab(self.starred_table, get_icon("fa5s.star", "#F59E0B", scale_factor=0.85), "Starred Bookmarks")

        self.tab_widget.currentChanged.connect(self._on_tab_changed)

        layout.addWidget(self.tab_widget, stretch=1)

    def _on_tab_changed(self, index: int) -> None:
        widget = self.tab_widget.widget(index)
        if isinstance(widget, QTableWidget):
            widget.resizeRowsToContents()

    def _build_table(self, columns: List[Tuple[str, int]], is_corrections: bool = False) -> QTableWidget:
        table = QTableWidget()
        table.setObjectName("JournalTable")
        table.setPalette(theme_manager.create_qpalette())
        table.setColumnCount(len(columns))
        table.setHorizontalHeaderLabels([col[0] for col in columns])
        table.verticalHeader().setVisible(False)
        table.setAlternatingRowColors(True)
        table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        table.setShowGrid(False)
        table.setWordWrap(True)
        table.setTextElideMode(Qt.TextElideMode.ElideNone)

        delegate = ModernTableDelegate(table)
        table.setItemDelegate(delegate)

        header = table.horizontalHeader()
        header.setHighlightSections(False)
        header.setDefaultAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter)
        header.setFixedHeight(36)

        for idx, (col_name, width) in enumerate(columns):
            if is_corrections:
                if idx in (1, 2, 3, 4):  # All text columns stretch generously
                    header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Stretch)
                else:
                    header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Fixed)
                    table.setColumnWidth(idx, width)
            else:
                if col_name in ("UTTERANCE", "SAVED UTTERANCE"):  # Utterance column stretches
                    header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Stretch)
                else:
                    header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Fixed)
                    table.setColumnWidth(idx, width)

        return table

    def resizeEvent(self, event) -> None:
        super().resizeEvent(event)
        if hasattr(self, "corrections_table"):
            self.corrections_table.resizeRowsToContents()
        if hasattr(self, "transcripts_table"):
            self.transcripts_table.resizeRowsToContents()
        if hasattr(self, "starred_table"):
            self.starred_table.resizeRowsToContents()

    def _toggle_insights_panel(self) -> None:
        """Toggle visibility of My Weak Spots & Insights panel."""
        if self.insights_panel.isHidden():
            self.insights_panel.show()
            self.insights_toggle_btn.setText("  Hide Weak Spots Insights")
            self.insights_toggle_btn.setIcon(get_icon("fa5s.chevron-up", ACCENT_PRIMARY, scale_factor=0.85))
        else:
            self.insights_panel.hide()
            self.insights_toggle_btn.setText("  My Weak Spots Insights")
            self.insights_toggle_btn.setIcon(get_icon("fa5s.chart-line", ACCENT_PRIMARY, scale_factor=0.85))

    def refresh_log_files(self, force: bool = False) -> None:
        """Scan logs/ for daily markdown files and update date dropdown."""
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        files = sorted(self.logs_dir.glob("english_learning_log_*.md"), reverse=True)

        current_selection = self.date_combo.currentText()
        dates = []
        pattern = re.compile(r"english_learning_log_(\d{4}-\d{2}-\d{2})\.md")
        for f in files:
            m = pattern.match(f.name)
            if m:
                dates.append(m.group(1))

        latest_file = files[0] if files else None
        latest_mtime = latest_file.stat().st_mtime if latest_file and latest_file.exists() else 0.0
        target_date = current_selection if current_selection in dates else (dates[0] if dates else date.today().isoformat())

        # Performance optimization: skip redundant re-parsing if file has not changed on disk
        if not force and self._last_loaded_mtime == latest_mtime and self._last_loaded_date == target_date:
            return

        self.date_combo.blockSignals(True)
        self.date_combo.clear()

        if not dates:
            today_str = date.today().isoformat()
            self.date_combo.addItem(today_str)
        else:
            for d in dates:
                self.date_combo.addItem(d)

        if current_selection in dates:
            self.date_combo.setCurrentText(current_selection)
        else:
            self.date_combo.setCurrentIndex(0)

        self.date_combo.blockSignals(False)
        self._load_selected_journal()

    def _on_date_changed(self, selected_date: str) -> None:
        if selected_date:
            self._load_selected_journal()

    def _load_selected_journal(self) -> None:
        """Read and parse the markdown log for the selected date."""
        selected_date = self.date_combo.currentText()
        if not selected_date:
            return

        file_path = self.logs_dir / f"english_learning_log_{selected_date}.md"
        current_mtime = file_path.stat().st_mtime if file_path.exists() else 0.0
        self._last_loaded_mtime = current_mtime
        self._last_loaded_date = selected_date

        self._corrections_data.clear()
        self._transcripts_data.clear()

        if file_path.exists():
            try:
                content = file_path.read_text(encoding="utf-8")
                self._parse_markdown(content)
            except Exception:
                pass

        self._apply_filter()
        self._update_insights()

    def _parse_markdown(self, content: str) -> None:
        """Parse tables from daily markdown journal format with strict section isolation."""
        lines = content.splitlines()
        section = None

        for line in lines:
            trimmed = line.strip()
            if trimmed.startswith("## Chronological Transcript"):
                section = "transcripts"
                continue
            elif trimmed.startswith("## Coaching Corrections"):
                section = "corrections"
                continue
            elif trimmed.startswith("---") or trimmed.startswith("# "):
                continue

            # Markdown table rows start and end with '|'
            if trimmed.startswith("|") and trimmed.endswith("|"):
                parts = [p.strip() for p in trimmed[1:-1].split("|")]
                # Skip header and divider rows
                if not parts or parts[0] == "Time" or set("".join(parts)) <= {"-", " "}:
                    continue

                if len(parts) >= 5:
                    col1_lang = parts[1].strip().lower()
                    col2_prob = parts[2].strip()
                    col3_lat = parts[3].strip()

                    # Determine if row is structurally a raw transcript
                    is_raw_transcript = False
                    try:
                        p_val = float(col2_prob)
                        if (0.0 <= p_val <= 1.0 or col3_lat.isdigit()) and (
                            len(col1_lang) in (2, 3) or col1_lang in ("en", "ar", "auto")
                        ):
                            is_raw_transcript = True
                    except ValueError:
                        pass

                    if is_raw_transcript or section == "transcripts":
                        # Only accept valid target languages (en / ar)
                        if col1_lang in ("en", "ar"):
                            self._transcripts_data.append(
                                (parts[0], parts[1], parts[2], parts[3], parts[4])
                            )
                    elif section == "corrections" and not is_raw_transcript:
                        self._corrections_data.append(
                            (parts[0], parts[1], parts[2], parts[3], parts[4])
                        )

    def _set_filter_pill(self, name: str) -> None:
        """Switch active filter category pill and jump to matching tab."""
        norm_name = name.upper()
        if norm_name == "GRAMMAR":
            norm_name = "ALL"
        self._active_filter_pill = norm_name

        for pill_key, btn in self._filter_pills.items():
            is_active = (pill_key == norm_name)
            btn.blockSignals(True)
            btn.setChecked(is_active)
            btn.blockSignals(False)
            if is_active:
                btn.setStyleSheet("""
                    QPushButton {
                        background-color: #4F46E5;
                        color: #FFFFFF;
                        border: 1px solid #6366F1;
                        border-radius: 9999px;
                        padding: 2px 14px;
                        font-size: 11px;
                        font-weight: 600;
                    }
                """)
                if btn.text() == "Starred":
                    btn.setIcon(get_icon("fa5s.star", "#FBBF24", scale_factor=0.8))
            else:
                btn.setStyleSheet("""
                    QPushButton {
                        background-color: #131B2E;
                        color: #94A3B8;
                        border: 1px solid #1E293B;
                        border-radius: 9999px;
                        padding: 2px 14px;
                        font-size: 11px;
                        font-weight: 600;
                    }
                    QPushButton:hover {
                        background-color: #182238;
                        color: #F8FAFC;
                        border-color: #334155;
                    }
                """)
                if btn.text() == "Starred":
                    btn.setIcon(get_icon("fa5.star", "#64748B", scale_factor=0.8))

        if norm_name == "STARRED":
            self.tab_widget.setCurrentIndex(2)
        else:
            self.tab_widget.setCurrentIndex(0)

        self._apply_filter()

    def _load_starred_data(self) -> None:
        """Load deduplicated starred records from disk."""
        self._starred_data = self._writer.load_starred()

    def _show_corrections_menu(self, pos) -> None:
        row = self.corrections_table.currentRow()
        if row < 0:
            return
        menu = QMenu(self)
        act_copy_orig = menu.addAction(get_icon("fa5s.copy", TEXT_SECONDARY), "Copy Original")
        act_copy_rec = menu.addAction(get_icon("fa5s.check", STATUS_ACTIVE), "Copy Recommendation")

        orig_text = self.corrections_table.item(row, 1).text() if self.corrections_table.item(row, 1) else ""
        is_st = self._writer.is_starred(orig_text)
        if is_st:
            act_star = menu.addAction(get_icon("fa5s.trash-alt", STATUS_ERROR), "Remove from Starred")
        else:
            act_star = menu.addAction(get_icon("fa5s.star", STATUS_PAUSED), "Bookmark to Starred")

        chosen = menu.exec(self.corrections_table.viewport().mapToGlobal(pos))
        rec_text = self.corrections_table.item(row, 2).text() if self.corrections_table.item(row, 2) else ""
        time_text = self.corrections_table.item(row, 0).text() if self.corrections_table.item(row, 0) else ""
        native_text = self.corrections_table.item(row, 3).text() if self.corrections_table.item(row, 3) else ""
        reason_text = self.corrections_table.item(row, 4).text() if self.corrections_table.item(row, 4) else ""

        if chosen == act_copy_orig:
            QApplication.clipboard().setText(orig_text)
        elif chosen == act_copy_rec:
            QApplication.clipboard().setText(rec_text)
        elif chosen == act_star:
            if is_st:
                self._remove_from_starred(orig_text)
            else:
                self._save_to_starred({
                    "time": time_text,
                    "text": orig_text,
                    "language": "en",
                    "corrected": rec_text,
                    "better_native_alternative": native_text,
                    "reason": reason_text,
                    "category": classify_mistake_category(orig_text, rec_text, reason_text),
                    "status": "STARRED",
                    "mastered": False,
                })

    def _show_transcripts_menu(self, pos) -> None:
        row = self.transcripts_table.currentRow()
        if row < 0:
            return
        menu = QMenu(self)
        act_copy = menu.addAction(get_icon("fa5s.copy", TEXT_SECONDARY), "Copy Utterance")

        text = self.transcripts_table.item(row, 4).text() if self.transcripts_table.item(row, 4) else ""
        is_st = self._writer.is_starred(text)
        if is_st:
            act_star = menu.addAction(get_icon("fa5s.trash-alt", STATUS_ERROR), "Remove from Starred")
        else:
            act_star = menu.addAction(get_icon("fa5s.star", STATUS_PAUSED), "Bookmark to Starred")

        chosen = menu.exec(self.transcripts_table.viewport().mapToGlobal(pos))
        time_text = self.transcripts_table.item(row, 0).text() if self.transcripts_table.item(row, 0) else ""
        lang_text = self.transcripts_table.item(row, 1).text() if self.transcripts_table.item(row, 1) else "en"

        if chosen == act_copy:
            QApplication.clipboard().setText(text)
        elif chosen == act_star:
            if is_st:
                self._remove_from_starred(text)
            else:
                self._save_to_starred({
                    "time": time_text,
                    "text": text,
                    "language": lang_text,
                    "status": "STARRED",
                    "mastered": False,
                })

    def _show_starred_menu(self, pos) -> None:
        row = self.starred_table.currentRow()
        if row < 0:
            return
        menu = QMenu(self)
        act_copy = menu.addAction(get_icon("fa5s.copy", TEXT_SECONDARY), "Copy Bookmark")
        act_master = menu.addAction(get_icon("fa5s.check-circle", STATUS_ACTIVE), "Toggle Mastered Status")
        act_del = menu.addAction(get_icon("fa5s.trash-alt", STATUS_ERROR), "Remove Bookmark")

        chosen = menu.exec(self.starred_table.viewport().mapToGlobal(pos))
        text = self.starred_table.item(row, 2).text() if self.starred_table.item(row, 2) else ""

        if chosen == act_copy:
            QApplication.clipboard().setText(text)
        elif chosen == act_master:
            self._toggle_mastered_starred(text)
        elif chosen == act_del:
            self._remove_from_starred(row)

    def _toggle_mastered_starred(self, text: str) -> None:
        for it in self._starred_data:
            if str(it.get("text", "")).strip().lower() == text.strip().lower():
                new_val = not it.get("mastered", False)
                self._writer.mark_mastered(text, new_val)
                break
        self._load_starred_data()
        self._apply_filter()

    def _save_to_starred(self, item: Dict[str, Any]) -> None:
        self._writer.add_starred(item)
        self._load_starred_data()
        bridge.starred_toggled.emit(item.get("text", ""), True)
        self._apply_filter()

    def _remove_from_starred(self, identifier: int | str) -> None:
        text = ""
        if isinstance(identifier, int):
            if 0 <= identifier < len(self._starred_data):
                text = str(self._starred_data[identifier].get("text", ""))
        else:
            text = str(identifier)

        self._writer.remove_starred(identifier)
        self._load_starred_data()
        if text:
            bridge.starred_toggled.emit(text, False)
        self._apply_filter()

    def _copy_correction(self, data: Tuple[str, str, str, str, str]) -> None:
        rec = data[2] if len(data) > 2 and data[2] else (data[1] if len(data) > 1 else "")
        if rec:
            QApplication.clipboard().setText(rec)

    def _toggle_star_correction(self, data: Tuple[str, str, str, str, str]) -> None:
        orig = data[1] if len(data) > 1 else ""
        if not orig:
            return
        if self._writer.is_starred(orig):
            self._remove_from_starred(orig)
        else:
            item = {
                "time": data[0],
                "text": orig,
                "language": "en",
                "corrected": data[2] if len(data) > 2 else "",
                "better_native_alternative": data[3] if len(data) > 3 else "",
                "reason": data[4] if len(data) > 4 else "",
                "category": classify_mistake_category(orig, data[2], data[4]),
                "status": "STARRED",
                "mastered": False,
            }
            self._save_to_starred(item)

    def _toggle_star_transcript(self, data: Tuple[str, str, str, str, str]) -> None:
        text = data[4] if len(data) > 4 else ""
        if not text:
            return
        if self._writer.is_starred(text):
            self._remove_from_starred(text)
        else:
            item = {
                "time": data[0],
                "text": text,
                "language": data[1] if len(data) > 1 else "en",
                "status": "STARRED",
                "mastered": False,
            }
            self._save_to_starred(item)

    def _on_starred_toggled(self, text: str, is_starred: bool) -> None:
        """Handle incoming cross-view bookmark toggle."""
        self._load_starred_data()
        self._apply_filter()
        self._update_insights()

    def _apply_filter(self) -> None:
        """Populate tables filtered by search keyword and category pill."""
        query = self.search_input.text().strip().lower()
        self._load_starred_data()

        pal = theme_manager.get_palette()
        text_primary = pal.get("TEXT_PRIMARY", "#F8FAFC")
        text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
        del_text = pal.get("DIFF_DEL_TEXT", "#F87171")
        ins_text = pal.get("DIFF_INS_TEXT", "#34D399")
        pill = self._active_filter_pill.upper()

        filtered_corrections = []
        for row in self._corrections_data:
            # Match search query
            if query and not any(query in col.lower() for col in row):
                continue

            # Match pill category
            if pill not in ("ALL", "GRAMMAR", "STARRED"):
                cat = classify_mistake_category(row[1], row[2], row[4])
                if pill == "VERB TENSE" and cat != "Verb Tense":
                    continue
                elif pill == "PREPOSITIONS" and cat != "Prepositions":
                    continue
                elif pill == "ARTICLES" and cat != "Articles & Determiners":
                    continue
                elif pill == "VOCABULARY" and cat != "Word Choice / Vocabulary":
                    continue
                elif pill == "SYNTAX" and cat != "Sentence Structure / Syntax":
                    continue
                elif pill == "FLUENCY" and cat != "Fluency / Filler Words":
                    continue

            filtered_corrections.append(row)

        # ── 1. Update Corrections Table ──
        starred_set = {
            str(s.get("text", "")).strip().lower() for s in self._starred_data
        } | {
            str(s.get("original", "")).strip().lower() for s in self._starred_data
        }

        self.corrections_table.setUpdatesEnabled(False)
        self.corrections_table.setRowCount(0)
        self.corrections_table.setRowCount(len(filtered_corrections))
        for row_idx, data in enumerate(filtered_corrections):
            time_str = data[0] if len(data) > 0 else ""
            orig_text = data[1] if len(data) > 1 else ""
            rec_text = data[2] if len(data) > 2 else ""
            native_text = data[3] if len(data) > 3 else ""
            reason_text = data[4] if len(data) > 4 else ""

            cat = classify_mistake_category(orig_text, rec_text, reason_text)

            # Col 0: Time + Category Badge
            cat_style = CATEGORY_BADGE_STYLES.get(
                cat,
                {"bg": "rgba(99, 102, 241, 0.15)", "fg": "#818CF8", "border": "rgba(99, 102, 241, 0.35)"},
            )
            item0 = QTableWidgetItem(time_str)
            item0.setTextAlignment(Qt.AlignmentFlag.AlignTop | Qt.AlignmentFlag.AlignLeft)
            html0 = (
                f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif;">'
                f'<div style="color: #94A3B8; font-family: \'{FONT_MONO}\', monospace; font-size: 11px; font-weight: 600; margin-bottom: 5px;">{time_str}</div>'
                f'<div><span style="background-color: {cat_style["bg"]}; color: {cat_style["fg"]}; border: 1px solid {cat_style["border"]}; border-radius: 4px; padding: 2px 7px; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px;">{cat}</span></div>'
                f'</div>'
            )
            item0.setData(Qt.ItemDataRole.UserRole, html0)
            self.corrections_table.setItem(row_idx, 0, item0)

            # Col 1: Original Utterance (Clean red indicator symbol with readable text)
            item1 = QTableWidgetItem(orig_text)
            item1.setTextAlignment(Qt.AlignmentFlag.AlignTop | Qt.AlignmentFlag.AlignLeft)
            html1 = (
                f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif; font-size: 13px; line-height: 1.55;">'
                f'<span style="color: {del_text}; font-size: 14px; font-weight: 800;">&times;</span>&nbsp; '
                f'<span style="color: {text_primary};">{orig_text}</span>'
                f'</div>'
            )
            item1.setData(Qt.ItemDataRole.UserRole, html1)
            self.corrections_table.setItem(row_idx, 1, item1)

            # Col 2: Recommended Correction (Clean emerald indicator symbol with bold correction text)
            item2 = QTableWidgetItem(rec_text)
            item2.setTextAlignment(Qt.AlignmentFlag.AlignTop | Qt.AlignmentFlag.AlignLeft)
            html2 = (
                f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif; font-size: 13px; font-weight: 600; line-height: 1.55;">'
                f'<span style="color: {ins_text}; font-size: 14px; font-weight: 800;">&#10003;</span>&nbsp; '
                f'<span style="color: {ins_text};">{rec_text}</span>'
                f'</div>'
            )
            item2.setData(Qt.ItemDataRole.UserRole, html2)
            self.corrections_table.setItem(row_idx, 2, item2)

            # Col 3: Native Upgrade (Highlighted Pro Tip block with indigo left border)
            item3 = QTableWidgetItem(native_text)
            item3.setTextAlignment(Qt.AlignmentFlag.AlignTop | Qt.AlignmentFlag.AlignLeft)
            if native_text and native_text.strip().lower() not in ("none", "-", "n/a"):
                html3 = (
                    f'<div style="border-left: 3px solid #6366F1; padding-left: 8px; margin: 2px 0; font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif;">'
                    f'<div style="color: #A5B4FC; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 2px;">PRO TIP &bull; NATIVE</div>'
                    f'<div style="color: {text_primary}; font-size: 13px; line-height: 1.5;">{native_text}</div>'
                    f'</div>'
                )
            else:
                html3 = f'<div style="color: {text_sec}; font-size: 12px; font-style: italic; padding-left: 4px;">&mdash;</div>'
            item3.setData(Qt.ItemDataRole.UserRole, html3)
            self.corrections_table.setItem(row_idx, 3, item3)

            # Col 4: Grammar Rule / Reason (RULE badge + highlighted single-quoted words, clean backslashes)
            item4 = QTableWidgetItem(reason_text)
            item4.setTextAlignment(Qt.AlignmentFlag.AlignTop | Qt.AlignmentFlag.AlignLeft)
            clean_reason = reason_text.replace(r"\'", "'").replace(r'\"', '"')
            formatted_reason = re.sub(
                r"'([^']+)'",
                rf'<span style="background-color: rgba(255, 255, 255, 0.08); color: {text_primary}; border-radius: 3px; padding: 1px 4px; font-weight: 600;">\1</span>',
                clean_reason,
            )
            html4 = (
                f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif; font-size: 12px; line-height: 1.55; color: {text_sec};">'
                f'<span style="background-color: rgba(245, 158, 11, 0.15); color: #F59E0B; border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 3px; padding: 1px 5px; font-size: 10px; font-weight: 700;">RULE</span>&nbsp; '
                f'{formatted_reason}'
                f'</div>'
            )
            item4.setData(Qt.ItemDataRole.UserRole, html4)
            self.corrections_table.setItem(row_idx, 4, item4)

            # Col 5: Interactive Star / Action Cell (O(1) in-memory lookup)
            is_st = orig_text.strip().lower() in starred_set
            action_widget = ActionCellWidget(
                is_starred=is_st,
                on_star_clicked=lambda ch, d=data: self._toggle_star_correction(d),
                on_copy_clicked=lambda ch, d=data: self._copy_correction(d),
            )
            self.corrections_table.setCellWidget(row_idx, 5, action_widget)

        self.corrections_table.resizeRowsToContents()
        self.corrections_table.setUpdatesEnabled(True)

        # ── 2. Update Transcripts Table ──
        self.transcripts_table.setUpdatesEnabled(False)
        self.transcripts_table.verticalHeader().setDefaultSectionSize(36)
        self.transcripts_table.setRowCount(0)
        filtered_transcripts = [
            row for row in self._transcripts_data
            if not query or any(query in col.lower() for col in row)
        ]
        total_t_rows = len(filtered_transcripts)
        self.transcripts_table.setRowCount(total_t_rows)
        # Cap initial item rendering to 150 items to keep search/filter silky smooth at 60 FPS
        max_t_render = min(total_t_rows, 150)
        for row_idx in range(max_t_render):
            data = filtered_transcripts[row_idx]
            time_str = data[0] if len(data) > 0 else ""
            lang_str = data[1] if len(data) > 1 else "en"
            conf_str = data[2] if len(data) > 2 else ""
            lat_str = data[3] if len(data) > 3 else ""
            text_str = data[4] if len(data) > 4 else ""

            item0 = QTableWidgetItem(time_str)
            item0.setData(Qt.ItemDataRole.UserRole, f'<div style="color: {text_sec}; font-size: 11px; font-weight: 600;">{time_str}</div>')
            self.transcripts_table.setItem(row_idx, 0, item0)

            item1 = QTableWidgetItem(lang_str)
            item1.setData(Qt.ItemDataRole.UserRole, f'<div><span style="background-color: rgba(99, 102, 241, 0.12); color: #818CF8; border: 1px solid rgba(99, 102, 241, 0.25); border-radius: 4px; padding: 1px 6px; font-size: 10px; font-weight: 700;">{lang_str.upper()}</span></div>')
            self.transcripts_table.setItem(row_idx, 1, item1)

            item2 = QTableWidgetItem(conf_str)
            item2.setData(Qt.ItemDataRole.UserRole, f'<div style="color: #34D399; font-size: 11px; font-weight: 600;">{conf_str}</div>')
            self.transcripts_table.setItem(row_idx, 2, item2)

            item3 = QTableWidgetItem(lat_str)
            item3.setData(Qt.ItemDataRole.UserRole, f'<div style="color: #94A3B8; font-size: 11px;">{lat_str} ms</div>')
            self.transcripts_table.setItem(row_idx, 3, item3)

            item4 = QTableWidgetItem(text_str)
            item4.setData(Qt.ItemDataRole.UserRole, f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif; font-size: 13px; line-height: 1.5; color: {text_primary};">{text_str}</div>')
            self.transcripts_table.setItem(row_idx, 4, item4)

            # Performance optimization: instantiate ActionCellWidget for top 100 rows to maintain 60 FPS
            if row_idx < 100:
                is_st = text_str.strip().lower() in starred_set
                action_widget = ActionCellWidget(
                    is_starred=is_st,
                    on_star_clicked=lambda ch, d=data: self._toggle_star_transcript(d),
                    on_copy_clicked=lambda ch, t=text_str: QApplication.clipboard().setText(t),
                )
                self.transcripts_table.setCellWidget(row_idx, 5, action_widget)

        self.transcripts_table.setUpdatesEnabled(True)

        # ── 3. Update Starred Table ──
        self.starred_table.setUpdatesEnabled(False)
        self.starred_table.setRowCount(0)
        filtered_starred = [
            s for s in self._starred_data
            if not query or query in s.get("text", "").lower()
        ]
        self.starred_table.setRowCount(len(filtered_starred))
        for row_idx, s in enumerate(filtered_starred):
            s_time = str(s.get("time", ""))
            s_lang = str(s.get("language", "en")).upper()
            s_text = str(s.get("text", ""))
            is_mastered = s.get("mastered", False)
            status_str = "MASTERED" if is_mastered else str(s.get("status", "STARRED"))

            item0 = QTableWidgetItem(s_time)
            item0.setData(Qt.ItemDataRole.UserRole, f'<div style="color: {text_sec}; font-size: 11px; font-weight: 600;">{s_time}</div>')
            self.starred_table.setItem(row_idx, 0, item0)

            item1 = QTableWidgetItem(s_lang)
            item1.setData(Qt.ItemDataRole.UserRole, f'<div><span style="background-color: rgba(99, 102, 241, 0.12); color: #818CF8; border: 1px solid rgba(99, 102, 241, 0.25); border-radius: 4px; padding: 1px 6px; font-size: 10px; font-weight: 700;">{s_lang}</span></div>')
            self.starred_table.setItem(row_idx, 1, item1)

            item2 = QTableWidgetItem(s_text)
            corr_part = f'<div style="color: {ins_text}; font-size: 12px; font-weight: 600; margin-top: 4px;">&#10003; {s.get("corrected")}</div>' if s.get("corrected") else ""
            item2.setData(Qt.ItemDataRole.UserRole, f'<div style="font-family: \'Segoe UI Variable Text\', \'Inter\', sans-serif; font-size: 13px; line-height: 1.5; color: {text_primary};">{s_text}{corr_part}</div>')
            self.starred_table.setItem(row_idx, 2, item2)

            item3 = QTableWidgetItem(status_str)
            badge_color = "#10B981" if is_mastered else "#F59E0B"
            badge_bg = "rgba(16, 185, 129, 0.15)" if is_mastered else "rgba(245, 158, 11, 0.15)"
            badge_border = "rgba(16, 185, 129, 0.3)" if is_mastered else "rgba(245, 158, 11, 0.3)"
            item3.setData(Qt.ItemDataRole.UserRole, f'<div><span style="background-color: {badge_bg}; color: {badge_color}; border: 1px solid {badge_border}; border-radius: 4px; padding: 2px 8px; font-size: 10px; font-weight: 700;">{status_str}</span></div>')
            self.starred_table.setItem(row_idx, 3, item3)

            # Action: Unstar Button Container
            action_cell = StarredActionCellWidget(
                on_unstar_clicked=lambda ch, s_item=s: self._remove_from_starred(s_item.get("text", ""))
            )
            self.starred_table.setCellWidget(row_idx, 4, action_cell)

        self.starred_table.resizeRowsToContents()
        self.starred_table.setUpdatesEnabled(True)

        # ── 4. Update Accurate KPI Stats Bar ──
        total_t = len(self._transcripts_data)
        total_c = len(self._corrections_data)
        self.stat_transcripts.setText(f"TOTAL UTTERANCES: {total_t}")
        self.stat_corrections.setText(f"CORRECTIONS RECORDED: {total_c}")
        if total_t > 0:
            accuracy = max(0.0, 100.0 * (1.0 - (total_c / total_t)))
            self.stat_accuracy.setText(f"FLUENCY ACCURACY: {accuracy:.1f}%")
        else:
            self.stat_accuracy.setText("FLUENCY ACCURACY: 100.0%")

        self.corrections_table.resizeRowsToContents()
        self.starred_table.resizeRowsToContents()

    def _update_insights(self) -> None:
        """Compute and display My Weak Spots & Insights panel."""
        pal = theme_manager.get_palette()
        del_text = pal.get("DIFF_DEL_TEXT", "#F87171")
        ins_text = pal.get("DIFF_INS_TEXT", "#34D399")
        text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
        # 1. Categorize current and starred mistakes (strip remote tags like [DISCORD] or [SPEAKER])
        all_mistakes: List[Tuple[str, str, str]] = []
        for r in self._corrections_data:
            orig = r[1]
            orig_clean = re.sub(r"^\[(DISCORD|SPEAKER|REMOTE|FAR_END)[^\]]*\]\s*", "", orig, flags=re.IGNORECASE).strip()
            all_mistakes.append((orig_clean, r[2], r[4]))
        for s in self._starred_data:
            if s.get("corrected"):
                orig_s = re.sub(r"^\[(DISCORD|SPEAKER|REMOTE|FAR_END)[^\]]*\]\s*", "", s.get("text", ""), flags=re.IGNORECASE).strip()
                all_mistakes.append((orig_s, s.get("corrected", ""), s.get("reason", "")))

        categories = [
            classify_mistake_category(orig, corr, rsn)
            for orig, corr, rsn in all_mistakes
        ]
        cat_counts = Counter(categories)
        total_m = len(categories)

        if total_m > 0:
            html_rows = []
            for rank, (cat, count) in enumerate(cat_counts.most_common(3), start=1):
                pct = (count / total_m) * 100
                style = CATEGORY_BADGE_STYLES.get(cat, {"bar": "#6366F1", "fg": "#818CF8"})
                bar_color = style["bar"]
                pct_width = max(4, int(pct))
                remain_width = max(0, 100 - pct_width)
                html_rows.append(f"""
                <div style="margin-bottom: 9px;">
                  <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 4px;">
                    <tr>
                      <td style="color: #F8FAFC; font-size: 12px; font-weight: 600;">{cat}</td>
                      <td align="right" style="color: #94A3B8; font-size: 11px; font-weight: 600;">{count} <span style="color: #64748B;">({pct:.0f}%)</span></td>
                    </tr>
                  </table>
                  <table width="100%" bgcolor="#1E293B" cellpadding="0" cellspacing="0" style="border-radius: 2px; font-size: 1px; line-height: 4px; height: 4px;">
                    <tr style="height: 4px;">
                      <td width="{pct_width}%" bgcolor="{bar_color}" style="border-radius: 2px; font-size: 1px; line-height: 4px; height: 4px;">&nbsp;</td>
                      <td width="{remain_width}%" style="font-size: 1px; line-height: 4px; height: 4px;">&nbsp;</td>
                    </tr>
                  </table>
                </div>
                """)
            self.lbl_top_categories.setText("".join(html_rows))
        else:
            self.lbl_top_categories.setText('<div style="color: #64748B; font-size: 12px; font-style: italic; padding: 6px 0;">No mistake categories recorded yet.</div>')

        # 2. Frequently Misused Phrases
        phrases = [(orig.strip(), corr.strip()) for orig, corr, _ in all_mistakes if orig.strip()]
        phrase_counts = Counter(phrases)
        if phrase_counts:
            p_html = []
            for (orig, corr), count in phrase_counts.most_common(2):
                orig_disp = orig if len(orig) <= 45 else orig[:42] + "..."
                corr_disp = corr if len(corr) <= 45 else corr[:42] + "..."
                p_html.append(f"""
                <div style="margin-bottom: 7px; padding-bottom: 5px; border-bottom: 1px solid rgba(255, 255, 255, 0.04);">
                  <table width="100%" cellpadding="0" cellspacing="0">
                    <tr>
                      <td style="font-size: 11px; line-height: 1.5;">
                        <span style="color: {del_text}; font-size: 11px; font-weight: 700;">&times;</span>&nbsp;
                        <span style="color: {text_sec}; text-decoration: line-through;">{orig_disp}</span>
                        <span style="color: #64748B; margin: 0 4px;">&rarr;</span>
                        <span style="color: {ins_text}; font-size: 11px; font-weight: 700;">&#10003;</span>&nbsp;
                        <span style="color: {ins_text}; font-weight: 600;">{corr_disp}</span>
                      </td>
                      <td align="right" valign="top" style="width: 32px;">
                        <span style="background-color: #1E293B; color: #94A3B8; border-radius: 10px; padding: 1px 6px; font-size: 10px; font-weight: 700;">{count}x</span>
                      </td>
                    </tr>
                  </table>
                </div>
                """)
            self.lbl_misused_phrases.setText("".join(p_html))
        else:
            self.lbl_misused_phrases.setText('<div style="color: #64748B; font-size: 12px; font-style: italic; padding: 6px 0;">No recurring phrasing mistakes detected.</div>')

        # 3. Accuracy Trendline Comparison across daily logs
        current_t = len(self._transcripts_data)
        current_c = len(self._corrections_data)
        curr_acc = 100.0 if current_t == 0 else max(0.0, 100.0 * (1.0 - (current_c / current_t)))

        hist_accuracies: List[Tuple[str, float]] = []
        for p in sorted(self.logs_dir.glob("english_learning_log_*.md"), reverse=True)[:5]:
            d_name = p.stem.replace("english_learning_log_", "")
            try:
                cnt = p.read_text(encoding="utf-8")
                t_count = len(re.findall(r"^\| \d{2}:\d{2}:\d{2} \| (?:en|ar) \|", cnt, re.MULTILINE))
                c_count = len(re.findall(r"^\| \d{2}:\d{2}:\d{2} \| [^|]+ \| [^|]+ \|", cnt, re.MULTILINE))
                c_count = max(0, c_count - t_count)
                acc = 100.0 if t_count == 0 else max(0.0, 100.0 * (1.0 - (c_count / t_count)))
                hist_accuracies.append((d_name, acc))
            except Exception:
                pass

        if len(hist_accuracies) >= 2:
            prev_acc = hist_accuracies[1][1]
            diff = curr_acc - prev_acc
            diff_sign = "+" if diff >= 0 else ""
            status_text = "Improvement" if diff >= 0 else "Needs Practice"
            badge_bg = "rgba(16, 185, 129, 0.15)" if diff >= 0 else "rgba(239, 68, 68, 0.15)"
            badge_fg = "#34D399" if diff >= 0 else "#F87171"
            badge_bdr = "rgba(16, 185, 129, 0.3)" if diff >= 0 else "rgba(239, 68, 68, 0.3)"

            self.lbl_trend_summary.setText(f"""
            <div style="margin-bottom: 6px;">
              <span style="background-color: {badge_bg}; color: {badge_fg}; border: 1px solid {badge_bdr}; border-radius: 9999px; padding: 2px 10px; font-size: 10px; font-weight: 700;">{diff_sign}{diff:.1f}% {status_text}</span>
            </div>
            <div style="color: #F8FAFC; font-size: 12px; font-weight: 600;">
              Today: <span style="color: #10B981; font-weight: 700;">{curr_acc:.1f}%</span> &nbsp;|&nbsp; Prior: <span style="color: #94A3B8;">{prev_acc:.1f}%</span>
            </div>
            """)
            spark_pills = [f'<span style="background-color: #1E293B; color: #94A3B8; border-radius: 4px; padding: 2px 6px; font-size: 10px; font-weight: 600;">{d[-5:]}: {a:.0f}%</span>' for d, a in reversed(hist_accuracies[:3])]
            self.lbl_trend_sparkline.setText(f"""
            <div style="margin-top: 6px;">
              <span style="color: #64748B; font-size: 10px; font-weight: 700; margin-right: 6px; text-transform: uppercase;">Trend:</span>
              {' <span style="color: #475569;">&rarr;</span> '.join(spark_pills)}
            </div>
            """)
        else:
            self.lbl_trend_summary.setText(f"""
            <div style="margin-bottom: 6px;">
              <span style="background-color: rgba(99, 102, 241, 0.15); color: #818CF8; border: 1px solid rgba(99, 102, 241, 0.3); border-radius: 9999px; padding: 2px 10px; font-size: 10px; font-weight: 700;">Baseline Established</span>
            </div>
            <div style="color: #F8FAFC; font-size: 12px; font-weight: 600;">
              Session Accuracy: <span style="color: #10B981; font-weight: 700;">{curr_acc:.1f}%</span>
            </div>
            """)
            self.lbl_trend_sparkline.setText('<div style="color: #64748B; font-size: 11px;">History: Initial benchmark logged.</div>')

    def _open_practice_dialog(self) -> None:
        """Launch interactive Flashcard Quick Drill practice dialog."""
        seen_texts = set()
        drill_mistakes: List[Dict[str, Any]] = []

        # 1. Starred entries
        for s in self._writer.load_starred():
            text = s.get("text", "").strip()
            if text and text.lower() not in seen_texts:
                seen_texts.add(text.lower())
                drill_mistakes.append({
                    "original": text,
                    "corrected": s.get("corrected", ""),
                    "native": s.get("better_native_alternative", ""),
                    "reason": s.get("reason", ""),
                    "category": s.get("category") or classify_mistake_category(text, s.get("corrected", ""), s.get("reason", "")),
                    "mastered": s.get("mastered", False),
                })

        # 2. Daily corrections
        for row in self._corrections_data:
            orig = row[1].strip()
            if orig and orig.lower() not in seen_texts:
                seen_texts.add(orig.lower())
                drill_mistakes.append({
                    "original": orig,
                    "corrected": row[2],
                    "native": row[3],
                    "reason": row[4],
                    "category": classify_mistake_category(orig, row[2], row[4]),
                    "mastered": False,
                })

        dlg = PracticeMistakesDialog(
            mistakes=drill_mistakes,
            logs_dir=self.logs_dir,
            parent=self,
        )
        dlg.exec()
        self._load_starred_data()
        self._apply_filter()
        self._update_insights()

    def _export_to_csv(self) -> None:
        """Export the currently selected tab table to a CSV file."""
        is_corrections = self.tab_widget.currentIndex() == 0
        default_name = (
            f"journal_corrections_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
            if is_corrections
            else f"journal_transcripts_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
        )

        file_path, _ = QFileDialog.getSaveFileName(
            self,
            "Export Journal to CSV",
            default_name,
            "CSV Files (*.csv);;All Files (*)",
        )
        if not file_path:
            return

        active_table = self.corrections_table if is_corrections else self.transcripts_table
        with open(file_path, "w", newline="", encoding="utf-8-sig") as fh:
            writer = csv.writer(fh)
            # Exclude last action/star column from export
            col_count = active_table.columnCount() - 1
            headers = [active_table.horizontalHeaderItem(c).text() for c in range(col_count)]
            writer.writerow(headers)
            for r in range(active_table.rowCount()):
                row_vals = [
                    active_table.item(r, c).text() if active_table.item(r, c) else ""
                    for c in range(col_count)
                ]
                writer.writerow(row_vals)

    def refresh_theme(self) -> None:
        """Re-render table entries, button icons, and badges with active theme colors."""
        pal = theme_manager.get_palette()
        text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
        accent = pal.get("ACCENT_PRIMARY", "#4F46E5")

        if hasattr(self, "refresh_btn"):
            self.refresh_btn.setIcon(get_icon("fa5s.sync-alt", text_sec, scale_factor=0.85))
        if hasattr(self, "practice_btn"):
            self.practice_btn.setIcon(get_icon("fa5s.dumbbell", accent, scale_factor=0.85))
        if hasattr(self, "export_btn"):
            self.export_btn.setIcon(get_icon("fa5s.download", "#FFFFFF", scale_factor=0.85))
        if hasattr(self, "insights_toggle_btn"):
            icon_name = "fa5s.chevron-up" if not self.insights_panel.isHidden() else "fa5s.chart-line"
            self.insights_toggle_btn.setIcon(get_icon(icon_name, accent, scale_factor=0.85))

        qpal = theme_manager.create_qpalette()
        self.corrections_table.setPalette(qpal)
        self.transcripts_table.setPalette(qpal)
        self.starred_table.setPalette(qpal)

        if hasattr(self, "stat_transcripts"):
            self.stat_transcripts.refresh_theme(pal)
        if hasattr(self, "stat_corrections"):
            self.stat_corrections.refresh_theme(pal)
        if hasattr(self, "stat_accuracy"):
            self.stat_accuracy.refresh_theme(pal)

        self._apply_filter()
