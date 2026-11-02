"""
L1 Transfer Friction Clustering Panel
=====================================
Visualizes recurring grammatical friction patterns typical for bilingual Egyptian
Arabic speakers (Preposition transfer, Verb Tense aspect, Copula/Article omission).
Strictly zero emojis.
"""

from __future__ import annotations

from typing import List, Tuple

from PySide6.QtCore import QRect, QSize, Qt
from PySide6.QtGui import QColor, QFont, QPainter, QPaintEvent
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QVBoxLayout,
    QWidget,
)

from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_ELEVATED,
    BG_SURFACE,
    BORDER_SUBTLE,
    FONT_MONO,
    FONT_UI,
    STATUS_AMBER,
    STATUS_EMERALD,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
)


class SparklineBarWidget(QWidget):
    """Compact 7-day sparkline bar chart."""

    def __init__(self, values: List[int], parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._values = values if values else [0] * 7
        self.setFixedSize(70, 24)

    def set_values(self, values: List[int]) -> None:
        self._values = values
        self.update()

    def paintEvent(self, event: QPaintEvent) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)

        max_val = max(self._values) if self._values and max(self._values) > 0 else 1
        bar_w = 6
        gap = 4
        h = self.height() - 4

        for i, val in enumerate(self._values[-7:]):
            x = i * (bar_w + gap) + 1
            bar_h = max(2, int((val / max_val) * (h - 2)))
            y = self.height() - bar_h - 2

            # Color gradient: earlier days darker, latest day highlighted
            if i == len(self._values[-7:]) - 1:
                painter.setBrush(QColor(STATUS_AMBER if val > 2 else STATUS_EMERALD))
            else:
                painter.setBrush(QColor("#334155"))

            painter.setPen(Qt.PenStyle.NoPen)
            painter.drawRoundedRect(QRect(x, y, bar_w, bar_h), 1, 1)

        painter.end()


class FrictionPatternRow(QFrame):
    """Individual friction pattern row with metadata, sparkline, and trend."""

    def __init__(
        self,
        title: str,
        arabic_root: str,
        example: str,
        sparkline_data: List[int],
        active_count: int,
        trend_pct: int,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.setStyleSheet(
            f"FrictionPatternRow {{ "
            f"  background-color: {BG_ELEVATED}; "
            f"  border: 1px solid {BORDER_SUBTLE}; "
            f"  border-radius: 6px; "
            f"  padding: 8px 12px; "
            f"}}"
        )
        self.active_count = active_count
        self._init_ui(title, arabic_root, example, sparkline_data, trend_pct)

    def _init_ui(
        self,
        title: str,
        arabic_root: str,
        example: str,
        sparkline_data: List[int],
        trend_pct: int,
    ) -> None:
        layout = QHBoxLayout(self)
        layout.setContentsMargins(10, 8, 10, 8)
        layout.setSpacing(12)

        # Left: Info Block
        info_col = QVBoxLayout()
        info_col.setSpacing(2)

        lbl_title = QLabel(title.upper())
        lbl_title.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 11px; font-weight: 700; font-family: {FONT_MONO};")
        info_col.addWidget(lbl_title)

        lbl_desc = QLabel(f"L1 Transfer: {arabic_root}")
        lbl_desc.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 10px; font-family: {FONT_UI};")
        info_col.addWidget(lbl_desc)

        lbl_ex = QLabel(f"Pattern: {example}")
        lbl_ex.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 9px; font-family: {FONT_MONO};")
        info_col.addWidget(lbl_ex)

        layout.addLayout(info_col, stretch=1)

        # Middle: 7-Day Sparkline
        spark_col = QVBoxLayout()
        spark_col.setSpacing(2)
        spark_col.setAlignment(Qt.AlignmentFlag.AlignCenter)

        lbl_spark_title = QLabel("7D FREQUENCY")
        lbl_spark_title.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 8px; font-weight: 700; font-family: {FONT_MONO};")
        spark_col.addWidget(lbl_spark_title, alignment=Qt.AlignmentFlag.AlignCenter)

        self.sparkline = SparklineBarWidget(sparkline_data, self)
        spark_col.addWidget(self.sparkline, alignment=Qt.AlignmentFlag.AlignCenter)
        layout.addLayout(spark_col)

        # Right: Count & Trend Badges
        stats_col = QVBoxLayout()
        stats_col.setSpacing(4)
        stats_col.setAlignment(Qt.AlignmentFlag.AlignRight)

        self.lbl_count = QLabel(f"{self.active_count} ACTIVE")
        self.lbl_count.setStyleSheet(
            f"color: {STATUS_AMBER if self.active_count > 0 else STATUS_EMERALD}; "
            f"font-size: 10px; font-weight: 700; font-family: {FONT_MONO}; "
            f"background-color: rgba(245, 158, 11, 0.12); border-radius: 4px; padding: 2px 6px;"
        )
        stats_col.addWidget(self.lbl_count, alignment=Qt.AlignmentFlag.AlignRight)

        sign = "-" if trend_pct <= 0 else "+"
        trend_color = STATUS_EMERALD if trend_pct <= 0 else STATUS_AMBER
        lbl_trend = QLabel(f"{sign}{abs(trend_pct)}% 7D TREND")
        lbl_trend.setStyleSheet(f"color: {trend_color}; font-size: 9px; font-weight: 700; font-family: {FONT_MONO};")
        stats_col.addWidget(lbl_trend, alignment=Qt.AlignmentFlag.AlignRight)

        layout.addLayout(stats_col)

    def increment_count(self) -> None:
        self.active_count += 1
        self.lbl_count.setText(f"{self.active_count} ACTIVE")
        self.lbl_count.setStyleSheet(
            f"color: {STATUS_AMBER}; font-size: 10px; font-weight: 700; font-family: {FONT_MONO}; "
            f"background-color: rgba(245, 158, 11, 0.12); border-radius: 4px; padding: 2px 6px;"
        )


class L1TransferPatternPanel(QFrame):
    """Panel grouping the top 3 active L1 Egyptian Arabic friction clusters."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("L1TransferPanel")
        self.setStyleSheet(
            f"QFrame#L1TransferPanel {{ "
            f"  background-color: {BG_SURFACE}; "
            f"  border: 1px solid {BORDER_SUBTLE}; "
            f"  border-radius: 10px; "
            f"  padding: 12px; "
            f"}}"
        )
        self._init_ui()

    def _init_ui(self) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(14, 12, 14, 12)
        layout.setSpacing(10)

        # Header
        header_row = QHBoxLayout()
        header_row.setSpacing(8)

        lbl_title = QLabel("TOP 3 ACTIVE FRICTION PATTERNS (L1 ARABIC INTERFERENCE)")
        lbl_title.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 11px; font-weight: 700; font-family: {FONT_MONO}; letter-spacing: 0.5px;")
        header_row.addWidget(lbl_title)

        header_row.addStretch()

        lbl_sub = QLabel("TRACKING 7-DAY ERADICATION RATE")
        lbl_sub.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 9px; font-weight: 700; font-family: {FONT_MONO};")
        header_row.addWidget(lbl_sub)

        layout.addLayout(header_row)

        # Pattern 1: Prepositions
        self.row_prep = FrictionPatternRow(
            title="Preposition Substitutions",
            arabic_root="Semantic transfer of 'مع' (with) or 'في' (in)",
            example="'married with' -> 'married to' | 'arrive to' -> 'arrive at'",
            sparkline_data=[8, 6, 7, 5, 4, 3, 2],
            active_count=2,
            trend_pct=-60,
            parent=self,
        )
        layout.addWidget(self.row_prep)

        # Pattern 2: Verb Tense & Aspect
        self.row_tense = FrictionPatternRow(
            title="Verb Tense & Aspect Transfer",
            arabic_root="Absence of distinct Present Perfect aspect in Egyptian colloquial",
            example="'I live here since 2 years' -> 'I have lived here for 2 years'",
            sparkline_data=[6, 5, 4, 4, 3, 3, 1],
            active_count=1,
            trend_pct=-75,
            parent=self,
        )
        layout.addWidget(self.row_tense)

        # Pattern 3: Copula & Article Omission
        self.row_copula = FrictionPatternRow(
            title="Copula & Auxiliary Omission",
            arabic_root="Nominal clauses (جملة اسمية) without auxiliary verb 'to be'",
            example="'he doctor' -> 'he is a doctor' | 'information is' vs plural",
            sparkline_data=[5, 4, 4, 3, 2, 2, 1],
            active_count=1,
            trend_pct=-80,
            parent=self,
        )
        layout.addWidget(self.row_copula)

    def record_coaching_category(self, category_rule: str) -> None:
        """Route incoming mistake category to corresponding friction row."""
        rule_lower = category_rule.lower()
        if "prep" in rule_lower or "in " in rule_lower or "with" in rule_lower:
            self.row_prep.increment_count()
        elif "tense" in rule_lower or "verb" in rule_lower or "aspect" in rule_lower:
            self.row_tense.increment_count()
        elif "copula" in rule_lower or "be" in rule_lower or "article" in rule_lower or "noun" in rule_lower:
            self.row_copula.increment_count()
