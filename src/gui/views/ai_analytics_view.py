"""
AI Requests & Quotas Analytics View
====================================
Studio-grade AI observability dashboard providing:
1. Live STT and LLM request stream table with location badges (LOCAL vs REMOTE),
   model names, millisecond latencies, token consumption, and status flags.
2. Quota, Rate-Limit and Offload Calculator (RPM, RPD, TPM, TPD progress bars
   and Local vs Remote Offload Ratio summary card).
3. AI Model Performance Matrix table comparing STT and LLM models on throughput,
   latency distributions (avg, p95), and flag trigger rates.
4. Payload Inspector Drawer and popout modal dialog for raw system prompt and
   raw AI response evaluation.

Strictly zero emojis are used anywhere in this file.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import datetime
import math
from pathlib import Path
import time
from typing import Any, Dict, List, Optional, Tuple

from PySide6.QtCore import QPoint, Qt, QTimer, Signal
from PySide6.QtGui import QColor, QFont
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
    QPlainTextEdit,
    QProgressBar,
    QPushButton,
    QScrollArea,
    QSplitter,
    QTabWidget,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from src.contracts import AITelemetryRecord, CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    ACCENT_TEXT,
    BG_CARD,
    BG_CARD_HOVER,
    BG_DIFF_BOX,
    BORDER_CARD,
    BORDER_SUBTLE,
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


@dataclass
class AIRequestRecord:
    """Standardized AI request model for both STT and LLM telemetry."""

    request_id: str
    timestamp: datetime
    request_type: str  # "STT" or "LLM"
    model_name: str
    execution_type: str  # "LOCAL" or "REMOTE"
    latency_ms: float
    token_usage: int
    status: str  # "SUCCESS", "REVIEWED", "SKIPPED", "ERROR"
    snippet: str
    prompt_payload: str
    response_payload: str
    flagged: bool = False
    system_prompt: str = ""
    user_prompt: str = ""
    skip_reason: str = ""


def detect_execution_type(model_name: str, request_type: str = "LLM") -> str:
    """Classify model execution location as LOCAL or REMOTE."""
    name_lower = (model_name or "").lower()
    if any(k in name_lower for k in ("groq", "cloud", "openai", "claude", "remote", "gpt", "deepseek-api", "allam")):
        return "REMOTE"
    if any(k in name_lower for k in ("ollama", "local", "whisper", "ctranslate2", "gguf", "cuda", "cpu")):
        return "LOCAL"
    if request_type == "STT":
        return "LOCAL"
    if "llama-3" in name_lower or "versatile" in name_lower or "qwen/" in name_lower:
        return "REMOTE"
    return "LOCAL"


class PayloadInspectorDialog(QDialog):
    """Clean popout modal dialog displaying full raw prompt and response."""

    def __init__(self, record: AIRequestRecord, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setWindowTitle(f"AI Payload Inspector - {record.request_id}")
        self.resize(780, 560)
        self.setMinimumSize(600, 400)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(16, 16, 16, 16)
        layout.setSpacing(12)

        # Header bar
        header = QHBoxLayout()
        title_lbl = QLabel(f"REQUEST: {record.request_id}  |  MODEL: {record.model_name}")
        title_lbl.setStyleSheet(f"color: {TEXT_PRIMARY}; font-weight: 700; font-size: 13px;")
        header.addWidget(title_lbl)
        header.addStretch()

        close_btn = QPushButton("CLOSE")
        close_btn.setObjectName("SecondaryButton")
        close_btn.clicked.connect(self.accept)
        header.addWidget(close_btn)
        layout.addLayout(header)

        # Tabs for Prompt vs Response vs Metadata
        tabs = QTabWidget()

        # Prompt Tab
        tab_p = QWidget()
        l_p = QVBoxLayout(tab_p)
        l_p.setContentsMargins(8, 8, 8, 8)
        bar_p = QHBoxLayout()
        bar_p.addWidget(QLabel("INPUT PROMPT PAYLOAD"))
        bar_p.addStretch()
        btn_cp_p = QPushButton("COPY")
        btn_cp_p.setObjectName("SecondaryButton")
        btn_cp_p.setIcon(get_icon("fa5s.copy", TEXT_SECONDARY))
        bar_p.addWidget(btn_cp_p)
        l_p.addLayout(bar_p)

        edit_p = QPlainTextEdit()
        edit_p.setReadOnly(True)
        edit_p.setStyleSheet(
            f"background-color: {BG_DIFF_BOX}; color: {TEXT_PRIMARY}; "
            f"font-family: {FONT_MONO}; font-size: 11px; border: 1px solid {BORDER_SUBTLE};"
        )
        edit_p.setPlainText(record.prompt_payload or record.user_prompt or record.snippet)
        btn_cp_p.clicked.connect(lambda: QApplication.clipboard().setText(edit_p.toPlainText()))
        l_p.addWidget(edit_p)
        tabs.addTab(tab_p, "PROMPT / INPUT")

        # Response Tab
        tab_r = QWidget()
        l_r = QVBoxLayout(tab_r)
        l_r.setContentsMargins(8, 8, 8, 8)
        bar_r = QHBoxLayout()
        bar_r.addWidget(QLabel("RAW RESPONSE PAYLOAD"))
        bar_r.addStretch()
        btn_cp_r = QPushButton("COPY")
        btn_cp_r.setObjectName("SecondaryButton")
        btn_cp_r.setIcon(get_icon("fa5s.copy", TEXT_SECONDARY))
        bar_r.addWidget(btn_cp_r)
        l_r.addLayout(bar_r)

        edit_r = QPlainTextEdit()
        edit_r.setReadOnly(True)
        editor_text = theme_manager.get_token("DIFF_INS_TEXT")
        edit_r.setStyleSheet(
            f"background-color: {BG_DIFF_BOX}; color: {editor_text}; "
            f"font-family: {FONT_MONO}; font-size: 11px; border: 1px solid {BORDER_SUBTLE};"
        )
        edit_r.setPlainText(record.response_payload)
        btn_cp_r.clicked.connect(lambda: QApplication.clipboard().setText(edit_r.toPlainText()))
        l_r.addWidget(edit_r)
        tabs.addTab(tab_r, "RESPONSE / OUTPUT")

        # Metadata Tab
        tab_m = QWidget()
        l_m = QVBoxLayout(tab_m)
        l_m.setContentsMargins(8, 8, 8, 8)
        meta_text = (
            f"Request ID:      {record.request_id}\n"
            f"Timestamp:       {record.timestamp.isoformat()}\n"
            f"Request Type:    {record.request_type}\n"
            f"Model Name:      {record.model_name}\n"
            f"Execution Type:  {record.execution_type}\n"
            f"Latency:         {record.latency_ms:.1f} ms\n"
            f"Tokens Used:     {record.token_usage}\n"
            f"Status:          {record.status}\n"
            f"Flagged Error:   {record.flagged}\n"
            f"Skip Reason:     {record.skip_reason or 'None'}\n"
        )
        edit_m = QPlainTextEdit()
        edit_m.setReadOnly(True)
        edit_m.setStyleSheet(
            f"background-color: {BG_DIFF_BOX}; color: {TEXT_SECONDARY}; "
            f"font-family: {FONT_MONO}; font-size: 11px; border: 1px solid {BORDER_SUBTLE};"
        )
        edit_m.setPlainText(meta_text)
        l_m.addWidget(edit_m)
        tabs.addTab(tab_m, "METADATA")

        layout.addWidget(tabs)


class PayloadInspectorDrawer(QFrame):
    """Monospace payload drawer embedded below the live requests log table."""

    popout_requested = Signal()

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.current_record: Optional[AIRequestRecord] = None
        self.setObjectName("CoachDrawer")

        layout = QVBoxLayout(self)
        layout.setContentsMargins(10, 8, 10, 8)
        layout.setSpacing(6)

        # Bar: Header title + controls
        bar = QHBoxLayout()
        self.lbl_title = QLabel("PAYLOAD INSPECTOR: Select a request row above")
        self.lbl_title.setStyleSheet(f"color: {TEXT_PRIMARY}; font-weight: 700; font-size: 11px;")
        bar.addWidget(self.lbl_title)
        bar.addStretch()

        self.btn_popout = QPushButton("EXPAND MODAL")
        self.btn_popout.setObjectName("SecondaryButton")
        self.btn_popout.setIcon(get_icon("fa5s.external-link-alt", TEXT_SECONDARY))
        self.btn_popout.setFixedHeight(26)
        self.btn_popout.clicked.connect(self.popout_requested.emit)
        bar.addWidget(self.btn_popout)

        layout.addLayout(bar)

        # Tab widget for prompt vs raw response
        self.tabs = QTabWidget()

        # Prompt Tab
        tab_p = QWidget()
        l_p = QVBoxLayout(tab_p)
        l_p.setContentsMargins(6, 4, 6, 4)
        l_p.setSpacing(4)
        bp = QHBoxLayout()
        lbl_p = QLabel("INPUT / PROMPT PAYLOAD")
        lbl_p.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 10px; font-weight: 600;")
        bp.addWidget(lbl_p)
        bp.addStretch()
        btn_cp_p = QPushButton("COPY PROMPT")
        btn_cp_p.setObjectName("SecondaryButton")
        btn_cp_p.setFixedHeight(22)
        btn_cp_p.setIcon(get_icon("fa5s.copy", TEXT_SECONDARY))
        btn_cp_p.clicked.connect(self._copy_prompt)
        bp.addWidget(btn_cp_p)
        l_p.addLayout(bp)

        self.edit_prompt = QPlainTextEdit()
        self.edit_prompt.setReadOnly(True)
        self.edit_prompt.setFixedHeight(88)
        self.edit_prompt.setStyleSheet(self._editor_style(color=TEXT_PRIMARY))
        l_p.addWidget(self.edit_prompt)
        self.tabs.addTab(tab_p, "PROMPT SENT")

        # Response Tab
        tab_r = QWidget()
        l_r = QVBoxLayout(tab_r)
        l_r.setContentsMargins(6, 4, 6, 4)
        l_r.setSpacing(4)
        br = QHBoxLayout()
        self.lbl_resp_meta = QLabel("RAW AI RESPONSE & LATENCY")
        self.lbl_resp_meta.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 10px; font-weight: 600;")
        br.addWidget(self.lbl_resp_meta)
        br.addStretch()
        btn_cp_r = QPushButton("COPY RESPONSE")
        btn_cp_r.setObjectName("SecondaryButton")
        btn_cp_r.setFixedHeight(22)
        btn_cp_r.setIcon(get_icon("fa5s.copy", TEXT_SECONDARY))
        btn_cp_r.clicked.connect(self._copy_response)
        br.addWidget(btn_cp_r)
        l_r.addLayout(br)

        self.edit_resp = QPlainTextEdit()
        self.edit_resp.setReadOnly(True)
        self.edit_resp.setFixedHeight(88)
        self.edit_resp.setStyleSheet(self._editor_style(color=theme_manager.get_token("DIFF_INS_TEXT")))
        l_r.addWidget(self.edit_resp)
        self.tabs.addTab(tab_r, "RAW RESPONSE")

        layout.addWidget(self.tabs)

    def _editor_style(self, color: str) -> str:
        return (
            f"QPlainTextEdit {{"
            f"background-color: {BG_DIFF_BOX};"
            f"color: {color};"
            f"font-family: {FONT_MONO};"
            f"font-size: 11px;"
            f"border: 1px solid {BORDER_SUBTLE};"
            f"border-radius: 6px;"
            f"padding: 6px;"
            f"}}"
        )

    def display_record(self, record: AIRequestRecord) -> None:
        """Update drawer fields with record payload."""
        self.current_record = record
        self.lbl_title.setText(
            f"PAYLOAD INSPECTOR: [{record.execution_type}] {record.model_name} "
            f"({record.latency_ms:.0f} ms | {record.token_usage} tokens | {record.status})"
        )

        prompt_str = record.prompt_payload
        if not prompt_str:
            if record.system_prompt:
                prompt_str = f"=== SYSTEM PROMPT ===\n{record.system_prompt}\n\n=== USER INPUT ===\n{record.user_prompt or record.snippet}"
            else:
                prompt_str = record.user_prompt or record.snippet or "No prompt payload captured."
        self.edit_prompt.setPlainText(prompt_str)

        resp_str = record.response_payload
        if not resp_str and record.skip_reason:
            resp_str = f"[{record.status}] Skip Reason: {record.skip_reason}"
        elif not resp_str:
            resp_str = f"[{record.status}] No output response captured."
        self.edit_resp.setPlainText(resp_str)
        self.lbl_resp_meta.setText(f"RESPONSE PAYLOAD: {record.status} ({record.latency_ms:.0f} ms)")

    def _copy_prompt(self) -> None:
        QApplication.clipboard().setText(self.edit_prompt.toPlainText())

    def _copy_response(self) -> None:
        QApplication.clipboard().setText(self.edit_resp.toPlainText())


class AIAnalyticsView(QWidget):
    """View 6: AI Requests live log, Quotas & Rate-limits, and Model Matrix."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("AIAnalyticsView")

        # In-memory storage for AI requests
        self._requests: List[AIRequestRecord] = []
        self._max_history = 1000

        # Rate limits defaults (can be modified dynamically)
        self.limit_rpm: int = 30
        self.limit_rpd: int = 14400
        self.limit_tpm: int = 30000
        self.limit_tpd: int = 500000

        # UI references
        self._init_ui()
        self._connect_signals()

        # Timer to refresh rate limits every 2 seconds
        self._refresh_timer = QTimer(self)
        self._refresh_timer.timeout.connect(self._recalculate_quotas)
        self._refresh_timer.start(2000)

    def _init_ui(self) -> None:
        root_layout = QVBoxLayout(self)
        root_layout.setContentsMargins(0, 0, 0, 0)
        root_layout.setSpacing(0)

        # Scroll Area container
        scroll_area = QScrollArea(self)
        scroll_area.setWidgetResizable(True)
        scroll_area.setFrameShape(QFrame.Shape.NoFrame)
        scroll_area.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroll_area.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)

        content = QWidget()
        content.setObjectName("ScrollViewport")
        main_layout = QVBoxLayout(content)
        main_layout.setContentsMargins(28, 20, 28, 20)
        main_layout.setSpacing(14)

        # ── 1. Header Bar ──
        header_bar = QHBoxLayout()
        header_bar.setSpacing(12)

        v_head = QVBoxLayout()
        v_head.setSpacing(2)
        lbl_head_title = QLabel("AI REQUESTS & QUOTAS DASHBOARD")
        lbl_head_title.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 18px; font-weight: 800; letter-spacing: 0.5px;")
        lbl_head_sub = QLabel("Real-time STT & LLM invocation audit, token velocity, rate quotas, and model benchmarks")
        lbl_head_sub.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 12px;")
        v_head.addWidget(lbl_head_title)
        v_head.addWidget(lbl_head_sub)
        header_bar.addLayout(v_head)
        header_bar.addStretch()

        # Action Buttons
        self.btn_export_csv = QPushButton("EXPORT AUDIT CSV")
        self.btn_export_csv.setObjectName("SecondaryButton")
        self.btn_export_csv.setIcon(get_icon("fa5s.file-csv", TEXT_SECONDARY))
        self.btn_export_csv.clicked.connect(self.export_csv)
        header_bar.addWidget(self.btn_export_csv)

        self.btn_clear_logs = QPushButton("CLEAR LOGS")
        self.btn_clear_logs.setObjectName("SecondaryButton")
        self.btn_clear_logs.setIcon(get_icon("fa5s.trash-alt", TEXT_SECONDARY))
        self.btn_clear_logs.clicked.connect(self.clear_logs)
        header_bar.addWidget(self.btn_clear_logs)

        main_layout.addLayout(header_bar)

        # ── 2. Quota & Offload Calculator (Row of Cards) ──
        calc_row = QHBoxLayout()
        calc_row.setSpacing(12)

        # Card A: Rate Limits & Quota Progress Bars
        self.card_quotas = QFrame()
        self.card_quotas.setObjectName("TimelineRowCard")
        l_q = QVBoxLayout(self.card_quotas)
        l_q.setContentsMargins(14, 12, 14, 12)
        l_q.setSpacing(8)

        lbl_q_title = QLabel("ACTIVE PROVIDER RATE LIMITS & QUOTA CONSUMPTION")
        lbl_q_title.setObjectName("SectionHeader")
        l_q.addWidget(lbl_q_title)

        # 4 Progress Bars Grid: RPM, RPD, TPM, TPD
        bars_grid = QVBoxLayout()
        bars_grid.setSpacing(6)

        # RPM
        h_rpm = QHBoxLayout()
        self.lbl_rpm_tag = QLabel("RPM (Requests/min):")
        self.lbl_rpm_tag.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600; min-width: 140px;")
        self.lbl_rpm_val = QLabel("0 / 30 (0%)")
        self.lbl_rpm_val.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 11px; font-family: {FONT_MONO}; font-weight: 600;")
        h_rpm.addWidget(self.lbl_rpm_tag)
        h_rpm.addWidget(self.lbl_rpm_val)
        bars_grid.addLayout(h_rpm)

        self.bar_rpm = QProgressBar()
        self.bar_rpm.setRange(0, self.limit_rpm)
        self.bar_rpm.setValue(0)
        self.bar_rpm.setFixedHeight(7)
        self.bar_rpm.setTextVisible(False)
        bars_grid.addWidget(self.bar_rpm)

        # RPD
        h_rpd = QHBoxLayout()
        self.lbl_rpd_tag = QLabel("RPD (Requests/day):")
        self.lbl_rpd_tag.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600; min-width: 140px;")
        self.lbl_rpd_val = QLabel("0 / 14,400 (0%)")
        self.lbl_rpd_val.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 11px; font-family: {FONT_MONO}; font-weight: 600;")
        h_rpd.addWidget(self.lbl_rpd_tag)
        h_rpd.addWidget(self.lbl_rpd_val)
        bars_grid.addLayout(h_rpd)

        self.bar_rpd = QProgressBar()
        self.bar_rpd.setRange(0, self.limit_rpd)
        self.bar_rpd.setValue(0)
        self.bar_rpd.setFixedHeight(7)
        self.bar_rpd.setTextVisible(False)
        bars_grid.addWidget(self.bar_rpd)

        # TPM
        h_tpm = QHBoxLayout()
        self.lbl_tpm_tag = QLabel("TPM (Tokens/min):")
        self.lbl_tpm_tag.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600; min-width: 140px;")
        self.lbl_tpm_val = QLabel("0 / 30,000 (0%)")
        self.lbl_tpm_val.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 11px; font-family: {FONT_MONO}; font-weight: 600;")
        h_tpm.addWidget(self.lbl_tpm_tag)
        h_tpm.addWidget(self.lbl_tpm_val)
        bars_grid.addLayout(h_tpm)

        self.bar_tpm = QProgressBar()
        self.bar_tpm.setRange(0, self.limit_tpm)
        self.bar_tpm.setValue(0)
        self.bar_tpm.setFixedHeight(7)
        self.bar_tpm.setTextVisible(False)
        bars_grid.addWidget(self.bar_tpm)

        # TPD
        h_tpd = QHBoxLayout()
        self.lbl_tpd_tag = QLabel("TPD (Tokens/day):")
        self.lbl_tpd_tag.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600; min-width: 140px;")
        self.lbl_tpd_val = QLabel("0 / 500,000 (0%)")
        self.lbl_tpd_val.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 11px; font-family: {FONT_MONO}; font-weight: 600;")
        h_tpd.addWidget(self.lbl_tpd_tag)
        h_tpd.addWidget(self.lbl_tpd_val)
        bars_grid.addLayout(h_tpd)

        self.bar_tpd = QProgressBar()
        self.bar_tpd.setRange(0, self.limit_tpd)
        self.bar_tpd.setValue(0)
        self.bar_tpd.setFixedHeight(7)
        self.bar_tpd.setTextVisible(False)
        bars_grid.addWidget(self.bar_tpd)

        l_q.addLayout(bars_grid)
        calc_row.addWidget(self.card_quotas, stretch=3)

        # Card B: Local vs Remote Offload Ratio Summary Card
        self.card_offload = QFrame()
        self.card_offload.setObjectName("TimelineRowCard")
        l_o = QVBoxLayout(self.card_offload)
        l_o.setContentsMargins(14, 12, 14, 12)
        l_o.setSpacing(8)

        lbl_o_title = QLabel("LOCAL VS REMOTE OFFLOAD RATIO")
        lbl_o_title.setObjectName("SectionHeader")
        l_o.addWidget(lbl_o_title)

        # Large ratio percentage
        self.lbl_offload_ratio = QLabel("100.0% LOCAL OFFLOAD")
        self.lbl_offload_ratio.setStyleSheet(f"color: {STATUS_ACTIVE}; font-size: 24px; font-weight: 800;")
        l_o.addWidget(self.lbl_offload_ratio)

        # Breakdown counts
        self.lbl_offload_stats = QLabel("Local Inferences: 0 (100.0%) | Remote Cloud: 0 (0.0%)")
        self.lbl_offload_stats.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px;")
        l_o.addWidget(self.lbl_offload_stats)

        # Visual Split Bar (Local vs Remote)
        self.bar_offload = QProgressBar()
        self.bar_offload.setRange(0, 100)
        self.bar_offload.setValue(100)
        self.bar_offload.setFixedHeight(10)
        self.bar_offload.setTextVisible(False)
        self.bar_offload.setStyleSheet(
            f"QProgressBar {{ background-color: {ACCENT_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; border-radius: 5px; }}"
            f"QProgressBar::chunk {{ background-color: {STATUS_ACTIVE}; border-radius: 5px; }}"
        )
        l_o.addWidget(self.bar_offload)

        # Privacy badge info
        lbl_privacy_hint = QLabel("On-device execution preserves privacy and avoids rate limits.")
        lbl_privacy_hint.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 10px;")
        lbl_privacy_hint.setWordWrap(True)
        l_o.addWidget(lbl_privacy_hint)
        l_o.addStretch()

        calc_row.addWidget(self.card_offload, stretch=2)
        main_layout.addLayout(calc_row)

        # ── 3. AI Model Performance Matrix Table ──
        matrix_frame = QFrame()
        matrix_frame.setObjectName("TimelineRowCard")
        l_m = QVBoxLayout(matrix_frame)
        l_m.setContentsMargins(14, 12, 14, 12)
        l_m.setSpacing(8)

        lbl_m_title = QLabel("AI MODEL PERFORMANCE MATRIX")
        lbl_m_title.setObjectName("SectionHeader")
        l_m.addWidget(lbl_m_title)

        self.table_matrix = QTableWidget()
        self.table_matrix.setPalette(theme_manager.create_qpalette())
        self.table_matrix.setColumnCount(8)
        self.table_matrix.setHorizontalHeaderLabels([
            "MODEL NAME",
            "TYPE",
            "EXECUTION",
            "TOTAL REQS",
            "AVG LATENCY (MS)",
            "P95 LATENCY (MS)",
            "THROUGHPUT",
            "FLAG TRIGGER RATE",
        ])
        self.table_matrix.horizontalHeader().setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        for c in range(1, 8):
            self.table_matrix.horizontalHeader().setSectionResizeMode(c, QHeaderView.ResizeMode.ResizeToContents)
        self.table_matrix.verticalHeader().setVisible(False)
        self.table_matrix.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table_matrix.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table_matrix.setFixedHeight(130)
        l_m.addWidget(self.table_matrix)

        main_layout.addWidget(matrix_frame)

        # ── 4. AI Requests Live Log Table & Filters ──
        log_frame = QFrame()
        log_frame.setObjectName("TimelineRowCard")
        l_l = QVBoxLayout(log_frame)
        l_l.setContentsMargins(14, 12, 14, 12)
        l_l.setSpacing(8)

        lbl_l_title = QLabel("AI REQUESTS LIVE STREAM & PAYLOAD LOG")
        lbl_l_title.setObjectName("SectionHeader")
        l_l.addWidget(lbl_l_title)

        # Filters Bar
        filter_bar = QHBoxLayout()
        filter_bar.setSpacing(8)

        # Search Input
        self.txt_filter_search = QLineEdit()
        self.txt_filter_search.setPlaceholderText("Filter by snippet or model...")
        self.txt_filter_search.setFixedHeight(28)
        self.txt_filter_search.textChanged.connect(self._apply_filters)
        filter_bar.addWidget(self.txt_filter_search, stretch=2)

        # Location Filter Combo
        self.combo_filter_loc = QComboBox()
        self.combo_filter_loc.addItems(["LOCATION: ALL", "LOCATION: LOCAL ONLY", "LOCATION: REMOTE ONLY"])
        self.combo_filter_loc.setFixedHeight(28)
        self.combo_filter_loc.currentIndexChanged.connect(self._apply_filters)
        filter_bar.addWidget(self.combo_filter_loc)

        # Model Filter Combo
        self.combo_filter_model = QComboBox()
        self.combo_filter_model.addItem("MODEL: ALL")
        self.combo_filter_model.setFixedHeight(28)
        self.combo_filter_model.currentIndexChanged.connect(self._apply_filters)
        filter_bar.addWidget(self.combo_filter_model)

        # Status Filter Combo
        self.combo_filter_status = QComboBox()
        self.combo_filter_status.addItems(["STATUS: ALL", "SUCCESS", "REVIEWED", "SKIPPED", "ERROR"])
        self.combo_filter_status.setFixedHeight(28)
        self.combo_filter_status.currentIndexChanged.connect(self._apply_filters)
        filter_bar.addWidget(self.combo_filter_status)

        # Reset Filter Button
        btn_reset = QPushButton("RESET")
        btn_reset.setObjectName("SecondaryButton")
        btn_reset.setFixedHeight(28)
        btn_reset.clicked.connect(self._reset_filters)
        filter_bar.addWidget(btn_reset)

        l_l.addLayout(filter_bar)

        # Requests Table
        self.table_requests = QTableWidget()
        self.table_requests.setPalette(theme_manager.create_qpalette())
        self.table_requests.setColumnCount(8)
        self.table_requests.setHorizontalHeaderLabels([
            "TIMESTAMP",
            "TYPE",
            "LOCATION",
            "MODEL",
            "SNIPPET",
            "LATENCY",
            "TOKENS",
            "STATUS",
        ])
        self.table_requests.horizontalHeader().setSectionResizeMode(4, QHeaderView.ResizeMode.Stretch)
        for c in (0, 1, 2, 3, 5, 6, 7):
            self.table_requests.horizontalHeader().setSectionResizeMode(c, QHeaderView.ResizeMode.ResizeToContents)
        self.table_requests.verticalHeader().setVisible(False)
        self.table_requests.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.table_requests.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.table_requests.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.table_requests.setMinimumHeight(240)
        self.table_requests.itemSelectionChanged.connect(self._on_row_selected)
        self.table_requests.cellDoubleClicked.connect(self._on_row_double_clicked)
        l_l.addWidget(self.table_requests)

        # ── 5. Payload Inspector Drawer ──
        self.drawer = PayloadInspectorDrawer(self)
        self.drawer.popout_requested.connect(self._open_popout_modal)
        l_l.addWidget(self.drawer)

        main_layout.addWidget(log_frame)

        scroll_area.setWidget(content)
        root_layout.addWidget(scroll_area)

    def _connect_signals(self) -> None:
        """Connect bridge event signals to live stream ingestion."""
        # STT events
        bridge.transcript_received.connect(self._on_transcript_received)
        # LLM feedback events
        bridge.coaching_received.connect(self._on_coaching_received)
        # Telemetry record events
        bridge.telemetry_record_emitted.connect(self._on_telemetry_record)
        bridge.ai_record_logged.connect(self._on_ai_record_logged)

    # -------------------------------------------------------------------------
    # Ingestion Handlers
    # -------------------------------------------------------------------------

    def _on_transcript_received(self, segment: TranscriptSegment) -> None:
        """Process transcribed utterance from STT engine."""
        tokens_est = len(segment.text.split()) if segment.text else 0
        record = AIRequestRecord(
            request_id=f"stt_{segment.utterance_id}",
            timestamp=segment.timestamp if isinstance(segment.timestamp, datetime) else datetime.now(),
            request_type="STT",
            model_name="whisper-small",
            execution_type="LOCAL",
            latency_ms=float(segment.inference_latency_ms),
            token_usage=tokens_est,
            status="SUCCESS",
            snippet=segment.text,
            prompt_payload=(
                f"Audio Ingestion Metadata:\n"
                f"Language Detected: {segment.detected_language} (Prob: {segment.language_probability:.2f})\n"
                f"Inference Duration: {segment.inference_latency_ms:.1f} ms\n"
                f"Utterance ID: {segment.utterance_id}"
            ),
            response_payload=segment.text,
            flagged=False,
            user_prompt=segment.text,
        )
        self.add_record(record)

    def _on_coaching_received(self, feedback: CoachFeedback) -> None:
        """Process evaluation outcome from CoachWorker if not already handled by telemetry."""
        # Check if record for utterance already exists to prevent duplication
        for req in reversed(self._requests):
            if req.request_id == f"llm_{feedback.utterance_id}":
                req.flagged = feedback.has_error
                if feedback.has_error and not req.response_payload:
                    req.response_payload = feedback.model_dump_json(indent=2)
                return

    def _on_telemetry_record(self, record_data: Any) -> None:
        """Handle raw AITelemetryRecord emitted from coach engine."""
        self.log_record(record_data)

    def _on_ai_record_logged(self, payload: Any) -> None:
        """Handle generic ai_record_logged signal emission."""
        self.log_record(payload)

    def log_record(self, record: Any) -> None:
        """Public helper to log AITelemetryRecord or dictionary representation."""
        if isinstance(record, AITelemetryRecord):
            exec_type = detect_execution_type(record.model_name, "LLM")
            token_count = record.tokens_used
            if token_count is None:
                token_count = len(record.raw_transcript.split()) + len((record.raw_response or "").split())

            flagged = False
            if record.raw_response and '"has_error": true' in record.raw_response.lower():
                flagged = True

            req = AIRequestRecord(
                request_id=f"llm_{record.utterance_id}",
                timestamp=datetime.fromtimestamp(record.timestamp) if record.timestamp else datetime.now(),
                request_type="LLM",
                model_name=record.model_name or "groq/llama-3.3-70b-versatile",
                execution_type=exec_type,
                latency_ms=float(record.latency_ms),
                token_usage=token_count,
                status=record.ai_status,
                snippet=record.user_prompt or record.raw_transcript,
                prompt_payload=(
                    f"=== SYSTEM PROMPT ===\n{record.system_prompt}\n\n"
                    f"=== USER INPUT ===\n{record.user_prompt or record.raw_transcript}"
                ),
                response_payload=record.raw_response or (f"[{record.ai_status}] {record.skip_reason or ''}"),
                flagged=flagged,
                system_prompt=record.system_prompt,
                user_prompt=record.user_prompt or record.raw_transcript,
                skip_reason=record.skip_reason or "",
            )
            self.add_record(req)
        elif isinstance(record, dict):
            # Parse from dictionary
            m_name = record.get("model_name", "model")
            r_type = record.get("request_type", "LLM")
            exec_type = record.get("execution_type") or detect_execution_type(m_name, r_type)
            ts = record.get("timestamp")
            if not isinstance(ts, datetime):
                ts = datetime.now()

            req = AIRequestRecord(
                request_id=record.get("request_id") or f"req_{int(time.time()*1000)}",
                timestamp=ts,
                request_type=r_type,
                model_name=m_name,
                execution_type=exec_type,
                latency_ms=float(record.get("latency_ms", 0.0)),
                token_usage=int(record.get("token_usage", 0)),
                status=record.get("status", "SUCCESS"),
                snippet=record.get("snippet", ""),
                prompt_payload=record.get("prompt_payload", ""),
                response_payload=record.get("response_payload", ""),
                flagged=bool(record.get("flagged", False)),
                system_prompt=record.get("system_prompt", ""),
                user_prompt=record.get("user_prompt", ""),
                skip_reason=record.get("skip_reason", ""),
            )
            self.add_record(req)

    def log_request(
        self,
        model_name: str,
        request_type: str = "LLM",
        latency_ms: float = 0.0,
        token_usage: int = 0,
        status: str = "SUCCESS",
        snippet: str = "",
        prompt_payload: str = "",
        response_payload: str = "",
        execution_type: str | None = None,
        flagged: bool = False,
    ) -> AIRequestRecord:
        """Convenience method to programmatically record an AI invocation."""
        if execution_type is None:
            execution_type = detect_execution_type(model_name, request_type)

        rec = AIRequestRecord(
            request_id=f"{request_type.lower()}_{int(time.time()*1000)}",
            timestamp=datetime.now(),
            request_type=request_type,
            model_name=model_name,
            execution_type=execution_type,
            latency_ms=latency_ms,
            token_usage=token_usage,
            status=status,
            snippet=snippet,
            prompt_payload=prompt_payload,
            response_payload=response_payload,
            flagged=flagged,
            user_prompt=snippet,
        )
        self.add_record(rec)
        return rec

    def add_record(self, record: AIRequestRecord) -> None:
        """Add record, update model filter list, refresh UI tables and quotas."""
        self._requests.append(record)
        if len(self._requests) > self._max_history:
            self._requests.pop(0)

        # Update dynamic model dropdown if new model observed
        model_item_str = f"MODEL: {record.model_name}"
        if self.combo_filter_model.findText(model_item_str) == -1:
            self.combo_filter_model.addItem(model_item_str)

        self._apply_filters()
        self._recalculate_quotas()
        self._update_model_matrix()

    # -------------------------------------------------------------------------
    # Filtering & Table Rendering
    # -------------------------------------------------------------------------

    def _apply_filters(self) -> None:
        """Filter requests table based on search text, location, model, and status."""
        query = self.txt_filter_search.text().strip().lower()
        loc_filter = self.combo_filter_loc.currentText()
        model_filter = self.combo_filter_model.currentText()
        status_filter = self.combo_filter_status.currentText()

        filtered: List[AIRequestRecord] = []
        for r in self._requests:
            # Query match
            if query and not (
                query in r.snippet.lower()
                or query in r.model_name.lower()
                or query in r.request_id.lower()
            ):
                continue

            # Location match
            if "LOCAL" in loc_filter and r.execution_type != "LOCAL":
                continue
            if "REMOTE" in loc_filter and r.execution_type != "REMOTE":
                continue

            # Model match
            if model_filter != "MODEL: ALL":
                expected_m = model_filter.replace("MODEL: ", "").strip()
                if r.model_name != expected_m:
                    continue

            # Status match
            if status_filter != "STATUS: ALL" and r.status.upper() != status_filter.upper():
                continue

            filtered.append(r)

        self._render_requests_table(filtered)

    def _reset_filters(self) -> None:
        """Reset all search filters to default."""
        self.txt_filter_search.clear()
        self.combo_filter_loc.setCurrentIndex(0)
        self.combo_filter_model.setCurrentIndex(0)
        self.combo_filter_status.setCurrentIndex(0)
        self._apply_filters()

    def _render_requests_table(self, records: List[AIRequestRecord]) -> None:
        """Populate the live log table with filtered records (newest at bottom)."""
        self.table_requests.setRowCount(len(records))

        pal = theme_manager.get_palette()
        text_pri = QColor(pal.get("TEXT_PRIMARY", "#0F172A" if theme_manager.current_mode == "light" else "#F8FAFC"))
        text_sec = QColor(pal.get("TEXT_SECONDARY", "#475569" if theme_manager.current_mode == "light" else "#94A3B8"))
        status_act = QColor(pal.get("STATUS_ACTIVE", "#10B981"))
        status_err = QColor(pal.get("STATUS_ERROR", "#EF4444"))
        status_pau = QColor(pal.get("STATUS_PAUSED", "#F59E0B"))

        for row_idx, r in enumerate(records):
            # 0. Timestamp
            item_time = QTableWidgetItem(r.timestamp.strftime("%H:%M:%S"))
            item_time.setFont(QFont(FONT_MONO, 9))
            item_time.setForeground(text_sec)
            self.table_requests.setItem(row_idx, 0, item_time)

            # 1. Type
            item_type = QTableWidgetItem(r.request_type)
            item_type.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_type.setFont(QFont(FONT_UI, 9, QFont.Weight.Bold))
            item_type.setForeground(text_pri)
            self.table_requests.setItem(row_idx, 1, item_type)

            # 2. Location Badge (LOCAL vs REMOTE Pill)
            pill_color = pal.get("STATUS_ACTIVE", "#10B981") if r.execution_type == "LOCAL" else pal.get("ACCENT_PRIMARY", "#4F46E5")
            item_loc = QTableWidgetItem(f"[{r.execution_type}]")
            item_loc.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_loc.setFont(QFont(FONT_MONO, 9, QFont.Weight.Bold))
            item_loc.setForeground(QColor(pill_color))
            self.table_requests.setItem(row_idx, 2, item_loc)

            # 3. Model Name
            item_model = QTableWidgetItem(r.model_name)
            item_model.setFont(QFont(FONT_MONO, 9))
            item_model.setForeground(text_pri)
            self.table_requests.setItem(row_idx, 3, item_model)

            # 4. Snippet
            snippet_str = r.snippet.replace("\n", " ")
            if len(snippet_str) > 65:
                snippet_str = snippet_str[:62] + "..."
            item_snip = QTableWidgetItem(snippet_str)
            item_snip.setFont(QFont(FONT_UI, 9))
            item_snip.setForeground(text_pri)
            self.table_requests.setItem(row_idx, 4, item_snip)

            # 5. Latency
            item_lat = QTableWidgetItem(f"{r.latency_ms:.0f} ms")
            item_lat.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            item_lat.setFont(QFont(FONT_MONO, 9))
            lat_color = status_act if r.latency_ms < 400 else (status_pau if r.latency_ms < 1000 else status_err)
            item_lat.setForeground(lat_color)
            self.table_requests.setItem(row_idx, 5, item_lat)

            # 6. Tokens
            token_str = f"{r.token_usage}" if r.token_usage > 0 else "-"
            item_tok = QTableWidgetItem(token_str)
            item_tok.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_tok.setFont(QFont(FONT_MONO, 9))
            item_tok.setForeground(text_sec)
            self.table_requests.setItem(row_idx, 6, item_tok)

            # 7. Status
            item_stat = QTableWidgetItem(r.status)
            item_stat.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_stat.setFont(QFont(FONT_UI, 9, QFont.Weight.Bold))
            stat_color = (
                status_act
                if r.status in ("SUCCESS", "REVIEWED")
                else (status_err if r.status == "ERROR" else status_pau)
            )
            item_stat.setForeground(stat_color)
            self.table_requests.setItem(row_idx, 7, item_stat)

            # Attach object reference to row 0 item
            item_time.setData(Qt.ItemDataRole.UserRole, r)

        # Keep latest visible if user has not manually selected a row
        if not self.table_requests.selectedItems() and records:
            self.table_requests.scrollToBottom()

    def _on_row_selected(self) -> None:
        """Handle row click in requests table to populate payload inspector drawer."""
        selected_rows = self.table_requests.selectedItems()
        if not selected_rows:
            return
        row = selected_rows[0].row()
        item_time = self.table_requests.item(row, 0)
        if item_time is not None:
            record: Optional[AIRequestRecord] = item_time.data(Qt.ItemDataRole.UserRole)
            if record:
                self.drawer.display_record(record)

    def _on_row_double_clicked(self, row: int, column: int) -> None:
        """Double click opens dedicated payload inspector modal dialog."""
        item_time = self.table_requests.item(row, 0)
        if item_time is not None:
            record: Optional[AIRequestRecord] = item_time.data(Qt.ItemDataRole.UserRole)
            if record:
                dlg = PayloadInspectorDialog(record, self)
                dlg.exec()

    def _open_popout_modal(self) -> None:
        """Open modal dialog for current record displayed in drawer."""
        if self.drawer.current_record:
            dlg = PayloadInspectorDialog(self.drawer.current_record, self)
            dlg.exec()

    # -------------------------------------------------------------------------
    # Quotas & Rate Limit Recalculations
    # -------------------------------------------------------------------------

    def _recalculate_quotas(self) -> None:
        """Recalculate RPM, RPD, TPM, TPD and Local vs Remote Offload Ratio."""
        now = datetime.now()
        now_ts = now.timestamp()
        start_of_day = datetime(now.year, now.month, now.day).timestamp()

        rpm_count = 0
        rpd_count = 0
        tpm_count = 0
        tpd_count = 0

        local_count = 0
        remote_count = 0

        for r in self._requests:
            ts = r.timestamp.timestamp()
            # Offload counts
            if r.execution_type == "LOCAL":
                local_count += 1
            else:
                remote_count += 1

            # Day metrics
            if ts >= start_of_day:
                rpd_count += 1
                tpd_count += r.token_usage

            # Rolling 60s metrics
            if (now_ts - ts) <= 60.0:
                rpm_count += 1
                tpm_count += r.token_usage

        # Update Progress Bars
        self.bar_rpm.setValue(min(rpm_count, self.limit_rpm))
        rpm_pct = (rpm_count / self.limit_rpm * 100) if self.limit_rpm > 0 else 0
        self.lbl_rpm_val.setText(f"{rpm_count} / {self.limit_rpm} ({rpm_pct:.0f}%)")

        self.bar_rpd.setValue(min(rpd_count, self.limit_rpd))
        rpd_pct = (rpd_count / self.limit_rpd * 100) if self.limit_rpd > 0 else 0
        self.lbl_rpd_val.setText(f"{rpd_count} / {self.limit_rpd:,} ({rpd_pct:.1f}%)")

        self.bar_tpm.setValue(min(tpm_count, self.limit_tpm))
        tpm_pct = (tpm_count / self.limit_tpm * 100) if self.limit_tpm > 0 else 0
        self.lbl_tpm_val.setText(f"{tpm_count:,} / {self.limit_tpm:,} ({tpm_pct:.0f}%)")

        self.bar_tpd.setValue(min(tpd_count, self.limit_tpd))
        tpd_pct = (tpd_count / self.limit_tpd * 100) if self.limit_tpd > 0 else 0
        self.lbl_tpd_val.setText(f"{tpd_count:,} / {self.limit_tpd:,} ({tpd_pct:.1f}%)")

        # Color-code progress bars depending on usage percentage
        self._style_progress_bar(self.bar_rpm, rpm_pct)
        self._style_progress_bar(self.bar_rpd, rpd_pct)
        self._style_progress_bar(self.bar_tpm, tpm_pct)
        self._style_progress_bar(self.bar_tpd, tpd_pct)

        # Update Offload Ratio Summary
        total_inferences = local_count + remote_count
        if total_inferences == 0:
            local_ratio = 100.0
            remote_ratio = 0.0
        else:
            local_ratio = (local_count / total_inferences) * 100.0
            remote_ratio = (remote_count / total_inferences) * 100.0

        self.lbl_offload_ratio.setText(f"{local_ratio:.1f}% LOCAL OFFLOAD")
        self.lbl_offload_stats.setText(
            f"Local: {local_count} reqs ({local_ratio:.1f}%) | Remote: {remote_count} reqs ({remote_ratio:.1f}%)"
        )
        self.bar_offload.setValue(int(local_ratio))

    def _style_progress_bar(self, bar: QProgressBar, pct: float) -> None:
        """Apply dynamic color threshold styling to progress bars."""
        color = STATUS_ACTIVE if pct < 70.0 else (STATUS_PAUSED if pct < 90.0 else STATUS_ERROR)
        bar.setStyleSheet(
            f"QProgressBar {{ background-color: {BG_DIFF_BOX}; border: 1px solid {BORDER_SUBTLE}; border-radius: 3px; }}"
            f"QProgressBar::chunk {{ background-color: {color}; border-radius: 3px; }}"
        )

    # -------------------------------------------------------------------------
    # AI Model Performance Matrix Table Calculation
    # -------------------------------------------------------------------------

    def _update_model_matrix(self) -> None:
        """Aggregate model performance matrix (Total, Avg, P95, Throughput, Flags)."""
        grouped: Dict[str, List[AIRequestRecord]] = {}
        for r in self._requests:
            grouped.setdefault(r.model_name, []).append(r)

        pal = theme_manager.get_palette()
        text_pri = QColor(pal.get("TEXT_PRIMARY", "#0F172A" if theme_manager.current_mode == "light" else "#F8FAFC"))
        text_sec = QColor(pal.get("TEXT_SECONDARY", "#475569" if theme_manager.current_mode == "light" else "#94A3B8"))
        status_act = QColor(pal.get("STATUS_ACTIVE", "#10B981"))
        status_pau = QColor(pal.get("STATUS_PAUSED", "#F59E0B"))
        text_muted = QColor(pal.get("TEXT_MUTED", "#64748B"))

        self.table_matrix.setRowCount(len(grouped))
        for row_idx, (m_name, reqs) in enumerate(grouped.items()):
            req_type = reqs[0].request_type
            exec_type = reqs[0].execution_type
            total_reqs = len(reqs)

            # Latency calculations
            latencies = sorted(r.latency_ms for r in reqs)
            avg_lat = sum(latencies) / total_reqs if total_reqs > 0 else 0.0
            p95_idx = int(math.ceil(0.95 * total_reqs)) - 1
            p95_lat = latencies[max(0, min(p95_idx, total_reqs - 1))] if total_reqs > 0 else 0.0

            # Throughput calculation
            total_tokens = sum(r.token_usage for r in reqs)
            total_sec = sum(r.latency_ms for r in reqs) / 1000.0
            if total_sec > 0 and total_tokens > 0:
                tps = total_tokens / total_sec
                throughput_str = f"{tps:.1f} tok/s"
            elif total_sec > 0 and req_type == "STT":
                words = sum(len(r.snippet.split()) for r in reqs)
                wps = words / total_sec
                throughput_str = f"{wps:.1f} w/s"
            else:
                throughput_str = "--"

            # Flag trigger rate (corrections / errors detected)
            flagged_count = sum(1 for r in reqs if r.flagged or r.status == "ERROR")
            flag_rate = (flagged_count / total_reqs * 100.0) if total_reqs > 0 else 0.0

            # 0. Model Name
            item_m = QTableWidgetItem(m_name)
            item_m.setFont(QFont(FONT_MONO, 9, QFont.Weight.Bold))
            item_m.setForeground(text_pri)
            self.table_matrix.setItem(row_idx, 0, item_m)

            # 1. Type
            item_t = QTableWidgetItem(req_type)
            item_t.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_t.setFont(QFont(FONT_UI, 9))
            item_t.setForeground(text_sec)
            self.table_matrix.setItem(row_idx, 1, item_t)

            # 2. Execution Type Badge
            badge_color = pal.get("STATUS_ACTIVE", "#10B981") if exec_type == "LOCAL" else pal.get("ACCENT_PRIMARY", "#4F46E5")
            item_e = QTableWidgetItem(f"[{exec_type}]")
            item_e.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_e.setFont(QFont(FONT_MONO, 9, QFont.Weight.Bold))
            item_e.setForeground(QColor(badge_color))
            self.table_matrix.setItem(row_idx, 2, item_e)

            # 3. Total Requests
            item_c = QTableWidgetItem(str(total_reqs))
            item_c.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_c.setFont(QFont(FONT_MONO, 9))
            item_c.setForeground(text_pri)
            self.table_matrix.setItem(row_idx, 3, item_c)

            # 4. Avg Latency
            item_avg = QTableWidgetItem(f"{avg_lat:.1f} ms")
            item_avg.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            item_avg.setFont(QFont(FONT_MONO, 9))
            item_avg.setForeground(status_act if avg_lat < 400 else status_pau)
            self.table_matrix.setItem(row_idx, 4, item_avg)

            # 5. P95 Latency
            item_p95 = QTableWidgetItem(f"{p95_lat:.1f} ms")
            item_p95.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            item_p95.setFont(QFont(FONT_MONO, 9))
            item_p95.setForeground(status_act if p95_lat < 600 else status_pau)
            self.table_matrix.setItem(row_idx, 5, item_p95)

            # 6. Throughput
            item_thru = QTableWidgetItem(throughput_str)
            item_thru.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_thru.setFont(QFont(FONT_MONO, 9))
            item_thru.setForeground(text_pri)
            self.table_matrix.setItem(row_idx, 6, item_thru)

            # 7. Flag Trigger Rate
            item_flag = QTableWidgetItem(f"{flag_rate:.1f}%")
            item_flag.setTextAlignment(Qt.AlignmentFlag.AlignCenter)
            item_flag.setFont(QFont(FONT_MONO, 9, QFont.Weight.Bold))
            item_flag.setForeground(status_pau if flag_rate > 0 else text_muted)
            self.table_matrix.setItem(row_idx, 7, item_flag)

    # -------------------------------------------------------------------------
    # Actions & Public Queries
    # -------------------------------------------------------------------------

    def clear_logs(self) -> None:
        """Clear all in-memory AI requests and refresh tables."""
        self._requests.clear()
        self._apply_filters()
        self._recalculate_quotas()
        self._update_model_matrix()
        self.drawer.lbl_title.setText("PAYLOAD INSPECTOR: Select a request row above")
        self.drawer.edit_prompt.clear()
        self.drawer.edit_resp.clear()

    def export_csv(self) -> Optional[str]:
        """Export in-memory request records to a CSV file."""
        if not self._requests:
            return None

        default_filename = f"ai_requests_audit_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
        file_path, _ = QFileDialog.getSaveFileName(
            self,
            "Export AI Telemetry Audit CSV",
            default_filename,
            "CSV Files (*.csv);;All Files (*)",
        )

        if not file_path:
            return None

        try:
            with open(file_path, mode="w", newline="", encoding="utf-8") as f:
                writer = csv.writer(f)
                writer.writerow([
                    "Request_ID",
                    "Timestamp",
                    "Type",
                    "Model_Name",
                    "Execution_Type",
                    "Latency_ms",
                    "Tokens_Used",
                    "Status",
                    "Flagged",
                    "Snippet",
                    "Prompt_Payload",
                    "Response_Payload",
                ])
                for r in self._requests:
                    writer.writerow([
                        r.request_id,
                        r.timestamp.isoformat(),
                        r.request_type,
                        r.model_name,
                        r.execution_type,
                        f"{r.latency_ms:.1f}",
                        r.token_usage,
                        r.status,
                        r.flagged,
                        r.snippet,
                        r.prompt_payload,
                        r.response_payload,
                    ])
            return file_path
        except Exception:
            return None

    def get_requests(self) -> List[AIRequestRecord]:
        """Return shallow copy of all recorded AI requests."""
        return list(self._requests)

    def get_quota_metrics(self) -> Dict[str, Any]:
        """Return snapshot dictionary of quota metrics."""
        return {
            "rpm": self.bar_rpm.value(),
            "limit_rpm": self.limit_rpm,
            "rpd": self.bar_rpd.value(),
            "limit_rpd": self.limit_rpd,
            "tpm": self.bar_tpm.value(),
            "limit_tpm": self.limit_tpm,
            "tpd": self.bar_tpd.value(),
            "limit_tpd": self.limit_tpd,
            "offload_ratio": self.bar_offload.value(),
        }

    def refresh_theme(self) -> None:
        """Update tables and drawer for active theme."""
        pal = theme_manager.create_qpalette()
        if hasattr(self, "table_requests"):
            self.table_requests.setPalette(pal)
        if hasattr(self, "table_matrix"):
            self.table_matrix.setPalette(pal)
        if hasattr(self, "drawer") and hasattr(self.drawer, "refresh_theme"):
            self.drawer.refresh_theme()
        if hasattr(self, "_apply_filters"):
            self._apply_filters()
        if hasattr(self, "_update_model_matrix"):
            self._update_model_matrix()


# View Alias for contract consistency
AIRequestsInspectorView = AIAnalyticsView
