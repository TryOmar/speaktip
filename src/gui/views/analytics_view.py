"""
Analytics View — Real-Time Hardware & Inference Telemetry
==========================================================
Displays live GPU VRAM, CPU load, STT latency, and fluency accuracy
with dynamic scrolling visual charts powered by pyqtgraph.
Wrapped in a smooth vertical scroll area with zero emoji clutter.
"""

from __future__ import annotations

from collections import deque
from typing import Deque

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QProgressBar,
    QScrollArea,
    QVBoxLayout,
    QWidget,
)
import pyqtgraph as pg

from src.contracts import CoachFeedback, SystemTelemetry, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    FONT_MONO,
    STATUS_ACTIVE,
    STATUS_PAUSED,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    theme_manager,
)
from src.gui.widgets.metric_card import MetricCard


class AnalyticsView(QWidget):
    """View 3: Hardware telemetry and live performance analytics."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("AnalyticsView")

        # Buffer for plotting (last 60 samples)
        self._max_samples = 60
        self._latency_history: Deque[float] = deque(maxlen=self._max_samples)
        self._vram_history: Deque[float] = deque(maxlen=self._max_samples)
        self._cpu_history: Deque[float] = deque(maxlen=self._max_samples)

        self._count_en: int = 0
        self._count_ar: int = 0
        self._category_counts: dict[str, int] = {
            "Grammar": 0,
            "Word Choice": 0,
            "Preposition": 0,
            "Other": 0,
        }

        self._init_ui()
        self._connect_signals()

    def _init_ui(self) -> None:
        root_layout = QVBoxLayout(self)
        root_layout.setContentsMargins(0, 0, 0, 0)
        root_layout.setSpacing(0)

        # ── Vertical Scroll Area (Full view is reliably scrollable) ──
        self.scroll_area = QScrollArea(self)
        self.scroll_area.setWidgetResizable(True)
        self.scroll_area.setFrameShape(QFrame.Shape.NoFrame)
        self.scroll_area.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.scroll_area.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)

        content = QWidget()
        content.setObjectName("ScrollViewport")
        layout = QVBoxLayout(content)
        layout.setContentsMargins(28, 20, 28, 20)
        layout.setSpacing(14)

        # ── Row 1: 4 Crisp Metric Cards in a Grid/HBox (Height ~96px) ──
        cards_layout = QHBoxLayout()
        cards_layout.setSpacing(12)

        self.card_vram = MetricCard(
            title="RTX 5060 VRAM",
            initial_value="0.00",
            unit="/ 8.15 GB",
            icon_name="fa5s.microchip",
            icon_color=ACCENT_PRIMARY,
        )
        self.card_vram.setFixedHeight(96)
        cards_layout.addWidget(self.card_vram)

        self.card_cpu = MetricCard(
            title="HOST CPU LOAD",
            initial_value="0.0",
            unit="%",
            icon_name="fa5s.server",
            icon_color=STATUS_PAUSED,
        )
        self.card_cpu.setFixedHeight(96)
        cards_layout.addWidget(self.card_cpu)

        self.card_latency = MetricCard(
            title="AVG STT LATENCY",
            initial_value="--",
            unit="ms",
            icon_name="fa5s.bolt",
            icon_color=STATUS_ACTIVE,
        )
        self.card_latency.setFixedHeight(96)
        cards_layout.addWidget(self.card_latency)

        self.card_accuracy = MetricCard(
            title="SESSION ACCURACY",
            initial_value="100.0",
            unit="%",
            icon_name="fa5s.check-circle",
            icon_color="#8B5CF6",
        )
        self.card_accuracy.setFixedHeight(96)
        cards_layout.addWidget(self.card_accuracy)

        layout.addLayout(cards_layout)

        # ── Row 2: Language Ratio Bar & Category Summary (64px) ──
        ratio_card = QFrame()
        ratio_card.setObjectName("TimelineRowCard")
        ratio_card.setFixedHeight(64)
        rc_layout = QHBoxLayout(ratio_card)
        rc_layout.setContentsMargins(16, 10, 16, 10)
        rc_layout.setSpacing(16)

        self.lang_ratio_lbl = QLabel("BILINGUAL RATIO: 100% EN / 0% AR")
        self.lang_ratio_lbl.setObjectName("SectionHeader")
        rc_layout.addWidget(self.lang_ratio_lbl)

        self.lang_ratio_bar = QProgressBar()
        self.lang_ratio_bar.setRange(0, 100)
        self.lang_ratio_bar.setValue(100)
        self.lang_ratio_bar.setTextVisible(False)
        self.lang_ratio_bar.setFixedHeight(8)
        rc_layout.addWidget(self.lang_ratio_bar, stretch=1)

        self.category_breakdown_lbl = QLabel("MISTAKES: 0 Grammar | 0 Word Choice | 0 Prep | 0 Other")
        self.category_breakdown_lbl.setObjectName("SecondaryText")
        self.category_breakdown_lbl.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 11px;")
        rc_layout.addWidget(self.category_breakdown_lbl)

        layout.addWidget(ratio_card)

        # ── Row 3: Live STT Latency Chart Card ──
        pg.setConfigOptions(antialias=True)
        pal = theme_manager.get_palette()
        chart_bg = pal.get("BG_CARD", "#131B2E")
        text_col = pal.get("TEXT_SECONDARY", "#94A3B8")

        card_lat = QFrame()
        card_lat.setObjectName("TimelineRowCard")
        card_lat.setMinimumHeight(220)
        clat_layout = QVBoxLayout(card_lat)
        clat_layout.setContentsMargins(16, 12, 16, 12)
        clat_layout.setSpacing(8)

        lbl_lat_title = QLabel("STT INFERENCE LATENCY STREAM (MILLISECONDS)")
        lbl_lat_title.setObjectName("SectionHeader")
        clat_layout.addWidget(lbl_lat_title)

        self.plot_latency = pg.PlotWidget()
        self.plot_latency.setBackground(chart_bg)
        self.plot_latency.showGrid(x=True, y=True, alpha=0.15)
        self.plot_latency.setLabel("left", "Latency", units="ms", color=text_col)
        self.plot_latency.setLabel("bottom", "Recent Utterances", color=text_col)
        self.curve_latency = self.plot_latency.plot(
            pen=pg.mkPen(color=ACCENT_PRIMARY, width=2),
            brush=pg.mkBrush(color=(79, 70, 229, 45)),
            fillLevel=0.0,
        )
        clat_layout.addWidget(self.plot_latency)
        layout.addWidget(card_lat)

        # ── Row 4: Live GPU VRAM & CPU Utilization Chart Card ──
        card_hw = QFrame()
        card_hw.setObjectName("TimelineRowCard")
        card_hw.setMinimumHeight(220)
        chw_layout = QVBoxLayout(card_hw)
        chw_layout.setContentsMargins(16, 12, 16, 12)
        chw_layout.setSpacing(8)

        lbl_hw_title = QLabel("GPU VRAM ALLOCATION (GB) & HOST CPU UTILIZATION (%)")
        lbl_hw_title.setObjectName("SectionHeader")
        chw_layout.addWidget(lbl_hw_title)

        self.plot_hardware = pg.PlotWidget()
        self.plot_hardware.setBackground(chart_bg)
        self.plot_hardware.showGrid(x=True, y=True, alpha=0.15)
        self.plot_hardware.setLabel("left", "Utilization", color=text_col)
        self.plot_hardware.setLabel("bottom", "Telemetry Timeline", color=text_col)
        self.legend_hw = self.plot_hardware.addLegend(offset=(10, 10))

        self.curve_vram = self.plot_hardware.plot(
            pen=pg.mkPen(color=STATUS_ACTIVE, width=2),
            name="VRAM (GB)",
        )
        self.curve_cpu = self.plot_hardware.plot(
            pen=pg.mkPen(color=STATUS_PAUSED, width=2, style=Qt.PenStyle.DashLine),
            name="CPU (%)",
        )
        chw_layout.addWidget(self.plot_hardware)
        layout.addWidget(card_hw)

        self.scroll_area.setWidget(content)
        root_layout.addWidget(self.scroll_area)
        self.refresh_theme()

    def _connect_signals(self) -> None:
        bridge.telemetry_updated.connect(self._on_telemetry_updated)
        bridge.transcript_received.connect(self._on_transcript_received)
        bridge.coaching_received.connect(self._on_coaching_received)

    def _on_telemetry_updated(self, telem: SystemTelemetry) -> None:
        """Update hardware metric displays."""
        # 1. Metric Cards
        vram = getattr(telem, "vram_allocated_gb", getattr(telem, "vram_used_gb", 0.0))
        self.card_vram.set_value(f"{vram:.2f}")
        self.card_cpu.set_value(f"{telem.cpu_percent:.1f}")
        self.card_accuracy.set_value(f"{telem.english_accuracy_percent:.1f}")
        if telem.average_stt_latency_ms > 0:
            self.card_latency.set_value(f"{telem.average_stt_latency_ms:.0f}")

        # 2. Charts Buffer
        self._vram_history.append(vram)
        self._cpu_history.append(telem.cpu_percent)

        self.curve_vram.setData(list(self._vram_history))
        self.curve_cpu.setData(list(self._cpu_history))

    def _on_transcript_received(self, segment: TranscriptSegment) -> None:
        """Update latency graph and language counts."""
        self._latency_history.append(segment.inference_latency_ms)
        self.curve_latency.setData(list(self._latency_history))

        avg_lat = sum(self._latency_history) / max(1, len(self._latency_history))
        self.card_latency.set_value(f"{avg_lat:.0f}")

        # Language counting
        lang = (segment.detected_language or "en").lower()
        if lang == "ar":
            self._count_ar += 1
        else:
            self._count_en += 1

        total = self._count_en + self._count_ar
        if total > 0:
            en_pct = int((self._count_en / total) * 100)
            ar_pct = 100 - en_pct
            self.lang_ratio_lbl.setText(f"BILINGUAL RATIO: {en_pct}% EN / {ar_pct}% AR")
            self.lang_ratio_bar.setValue(en_pct)

    def _on_coaching_received(self, feedback: CoachFeedback) -> None:
        """Update category breakdown when an error is flagged."""
        if feedback.has_error:
            cat = (feedback.category or "Other").lower()
            if any(k in cat for k in ("grammar", "verb", "tense", "agreement", "clause", "syntax")):
                self._category_counts["Grammar"] += 1
            elif any(k in cat for k in ("choice", "vocab", "word")):
                self._category_counts["Word Choice"] += 1
            elif "prep" in cat:
                self._category_counts["Preposition"] += 1
            else:
                self._category_counts["Other"] += 1

            self.category_breakdown_lbl.setText(
                f"MISTAKES: {self._category_counts['Grammar']} Grammar | "
                f"{self._category_counts['Word Choice']} Word Choice | "
                f"{self._category_counts['Preposition']} Prep | "
                f"{self._category_counts['Other']} Other"
            )

    def refresh_theme(self) -> None:
        """Update pyqtgraph plots, background colors, axis pens, and metric card styles for active theme."""
        pal = theme_manager.get_palette()
        chart_bg = pal.get("BG_CARD", "#131B2E")
        text_col = pal.get("TEXT_SECONDARY", "#94A3B8")
        border_col = pal.get("BORDER_SUBTLE", "#1E293B")
        accent_col = pal.get("ACCENT_PRIMARY", "#4F46E5")
        active_col = pal.get("STATUS_ACTIVE", "#10B981")
        paused_col = pal.get("STATUS_PAUSED", "#F59E0B")

        # 1. Latency Plot
        self.plot_latency.setBackground(chart_bg)
        self.plot_latency.setLabel("left", "Latency", units="ms", color=text_col)
        self.plot_latency.setLabel("bottom", "Recent Utterances", color=text_col)
        plot_item_lat = self.plot_latency.getPlotItem()
        for ax_name in ("left", "bottom"):
            ax = plot_item_lat.getAxis(ax_name)
            ax.setTextPen(text_col)
            ax.setPen(border_col)

        # 2. Hardware Plot
        self.plot_hardware.setBackground(chart_bg)
        self.plot_hardware.setLabel("left", "Utilization", color=text_col)
        self.plot_hardware.setLabel("bottom", "Telemetry Timeline", color=text_col)
        plot_item_hw = self.plot_hardware.getPlotItem()
        for ax_name in ("left", "bottom"):
            ax = plot_item_hw.getAxis(ax_name)
            ax.setTextPen(text_col)
            ax.setPen(border_col)

        if hasattr(self, "legend_hw") and self.legend_hw is not None:
            self.legend_hw.setBrush(pg.mkBrush(chart_bg))
            self.legend_hw.setPen(pg.mkPen(border_col))
            self.legend_hw.setLabelTextColor(text_col)

        # 3. Curves
        self.curve_latency.setPen(pg.mkPen(color=accent_col, width=2))
        self.curve_vram.setPen(pg.mkPen(color=active_col, width=2))
        self.curve_cpu.setPen(pg.mkPen(color=paused_col, width=2, style=Qt.PenStyle.DashLine))

        # 4. Metric Cards
        for card in (self.card_latency, self.card_vram, self.card_cpu, self.card_accuracy):
            if hasattr(card, "refresh_theme"):
                card.refresh_theme()
