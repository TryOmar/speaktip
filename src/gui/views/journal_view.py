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

from PySide6.QtCore import Qt, QTimer
from PySide6.QtGui import QColor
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
    QPushButton,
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
        self.resize(680, 500)
        self.setModal(True)

        self.logs_dir = logs_dir
        self.writer = JournalWriter(logs_dir=self.logs_dir)
        self._all_mistakes = mistakes or []
        self._filter_unmastered: bool = False
        self._active_mistakes: List[Dict[str, Any]] = []
        self._current_index: int = 0
        self._is_revealed: bool = False

        self._init_ui()
        self._refresh_active_list()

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
        title_lbl.setStyleSheet("font-weight: 700; font-size: 13px;")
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

        # Status & Category Meta Row
        meta_row = QHBoxLayout()
        meta_row.setSpacing(10)

        self.lbl_card_counter = QLabel("CARD 0 OF 0")
        self.lbl_card_counter.setObjectName("MutedText")
        self.lbl_card_counter.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px; font-weight: 700;")
        meta_row.addWidget(self.lbl_card_counter)

        self.pill_category = QLabel("[CATEGORY]")
        self.pill_category.setStyleSheet(
            f"background-color: rgba(245, 158, 11, 0.16); color: {STATUS_PAUSED}; "
            f"border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 4px; "
            f"padding: 2px 6px; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;"
        )
        meta_row.addWidget(self.pill_category)

        self.lbl_mastered_status = QLabel("[TO PRACTICE]")
        self.lbl_mastered_status.setStyleSheet(
            f"color: {TEXT_MUTED}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;"
        )
        meta_row.addWidget(self.lbl_mastered_status)

        meta_row.addStretch()
        card_layout.addLayout(meta_row)

        # Prompt Box (Original Utterance)
        prompt_box = QVBoxLayout()
        prompt_box.setSpacing(4)

        lbl_prompt_title = QLabel("ORIGINAL UTTERANCE (SPOT THE MISTAKE):")
        lbl_prompt_title.setObjectName("SectionHeader")
        lbl_prompt_title.setStyleSheet("font-size: 11px;")
        prompt_box.addWidget(lbl_prompt_title)

        self.lbl_original_sentence = QLabel("")
        self.lbl_original_sentence.setWordWrap(True)
        self.lbl_original_sentence.setStyleSheet(
            f"font-size: 15px; font-weight: 600; color: {STATUS_ERROR}; line-height: 22px;"
        )
        prompt_box.addWidget(self.lbl_original_sentence)
        card_layout.addLayout(prompt_box)

        # Action: Reveal Button
        self.btn_reveal = QPushButton("REVEAL RECOMMENDED CORRECTION")
        self.btn_reveal.setObjectName("PrimaryButton")
        self.btn_reveal.setFixedHeight(34)
        self.btn_reveal.setIcon(get_icon("fa5s.eye", "#FFFFFF"))
        self.btn_reveal.clicked.connect(self._reveal_correction)
        card_layout.addWidget(self.btn_reveal)

        # Solution Drawer Frame
        self.solution_frame = QFrame()
        self.solution_frame.setObjectName("CoachDrawer")
        sol_layout = QVBoxLayout(self.solution_frame)
        sol_layout.setContentsMargins(14, 12, 14, 12)
        sol_layout.setSpacing(8)

        lbl_corr_title = QLabel("RECOMMENDED CORRECTION:")
        lbl_corr_title.setObjectName("SectionHeader")
        lbl_corr_title.setStyleSheet("font-size: 10px;")
        sol_layout.addWidget(lbl_corr_title)

        self.lbl_corrected = QLabel("")
        self.lbl_corrected.setWordWrap(True)
        self.lbl_corrected.setStyleSheet(
            f"font-size: 14px; font-weight: 700; color: {STATUS_ACTIVE};"
        )
        sol_layout.addWidget(self.lbl_corrected)

        lbl_nat_title = QLabel("BETTER NATIVE ALTERNATIVE:")
        lbl_nat_title.setObjectName("SectionHeader")
        lbl_nat_title.setStyleSheet("font-size: 10px;")
        sol_layout.addWidget(lbl_nat_title)

        self.lbl_native = QLabel("")
        self.lbl_native.setWordWrap(True)
        self.lbl_native.setStyleSheet(
            f"font-size: 13px; font-weight: 600; color: {ACCENT_PRIMARY};"
        )
        sol_layout.addWidget(self.lbl_native)

        lbl_rule_title = QLabel("GRAMMAR RULE / REASON:")
        lbl_rule_title.setObjectName("SectionHeader")
        lbl_rule_title.setStyleSheet("font-size: 10px;")
        sol_layout.addWidget(lbl_rule_title)

        self.lbl_rule = QLabel("")
        self.lbl_rule.setWordWrap(True)
        self.lbl_rule.setObjectName("SecondaryText")
        self.lbl_rule.setStyleSheet(f"font-size: 12px; color: {TEXT_SECONDARY};")
        sol_layout.addWidget(self.lbl_rule)

        self.solution_frame.hide()
        card_layout.addWidget(self.solution_frame)

        layout.addWidget(self.card_frame, stretch=1)

        # ── 3. Bottom Card Controls ──
        ctrl_bar = QFrame()
        ctrl_bar.setObjectName("TimelineRowCard")
        c_layout = QHBoxLayout(ctrl_bar)
        c_layout.setContentsMargins(14, 8, 14, 8)
        c_layout.setSpacing(12)

        self.btn_prev = QPushButton("PREVIOUS")
        self.btn_prev.setObjectName("SecondaryButton")
        self.btn_prev.setFixedHeight(32)
        self.btn_prev.setIcon(get_icon("fa5s.chevron-left", TEXT_SECONDARY))
        self.btn_prev.clicked.connect(self._prev_card)
        c_layout.addWidget(self.btn_prev)

        c_layout.addStretch()

        self.btn_master = QPushButton("MARK AS MASTERED")
        self.btn_master.setObjectName("SecondaryButton")
        self.btn_master.setFixedHeight(32)
        self.btn_master.setIcon(get_icon("fa5s.check-circle", STATUS_ACTIVE))
        self.btn_master.clicked.connect(self._toggle_mastered)
        c_layout.addWidget(self.btn_master)

        c_layout.addStretch()

        self.btn_next = QPushButton("NEXT")
        self.btn_next.setObjectName("SecondaryButton")
        self.btn_next.setFixedHeight(32)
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
            self.lbl_mastered_status.setText("")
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
        if mastered:
            self.lbl_mastered_status.setText("[MASTERED]")
            self.lbl_mastered_status.setStyleSheet(
                f"color: {STATUS_ACTIVE}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;"
            )
            self.btn_master.setText("UNMARK MASTERED")
            self.btn_master.setIcon(get_icon("fa5s.undo", TEXT_MUTED))
        else:
            self.lbl_mastered_status.setText("[TO PRACTICE]")
            self.lbl_mastered_status.setStyleSheet(
                f"color: {TEXT_MUTED}; font-family: {FONT_MONO}; font-size: 10px; font-weight: 700;"
            )
            self.btn_master.setText("MARK AS MASTERED")
            self.btn_master.setIcon(get_icon("fa5s.check-circle", STATUS_ACTIVE))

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

        # Date Dropdown
        date_lbl = QLabel("SELECT JOURNAL DATE:")
        date_lbl.setObjectName("SectionHeader")
        top_layout.addWidget(date_lbl)

        self.date_combo = QComboBox()
        self.date_combo.setMinimumWidth(160)
        self.date_combo.setFixedHeight(32)
        self.date_combo.currentTextChanged.connect(self._on_date_changed)
        top_layout.addWidget(self.date_combo)

        # Refresh Button
        self.refresh_btn = QPushButton("REFRESH")
        self.refresh_btn.setObjectName("SecondaryButton")
        self.refresh_btn.setFixedHeight(32)
        self.refresh_btn.setIcon(get_icon("fa5s.sync-alt", TEXT_SECONDARY))
        self.refresh_btn.clicked.connect(self.refresh_log_files)
        top_layout.addWidget(self.refresh_btn)

        # Search Bar
        top_layout.addSpacing(12)
        self.search_input = QLineEdit()
        self.search_input.setObjectName("SearchInput")
        self.search_input.setFixedHeight(32)
        self.search_input.setPlaceholderText("Filter records by keyword, phrase, or category...")
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(150)
        self._search_timer.timeout.connect(self._apply_filter)
        self.search_input.textChanged.connect(lambda: self._search_timer.start())
        top_layout.addWidget(self.search_input, stretch=1)

        # Practice Past Mistakes (Quick Drill) Button
        self.practice_btn = QPushButton("PRACTICE PAST MISTAKES")
        self.practice_btn.setObjectName("SecondaryButton")
        self.practice_btn.setFixedHeight(32)
        self.practice_btn.setIcon(get_icon("fa5s.dumbbell", ACCENT_PRIMARY))
        self.practice_btn.clicked.connect(self._open_practice_dialog)
        top_layout.addWidget(self.practice_btn)

        # Export Button
        self.export_btn = QPushButton("EXPORT CSV")
        self.export_btn.setObjectName("PrimaryButton")
        self.export_btn.setFixedHeight(32)
        self.export_btn.setIcon(get_icon("fa5s.file-export", "#FFFFFF"))
        self.export_btn.clicked.connect(self._export_to_csv)
        top_layout.addWidget(self.export_btn)

        layout.addWidget(top_bar)

        # ── 2. Accurate KPI Stats Bar ──
        self.stats_bar = QFrame()
        self.stats_bar.setObjectName("TimelineRowCard")
        stats_layout = QHBoxLayout(self.stats_bar)
        stats_layout.setContentsMargins(16, 10, 16, 10)
        stats_layout.setSpacing(28)

        self.stat_transcripts = QLabel("TOTAL UTTERANCES: 0")
        self.stat_transcripts.setObjectName("MutedText")
        self.stat_transcripts.setStyleSheet("font-weight: 700; font-size: 11px;")
        stats_layout.addWidget(self.stat_transcripts)

        self.stat_corrections = QLabel("CORRECTIONS RECORDED: 0")
        self.stat_corrections.setStyleSheet(f"color: {STATUS_ERROR}; font-weight: 700; font-size: 11px;")
        stats_layout.addWidget(self.stat_corrections)

        self.stat_accuracy = QLabel("FLUENCY ACCURACY: 100.0%")
        self.stat_accuracy.setStyleSheet(f"color: {STATUS_ACTIVE}; font-weight: 700; font-size: 11px;")
        stats_layout.addWidget(self.stat_accuracy)

        stats_layout.addStretch()

        # Collapsible Insights Toggle Button
        self.insights_toggle_btn = QPushButton("[-] MY WEAK SPOTS & INSIGHTS")
        self.insights_toggle_btn.setObjectName("SecondaryButton")
        self.insights_toggle_btn.setFixedHeight(26)
        self.insights_toggle_btn.setIcon(get_icon("fa5s.chart-line", ACCENT_PRIMARY))
        self.insights_toggle_btn.clicked.connect(self._toggle_insights_panel)
        stats_layout.addWidget(self.insights_toggle_btn)

        layout.addWidget(self.stats_bar)

        # ── 2b. 'My Weak Spots & Insights' Summary Section ──
        self.insights_panel = QFrame()
        self.insights_panel.setObjectName("TimelineRowCard")
        ins_layout = QHBoxLayout(self.insights_panel)
        ins_layout.setContentsMargins(16, 12, 16, 12)
        ins_layout.setSpacing(20)

        # Card 1: Top Recurring Mistake Categories
        card_cats = QFrame()
        c1_layout = QVBoxLayout(card_cats)
        c1_layout.setContentsMargins(0, 0, 0, 0)
        c1_layout.setSpacing(6)

        c1_hdr = QLabel("TOP RECURRING MISTAKE CATEGORIES")
        c1_hdr.setObjectName("SectionHeader")
        c1_hdr.setStyleSheet("font-size: 11px; font-weight: 700;")
        c1_layout.addWidget(c1_hdr)

        self.lbl_top_categories = QLabel("No mistake categories recorded yet.")
        self.lbl_top_categories.setWordWrap(True)
        self.lbl_top_categories.setObjectName("SecondaryText")
        self.lbl_top_categories.setStyleSheet(f"font-size: 12px; font-family: {FONT_MONO};")
        c1_layout.addWidget(self.lbl_top_categories)
        c1_layout.addStretch()
        ins_layout.addWidget(card_cats, stretch=1)

        # Card 2: Frequently Misused Phrases
        card_phrases = QFrame()
        c2_layout = QVBoxLayout(card_phrases)
        c2_layout.setContentsMargins(0, 0, 0, 0)
        c2_layout.setSpacing(6)

        c2_hdr = QLabel("FREQUENTLY MISUSED PHRASES")
        c2_hdr.setObjectName("SectionHeader")
        c2_hdr.setStyleSheet("font-size: 11px; font-weight: 700;")
        c2_layout.addWidget(c2_hdr)

        self.lbl_misused_phrases = QLabel("No recurring phrasing mistakes detected.")
        self.lbl_misused_phrases.setWordWrap(True)
        self.lbl_misused_phrases.setObjectName("SecondaryText")
        self.lbl_misused_phrases.setStyleSheet(f"font-size: 12px; font-family: {FONT_MONO};")
        c2_layout.addWidget(self.lbl_misused_phrases)
        c2_layout.addStretch()
        ins_layout.addWidget(card_phrases, stretch=1)

        # Card 3: Accuracy Trendline Comparison
        card_trends = QFrame()
        c3_layout = QVBoxLayout(card_trends)
        c3_layout.setContentsMargins(0, 0, 0, 0)
        c3_layout.setSpacing(6)

        c3_hdr = QLabel("ACCURACY & HISTORICAL TRENDLINES")
        c3_hdr.setObjectName("SectionHeader")
        c3_hdr.setStyleSheet("font-size: 11px; font-weight: 700;")
        c3_layout.addWidget(c3_hdr)

        self.lbl_trend_summary = QLabel("Current: 100.0% | Prior: 100.0% (Stable)")
        self.lbl_trend_summary.setWordWrap(True)
        self.lbl_trend_summary.setStyleSheet(
            f"font-size: 12px; font-family: {FONT_MONO}; font-weight: 600; color: {STATUS_ACTIVE};"
        )
        c3_layout.addWidget(self.lbl_trend_summary)

        self.lbl_trend_sparkline = QLabel("History: [Today: 100.0%]")
        self.lbl_trend_sparkline.setWordWrap(True)
        self.lbl_trend_sparkline.setObjectName("MutedText")
        self.lbl_trend_sparkline.setStyleSheet(f"font-size: 11px; font-family: {FONT_MONO};")
        c3_layout.addWidget(self.lbl_trend_sparkline)
        c3_layout.addStretch()
        ins_layout.addWidget(card_trends, stretch=1)

        layout.addWidget(self.insights_panel)

        # ── 2c. Quick Filter Pills ──
        filter_pills_row = QHBoxLayout()
        filter_pills_row.setSpacing(6)

        pills_lbl = QLabel("FILTER CATEGORY:")
        pills_lbl.setObjectName("SectionHeader")
        filter_pills_row.addWidget(pills_lbl)

        self._filter_pills: Dict[str, QPushButton] = {}
        category_pills = [
            "ALL",
            "VERB TENSE",
            "PREPOSITIONS",
            "ARTICLES",
            "VOCABULARY",
            "SYNTAX",
            "FLUENCY",
            "STARRED",
        ]
        for pill_name in category_pills:
            p_btn = QPushButton(f"[{pill_name}]")
            p_btn.setObjectName("SecondaryButton")
            p_btn.setCheckable(True)
            p_btn.setChecked(pill_name == "ALL")
            p_btn.setFixedHeight(26)
            p_btn.setStyleSheet("font-size: 10px; font-weight: 700; padding: 2px 8px;")
            p_btn.clicked.connect(lambda checked, name=pill_name: self._set_filter_pill(name))
            filter_pills_row.addWidget(p_btn)
            self._filter_pills[pill_name] = p_btn

        # Compatibility alias
        self._filter_pills["GRAMMAR"] = self._filter_pills["ALL"]

        filter_pills_row.addStretch()
        layout.addLayout(filter_pills_row)

        # ── 3. Tabs: Corrections vs Transcripts vs Starred ──
        self.tab_widget = QTabWidget()

        # Tab 1: Corrections Table (Col 5 is interactive Star action)
        self.corrections_table = self._build_table([
            ("TIME", 85),
            ("ORIGINAL UTTERANCE", 240),
            ("RECOMMENDED CORRECTION", 240),
            ("NATIVE UPGRADE", 200),
            ("GRAMMAR RULE / REASON", 240),
            ("STAR", 60),
        ])
        self.corrections_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.corrections_table.customContextMenuRequested.connect(self._show_corrections_menu)
        self.tab_widget.addTab(self.corrections_table, "COACHING CORRECTIONS")

        # Tab 2: Chronological Transcripts Table (Col 5 is interactive Star action)
        self.transcripts_table = self._build_table([
            ("TIME", 85),
            ("LANGUAGE", 90),
            ("CONFIDENCE", 100),
            ("LATENCY (MS)", 110),
            ("UTTERANCE", 450),
            ("STAR", 60),
        ])
        self.transcripts_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.transcripts_table.customContextMenuRequested.connect(self._show_transcripts_menu)
        self.tab_widget.addTab(self.transcripts_table, "RAW TRANSCRIPTS")

        # Tab 3: Starred Bookmarks Table (Col 4 is interactive Unstar action)
        self.starred_table = self._build_table([
            ("TIME", 140),
            ("LANGUAGE", 90),
            ("SAVED UTTERANCE", 450),
            ("AI STATUS", 120),
            ("ACTION", 85),
        ])
        self.starred_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.starred_table.customContextMenuRequested.connect(self._show_starred_menu)
        self.tab_widget.addTab(self.starred_table, "STARRED BOOKMARKS")

        layout.addWidget(self.tab_widget, stretch=1)

    def _build_table(self, columns: List[Tuple[str, int]]) -> QTableWidget:
        table = QTableWidget()
        table.setPalette(theme_manager.create_qpalette())
        table.setColumnCount(len(columns))
        table.setHorizontalHeaderLabels([col[0] for col in columns])
        table.verticalHeader().setVisible(False)
        table.setAlternatingRowColors(True)
        table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        table.setShowGrid(True)
        table.setWordWrap(True)

        header = table.horizontalHeader()
        header.setHighlightSections(False)
        for idx, (_, width) in enumerate(columns):
            if idx == len(columns) - 2:  # Main text column stretches
                header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Stretch)
            else:
                table.setColumnWidth(idx, width)

        return table

    def _toggle_insights_panel(self) -> None:
        """Toggle visibility of My Weak Spots & Insights panel."""
        if self.insights_panel.isHidden():
            self.insights_panel.show()
            self.insights_toggle_btn.setText("[-] MY WEAK SPOTS & INSIGHTS")
        else:
            self.insights_panel.hide()
            self.insights_toggle_btn.setText("[+] MY WEAK SPOTS & INSIGHTS")

    def refresh_log_files(self) -> None:
        """Scan logs/ for daily markdown files and update date dropdown."""
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        files = sorted(self.logs_dir.glob("english_learning_log_*.md"), reverse=True)

        current_selection = self.date_combo.currentText()
        self.date_combo.blockSignals(True)
        self.date_combo.clear()

        dates = []
        pattern = re.compile(r"english_learning_log_(\d{4}-\d{2}-\d{2})\.md")
        for f in files:
            m = pattern.match(f.name)
            if m:
                dates.append(m.group(1))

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
        self._active_filter_pill = name
        for pill_name, btn in self._filter_pills.items():
            btn.setChecked(pill_name == name)

        if name == "STARRED":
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
        err_color = QColor(pal.get("STATUS_ERROR", "#EF4444"))
        active_color = QColor(pal.get("STATUS_ACTIVE", "#10B981"))
        accent_color = QColor(pal.get("ACCENT_PRIMARY", "#4F46E5"))
        text_primary = QColor(pal.get("TEXT_PRIMARY", "#0F172A" if theme_manager.current_mode == "light" else "#F8FAFC"))
        text_secondary = QColor(pal.get("TEXT_SECONDARY", "#475569" if theme_manager.current_mode == "light" else "#94A3B8"))

        # Category pill filtering for Corrections
        pill = self._active_filter_pill.upper()

        filtered_corrections = []
        for row in self._corrections_data:
            # Match search query
            if query and not any(query in col.lower() for col in row):
                continue

            # Match pill category
            if pill not in ("ALL", "GRAMMAR", "STARRED"):
                cat = classify_mistake_category(row[1], row[2], row[4])
                # Check category match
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

        # Update Corrections Table
        self.corrections_table.setRowCount(0)
        self.corrections_table.setRowCount(len(filtered_corrections))
        for row_idx, data in enumerate(filtered_corrections):
            for col_idx, text in enumerate(data):
                item = QTableWidgetItem(text)
                if col_idx == 0:  # Time
                    item.setForeground(text_secondary)
                elif col_idx == 1:  # Original
                    item.setForeground(err_color)
                elif col_idx == 2:  # Corrected
                    item.setForeground(active_color)
                elif col_idx == 3:  # Native
                    item.setForeground(accent_color)
                elif col_idx == 4:  # Rule / Reason
                    item.setForeground(text_primary)
                self.corrections_table.setItem(row_idx, col_idx, item)

            # Interactive Star toggle in Col 5
            orig_text = data[1] if len(data) > 1 else ""
            is_st = self._writer.is_starred(orig_text)
            star_btn = QPushButton()
            star_btn.setFixedSize(26, 26)
            star_btn.setStyleSheet(
                "QPushButton { background: transparent; border: none; border-radius: 4px; padding: 2px; } "
                "QPushButton:hover { background-color: rgba(255, 255, 255, 0.08); }"
            )
            star_btn.setIcon(
                get_icon("fa5s.star", "#F59E0B", scale_factor=0.85) if is_st
                else get_icon("fa5r.star", TEXT_MUTED, scale_factor=0.85)
            )
            star_btn.clicked.connect(lambda ch, row_data=data: self._toggle_star_correction(row_data))
            self.corrections_table.setCellWidget(row_idx, 5, star_btn)

        # Update Transcripts Table
        self.transcripts_table.setRowCount(0)
        filtered_transcripts = [
            row for row in self._transcripts_data
            if not query or any(query in col.lower() for col in row)
        ]
        self.transcripts_table.setRowCount(len(filtered_transcripts))
        for row_idx, data in enumerate(filtered_transcripts):
            for col_idx, text in enumerate(data):
                item = QTableWidgetItem(text)
                if col_idx == 0:  # Time
                    item.setForeground(text_secondary)
                elif col_idx == 1:  # Lang
                    item.setForeground(accent_color)
                elif col_idx == 2:  # Latency
                    item.setForeground(active_color)
                elif col_idx == 3:  # Words
                    item.setForeground(text_secondary)
                elif col_idx == 4:  # Text
                    item.setForeground(text_primary)
                self.transcripts_table.setItem(row_idx, col_idx, item)

            # Interactive Star toggle in Col 5
            t_text = data[4] if len(data) > 4 else ""
            is_st = self._writer.is_starred(t_text)
            star_btn = QPushButton()
            star_btn.setFixedSize(26, 26)
            star_btn.setStyleSheet(
                "QPushButton { background: transparent; border: none; border-radius: 4px; padding: 2px; } "
                "QPushButton:hover { background-color: rgba(255, 255, 255, 0.08); }"
            )
            star_btn.setIcon(
                get_icon("fa5s.star", "#F59E0B", scale_factor=0.85) if is_st
                else get_icon("fa5r.star", TEXT_MUTED, scale_factor=0.85)
            )
            star_btn.clicked.connect(lambda ch, row_data=data: self._toggle_star_transcript(row_data))
            self.transcripts_table.setCellWidget(row_idx, 5, star_btn)

        # Update Starred Table (Guaranteed clean deduplication)
        self.starred_table.setRowCount(0)
        filtered_starred = [
            s for s in self._starred_data
            if not query or query in s.get("text", "").lower()
        ]
        self.starred_table.setRowCount(len(filtered_starred))
        for row_idx, s in enumerate(filtered_starred):
            item_time = QTableWidgetItem(str(s.get("time", "")))
            item_time.setForeground(text_secondary)
            self.starred_table.setItem(row_idx, 0, item_time)

            item_lang = QTableWidgetItem(str(s.get("language", "en")).upper())
            item_lang.setForeground(accent_color)
            self.starred_table.setItem(row_idx, 1, item_lang)

            item_text = QTableWidgetItem(str(s.get("text", "")))
            item_text.setForeground(text_primary)
            self.starred_table.setItem(row_idx, 2, item_text)

            status_str = "MASTERED" if s.get("mastered") else str(s.get("status", "STARRED"))
            item_status = QTableWidgetItem(status_str)
            item_status.setForeground(active_color if s.get("mastered") else QColor("#F59E0B"))
            self.starred_table.setItem(row_idx, 3, item_status)

            # Action: Remove / Unstar Button
            unstar_btn = QPushButton("UNSTAR")
            unstar_btn.setObjectName("SecondaryButton")
            unstar_btn.setFixedHeight(24)
            unstar_btn.setStyleSheet("font-size: 10px; font-weight: 700; padding: 1px 6px;")
            unstar_btn.setIcon(get_icon("fa5s.trash-alt", STATUS_ERROR, scale_factor=0.8))
            unstar_btn.clicked.connect(lambda ch, s_item=s: self._remove_from_starred(s_item.get("text", "")))
            self.starred_table.setCellWidget(row_idx, 4, unstar_btn)

        # Update Accurate KPI Stats Bar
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
        self.transcripts_table.resizeRowsToContents()
        self.starred_table.resizeRowsToContents()

    def _update_insights(self) -> None:
        """Compute and display My Weak Spots & Insights panel."""
        # 1. Categorize current and starred mistakes
        all_mistakes: List[Tuple[str, str, str]] = []
        for r in self._corrections_data:
            all_mistakes.append((r[1], r[2], r[4]))
        for s in self._starred_data:
            if s.get("corrected"):
                all_mistakes.append((s.get("text", ""), s.get("corrected", ""), s.get("reason", "")))

        categories = [
            classify_mistake_category(orig, corr, rsn)
            for orig, corr, rsn in all_mistakes
        ]
        cat_counts = Counter(categories)
        total_m = len(categories)

        if total_m > 0:
            lines = []
            for rank, (cat, count) in enumerate(cat_counts.most_common(3), start=1):
                pct = (count / total_m) * 100
                lines.append(f"{rank}. {cat}: {count} ({pct:.0f}%)")
            self.lbl_top_categories.setText("\n".join(lines))
        else:
            self.lbl_top_categories.setText("No mistake categories recorded yet.")

        # 2. Frequently Misused Phrases
        phrases = [(orig.strip(), corr.strip()) for orig, corr, _ in all_mistakes if orig.strip()]
        phrase_counts = Counter(phrases)
        if phrase_counts:
            p_lines = []
            for (orig, corr), count in phrase_counts.most_common(2):
                p_lines.append(f'"{orig}" -> "{corr}" ({count}x)')
            self.lbl_misused_phrases.setText("\n".join(p_lines))
        else:
            self.lbl_misused_phrases.setText("No recurring phrasing mistakes detected.")

        # 3. Accuracy Trendline Comparison across daily logs
        current_t = len(self._transcripts_data)
        current_c = len(self._corrections_data)
        curr_acc = 100.0 if current_t == 0 else max(0.0, 100.0 * (1.0 - (current_c / current_t)))

        # Scan previous journals for historical trend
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
            self.lbl_trend_summary.setText(
                f"Today: {curr_acc:.1f}% | Prior: {prev_acc:.1f}% ({diff_sign}{diff:.1f}% {status_text})"
            )
            spark_parts = [f"[{d[-5:]}: {a:.0f}%]" for d, a in reversed(hist_accuracies[:3])]
            self.lbl_trend_sparkline.setText("Trend: " + " -> ".join(spark_parts))
        else:
            self.lbl_trend_summary.setText(f"Session Accuracy: {curr_acc:.1f}% (Baseline Established)")
            self.lbl_trend_sparkline.setText("History: Initial benchmark logged.")

    def _open_practice_dialog(self) -> None:
        """Launch interactive Flashcard Quick Drill practice dialog."""
        # Collate mistakes from both current session and starred bookmarks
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
        """Re-render table entries and badges with active theme colors."""
        pal = theme_manager.create_qpalette()
        self.corrections_table.setPalette(pal)
        self.transcripts_table.setPalette(pal)
        self.starred_table.setPalette(pal)
        self._apply_filter()
