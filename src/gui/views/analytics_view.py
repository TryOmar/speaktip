"""
Analytics View — Real-Time Hardware & Inference Telemetry
==========================================================
Displays live GPU VRAM, CPU load, STT latency, and fluency accuracy
with dynamic scrolling visual charts powered by pyqtgraph.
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
    QSplitter,
    QVBoxLayout,
    QWidget,
)
import pyqtgraph as pg

from src.contracts import SystemTelemetry, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
)
from src.gui.widgets.metric_card import MetricCard


class AnalyticsView(QWidget):
    """View 3: Hardware telemetry and inference latency analytics."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)

        # Buffer for plotting (last 60 samples)
        self._max_samples = 60
        self._latency_history: Deque[float] = deque(maxlen=self._max_samples)
        self._vram_history: Deque[float] = deque(maxlen=self._max_samples)
        self._cpu_history: Deque[float] = deque(maxlen=self._max_samples)

        self._init_ui()
        self._connect_signals()

    def _init_ui(self) -> None:
        layout = QVBoxLayout(self)
        layout.setContentsMargins(18, 16, 18, 16)
        layout.setSpacing(14)

        # --- 1. Metric Cards Grid (2x2 or 1x4) ---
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

        # --- 2. Live Graphs (PyQtGraph) ---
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
        p1_header.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 700; letter-spacing: 0.5px;")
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
        p1_layout.addWidget(self.plot_latency)
        splitter.addWidget(p1_widget)

        # Bottom Plot: VRAM & CPU
        p2_widget = QWidget()
        p2_layout = QVBoxLayout(p2_widget)
        p2_layout.setContentsMargins(0, 6, 0, 0)

        p2_header = QLabel("GPU VRAM ALLOCATION (GB) & HOST CPU UTILIZATION (%)")
        p2_header.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 700; letter-spacing: 0.5px;")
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
        layout.addWidget(graphs_container, stretch=1)

    def _connect_signals(self) -> None:
        bridge.telemetry_updated.connect(self._on_telemetry_updated)
        bridge.transcript_received.connect(self._on_transcript_received)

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
        """Update latency plot whenever a transcript arrives."""
        lat = segment.inference_latency_ms
        if lat > 0:
            self._latency_history.append(lat)
            self.curve_latency.setData(list(self._latency_history))
