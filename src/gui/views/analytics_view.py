"""
Analytics View — Real-Time Hardware & Inference Telemetry
==========================================================
Displays live GPU VRAM, CPU load, STT latency, and fluency accuracy
with dynamic scrolling visual charts powered by pyqtgraph,
a 52-week monochrome-to-emerald Fluency Velocity Grid, and
an L1 Transfer Friction Clustering panel.
Strictly zero emojis.
"""

from __future__ import annotations

from collections import deque
from typing import Deque

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QProgressBar,
    QScrollArea,
    QSplitter,
    QVBoxLayout,
    QWidget,
)
import pyqtgraph as pg

from src.contracts import CoachFeedback, SystemTelemetry, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_CANVAS,
    BG_ELEVATED,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    FONT_MONO,
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
)
from src.gui.widgets.fluency_grid import FluencyVelocityGrid
from src.gui.widgets.friction_patterns import L1TransferPatternPanel
from src.gui.widgets.metric_card import MetricCard


class AnalyticsView(QWidget):
    """View 3: Hardware telemetry, 52-week fluency matrix, and L1 friction analytics."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)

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

        # Scroll Area for responsive vertical presentation
        scroll = QScrollArea(self)
        scroll.setWidgetResizable(True)
        scroll.setFrameShape(QFrame.Shape.NoFrame)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroll.setStyleSheet(f"QScrollArea {{ background-color: {BG_CANVAS}; border: none; }}")

        content = QWidget()
        content.setStyleSheet(f"background-color: {BG_CANVAS};")
        layout = QVBoxLayout(content)
        layout.setContentsMargins(18, 16, 18, 16)
        layout.setSpacing(14)

        # --- 1. Metric Cards Grid (1x4) ---
        cards_grid = QGridLayout()
        cards_grid.setSpacing(12)

        self.card_vram = MetricCard(
            title="RTX 5060 VRAM",
            initial_value="0.00",
            unit="/ 8.15 GB",
            icon_name="fa5s.microchip",
            icon_color=ACCENT_PRIMARY,
        )
        cards_grid.addWidget(self.card_vram, 0, 0)

        self.card_cpu = MetricCard(
            title="HOST CPU LOAD",
            initial_value="0.0",
            unit="%",
            icon_name="fa5s.server",
            icon_color=STATUS_PAUSED,
        )
        cards_grid.addWidget(self.card_cpu, 0, 1)

        self.card_latency = MetricCard(
            title="AVG STT LATENCY",
            initial_value="--",
            unit="ms",
            icon_name="fa5s.bolt",
            icon_color=STATUS_ACTIVE,
        )
        cards_grid.addWidget(self.card_latency, 0, 2)

        self.card_accuracy = MetricCard(
            title="ENGLISH ACCURACY",
            initial_value="100.0",
            unit="%",
            icon_name="fa5s.check-circle",
            icon_color="#8B5CF6",
        )
        cards_grid.addWidget(self.card_accuracy, 0, 3)

        layout.addLayout(cards_grid)

        # --- 2. Language Ratio Bar & Category Summary ---
        ratio_card = QFrame()
        ratio_card.setStyleSheet(f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 8px; padding: 4px;")
        rc_layout = QHBoxLayout(ratio_card)
        rc_layout.setContentsMargins(10, 6, 10, 6)
        rc_layout.setSpacing(14)

        self.lang_ratio_lbl = QLabel("BILINGUAL RATIO: 100% EN / 0% AR")
        self.lang_ratio_lbl.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 11px; font-weight: 700; font-family: {FONT_MONO};")
        rc_layout.addWidget(self.lang_ratio_lbl)

        self.lang_ratio_bar = QProgressBar()
        self.lang_ratio_bar.setRange(0, 100)
        self.lang_ratio_bar.setValue(100)
        self.lang_ratio_bar.setTextVisible(False)
        self.lang_ratio_bar.setFixedHeight(8)
        self.lang_ratio_bar.setStyleSheet(
            f"QProgressBar {{ background-color: #F59E0B; border: 1px solid {BORDER_SUBTLE}; border-radius: 4px; }} "
            f"QProgressBar::chunk {{ background-color: {ACCENT_PRIMARY}; border-radius: 3px; }}"
        )
        rc_layout.addWidget(self.lang_ratio_bar, stretch=1)

        self.category_breakdown_lbl = QLabel("MISTAKES: 0 Grammar | 0 Word Choice | 0 Prep | 0 Other")
        self.category_breakdown_lbl.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 10px; font-weight: 600; font-family: {FONT_MONO};")
        rc_layout.addWidget(self.category_breakdown_lbl)

        layout.addWidget(ratio_card)

        # --- 3. Fluency Velocity Grid (52-Week Matrix) ---
        self.velocity_grid = FluencyVelocityGrid(self)
        layout.addWidget(self.velocity_grid)

        # --- 4. L1 Transfer Friction Clustering Panel ---
        self.friction_panel = L1TransferPatternPanel(self)
        layout.addWidget(self.friction_panel)

        # --- 5. Live Graphs (PyQtGraph) ---
        pg.setConfigOptions(antialias=True)

        graphs_container = QFrame()
        graphs_container.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px; padding: 12px;"
        )
        graphs_layout = QVBoxLayout(graphs_container)
        graphs_layout.setContentsMargins(12, 10, 12, 10)
        graphs_layout.setSpacing(14)

        splitter = QSplitter(Qt.Orientation.Vertical)
        splitter.setStyleSheet("QSplitter::handle { background: #263042; height: 2px; }")

        # Top Plot: STT Latency
        p1_widget = QWidget()
        p1_layout = QVBoxLayout(p1_widget)
        p1_layout.setContentsMargins(0, 0, 0, 6)

        p1_header = QLabel("STT INFERENCE LATENCY STREAM (MILLISECONDS)")
        p1_header.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; font-family: {FONT_MONO};")
        p1_layout.addWidget(p1_header)

        self.plot_latency = pg.PlotWidget()
        self.plot_latency.setBackground(BG_PRIMARY)
        self.plot_latency.showGrid(x=True, y=True, alpha=0.15)
        self.plot_latency.setLabel("left", "Latency", units="ms", color=TEXT_SECONDARY)
        self.plot_latency.setLabel("bottom", "Recent Utterances", color=TEXT_SECONDARY)
        self.curve_latency = self.plot_latency.plot(
            pen=pg.mkPen(color=ACCENT_PRIMARY, width=2),
            brush=pg.mkBrush(color=(59, 130, 246, 50)),
            fillLevel=0.0,
        )

        # Crosshairs
        self.v_line = pg.InfiniteLine(angle=90, movable=False, pen=pg.mkPen('#6B7280', width=1, style=Qt.PenStyle.DashLine))
        self.h_line = pg.InfiniteLine(angle=0, movable=False, pen=pg.mkPen('#6B7280', width=1, style=Qt.PenStyle.DashLine))
        self.v_line.setVisible(False)
        self.h_line.setVisible(False)
        self.plot_latency.addItem(self.v_line, ignoreBounds=True)
        self.plot_latency.addItem(self.h_line, ignoreBounds=True)
        self.plot_latency.scene().sigMouseMoved.connect(self._on_mouse_moved_latency)

        p1_layout.addWidget(self.plot_latency)

        self.crosshair_hud = QLabel("HOVER OVER GRAPH FOR EXACT LATENCY")
        self.crosshair_hud.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 10px; font-family: {FONT_MONO}; font-weight: 600;")
        p1_layout.addWidget(self.crosshair_hud)
        splitter.addWidget(p1_widget)

        # Bottom Plot: VRAM & CPU
        p2_widget = QWidget()
        p2_layout = QVBoxLayout(p2_widget)
        p2_layout.setContentsMargins(0, 6, 0, 0)

        p2_header = QLabel("GPU VRAM ALLOCATION (GB) & HOST CPU UTILIZATION (%)")
        p2_header.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; font-family: {FONT_MONO};")
        p2_layout.addWidget(p2_header)

        self.plot_hardware = pg.PlotWidget()
        self.plot_hardware.setBackground(BG_PRIMARY)
        self.plot_hardware.showGrid(x=True, y=True, alpha=0.15)
        self.plot_hardware.setLabel("left", "Utilization", color=TEXT_SECONDARY)
        self.plot_hardware.setLabel("bottom", "Telemetry Timeline", color=TEXT_SECONDARY)
        self.plot_hardware.addLegend(offset=(10, 10))

        self.curve_vram = self.plot_hardware.plot(
            pen=pg.mkPen(color=STATUS_ACTIVE, width=2),
            name="VRAM (GB)",
        )
        self.curve_cpu = self.plot_hardware.plot(
            pen=pg.mkPen(color=STATUS_PAUSED, width=2, style=Qt.PenStyle.DashLine),
            name="CPU (%)",
        )
        p2_layout.addWidget(self.plot_hardware)
        splitter.addWidget(p2_widget)

        graphs_layout.addWidget(splitter)
        layout.addWidget(graphs_container)

        scroll.setWidget(content)
        root_layout.addWidget(scroll)

    def _connect_signals(self) -> None:
        bridge.telemetry_updated.connect(self._on_telemetry_updated)
        bridge.transcript_received.connect(self._on_transcript_received)
        bridge.coaching_received.connect(self._on_coaching_received)

    def _on_mouse_moved_latency(self, pos) -> None:
        """Update crosshairs and HUD label on hover over latency chart."""
        if self.plot_latency.sceneBoundingRect().contains(pos):
            mouse_pt = self.plot_latency.plotItem.vb.mapSceneToView(pos)
            x = int(round(mouse_pt.x()))
            if 0 <= x < len(self._latency_history):
                lat_val = list(self._latency_history)[x]
                self.v_line.setPos(x)
                self.h_line.setPos(lat_val)
                self.v_line.setVisible(True)
                self.h_line.setVisible(True)
                self.crosshair_hud.setText(f"SAMPLE #{x + 1} | LATENCY: {lat_val:.1f} ms")
                self.crosshair_hud.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-size: 10px; font-family: {FONT_MONO}; font-weight: 700;")
                return
        self.v_line.setVisible(False)
        self.h_line.setVisible(False)

    def _on_telemetry_updated(self, telem: SystemTelemetry) -> None:
        """Update live readouts and hardware plot."""
        # 1. Update Card Values
        self.card_vram.set_value(f"{telem.vram_allocated_gb:.2f}")
        self.card_cpu.set_value(f"{telem.cpu_percent:.1f}")

        if telem.average_stt_latency_ms > 0:
            self.card_latency.set_value(f"{telem.average_stt_latency_ms:.0f}")

        if telem.english_accuracy_percent >= 0:
            self.card_accuracy.set_value(f"{telem.english_accuracy_percent:.1f}")

        # 2. Append to graph histories
        self._vram_history.append(telem.vram_allocated_gb)
        self._cpu_history.append(telem.cpu_percent)

        if len(self._vram_history) > 1:
            self.curve_vram.setData(list(self._vram_history))
            self.curve_cpu.setData(list(self._cpu_history))

    def _on_transcript_received(self, segment: TranscriptSegment) -> None:
        """Update latency plot and language ratio whenever a transcript arrives."""
        lat = segment.inference_latency_ms
        if lat > 0:
            self._latency_history.append(lat)
            self.curve_latency.setData(list(self._latency_history))

        if segment.detected_language == "ar":
            self._count_ar += 1
        else:
            self._count_en += 1

        total = self._count_en + self._count_ar
        if total > 0:
            en_pct = int(self._count_en / total * 100)
            ar_pct = 100 - en_pct
            self.lang_ratio_lbl.setText(f"BILINGUAL RATIO: {en_pct}% EN / {ar_pct}% AR")
            self.lang_ratio_bar.setValue(en_pct)

    def _on_coaching_received(self, feedback: CoachFeedback) -> None:
        """Track mistake categories for breakdown statistics and velocity grid."""
        is_clean = not feedback.has_error
        self.velocity_grid.record_live_utterance(is_clean=is_clean)

        if not feedback.has_error:
            return

        cat_str = (feedback.category or "") + " " + (feedback.reason or "")
        rule = cat_str.lower()
        if "tense" in rule or "verb" in rule or "grammar" in rule:
            self._category_counts["Grammar"] += 1
        elif "word" in rule or "phras" in rule or "idiom" in rule or "vocab" in rule:
            self._category_counts["Word Choice"] += 1
        elif "preposition" in rule or "in " in rule or "on " in rule or "at " in rule:
            self._category_counts["Preposition"] += 1
        else:
            self._category_counts["Other"] += 1

        # Feed into L1 Transfer Friction clustering panel
        self.friction_panel.record_coaching_category(cat_str)

        g = self._category_counts["Grammar"]
        w = self._category_counts["Word Choice"]
        p = self._category_counts["Preposition"]
        o = self._category_counts["Other"]
        self.category_breakdown_lbl.setText(f"MISTAKES: {g} Grammar | {w} Word Choice | {p} Prep | {o} Other")
