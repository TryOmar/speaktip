"""
AI Telemetry Inspector Drawer
==============================
Collapsible monospace code drawer displaying the exact system prompt,
user sentence payload, raw AI response, and millisecond latency.
Strictly zero emojis.
"""

from __future__ import annotations

from typing import Optional
from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QLabel,
    QPlainTextEdit,
    QPushButton,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from src.contracts import AITelemetryRecord
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_ELEVATED,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_ERROR,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
    theme_manager,
)


class AIInspectorDrawer(QFrame):
    """Monospace code drawer displaying prompt payload and raw LLM response."""

    def __init__(self, record: Optional[AITelemetryRecord] = None, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.record = record

        self.setObjectName("AIInspectorDrawer")

        layout = QVBoxLayout(self)
        layout.setContentsMargins(6, 6, 6, 6)
        layout.setSpacing(6)

        # Tab widget for Prompt vs Raw Response
        self.tabs = QTabWidget()

        # --- Tab 1: Prompt Sent ---
        tab_prompt = QWidget()
        l_prompt = QVBoxLayout(tab_prompt)
        l_prompt.setContentsMargins(6, 6, 6, 6)
        l_prompt.setSpacing(4)

        bar_p = QHBoxLayout()
        lbl_p_info = QLabel("SYSTEM & USER PROMPT PAYLOAD")
        lbl_p_info.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 10px; font-weight: 700;")
        bar_p.addWidget(lbl_p_info)
        bar_p.addStretch()

        copy_p_btn = QPushButton("COPY")
        copy_p_btn.setProperty("class", "btnSecondary")
        copy_p_btn.setFixedHeight(22)
        copy_p_btn.setIcon(get_icon("fa5s.copy", color=TEXT_SECONDARY, scale_factor=0.7))
        copy_p_btn.clicked.connect(self._copy_prompt)
        bar_p.addWidget(copy_p_btn)
        l_prompt.addLayout(bar_p)

        self.edit_prompt = QPlainTextEdit()
        self.edit_prompt.setReadOnly(True)
        self.edit_prompt.setFixedHeight(120)
        self.edit_prompt.setStyleSheet(self._editor_style())
        l_prompt.addWidget(self.edit_prompt)
        self.tabs.addTab(tab_prompt, "PROMPT SENT")

        # --- Tab 2: Raw Response ---
        tab_resp = QWidget()
        l_resp = QVBoxLayout(tab_resp)
        l_resp.setContentsMargins(6, 6, 6, 6)
        l_resp.setSpacing(4)

        bar_r = QHBoxLayout()
        self.lbl_model_info = QLabel("MODEL: -- | LATENCY: --")
        self.lbl_model_info.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 10px; font-weight: 700;")
        bar_r.addWidget(self.lbl_model_info)
        bar_r.addStretch()

        copy_r_btn = QPushButton("COPY")
        copy_r_btn.setProperty("class", "btnSecondary")
        copy_r_btn.setFixedHeight(22)
        copy_r_btn.setIcon(get_icon("fa5s.copy", color=TEXT_SECONDARY, scale_factor=0.7))
        copy_r_btn.clicked.connect(self._copy_response)
        bar_r.addWidget(copy_r_btn)
        l_resp.addLayout(bar_r)

        self.edit_resp = QPlainTextEdit()
        self.edit_resp.setReadOnly(True)
        self.edit_resp.setFixedHeight(120)
        self.edit_resp.setStyleSheet(self._editor_style())
        l_resp.addWidget(self.edit_resp)
        self.tabs.addTab(tab_resp, "RAW RESPONSE")

        layout.addWidget(self.tabs)
        self.refresh_theme()

        if record:
            self.update_record(record)

    def refresh_theme(self) -> None:
        """Update container styling, tabs, and editors to match active theme."""
        pal = theme_manager.get_palette()
        bg_diff = pal.get("BG_DIFF_BOX", "#0E1525")
        border_subtle = pal.get("BORDER_SUBTLE", "#1E293B")
        bg_window = pal.get("BG_WINDOW", "#0B0F17")
        bg_rail = pal.get("BG_RAIL", "#0E131F")
        bg_card = pal.get("BG_CARD", "#131B2E")
        text_pri = pal.get("TEXT_PRIMARY", "#F8FAFC")
        text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
        accent = pal.get("ACCENT_PRIMARY", "#4F46E5")

        self.setStyleSheet(
            f"""
            QFrame#AIInspectorDrawer {{
                background-color: {bg_diff};
                border: 1px solid {border_subtle};
                border-radius: 6px;
                padding: 6px;
            }}
            """
        )
        self.tabs.setStyleSheet(
            f"""
            QTabWidget::pane {{
                border: 1px solid {border_subtle};
                background: {bg_window};
                border-radius: 4px;
            }}
            QTabBar::tab {{
                background: {bg_rail};
                color: {text_sec};
                padding: 4px 10px;
                margin-right: 2px;
                border: 1px solid {border_subtle};
                border-bottom: none;
                border-top-left-radius: 4px;
                border-top-right-radius: 4px;
                font-size: 10px;
                font-weight: 700;
            }}
            QTabBar::tab:selected {{
                background: {bg_card};
                color: {text_pri};
                border-bottom: 2px solid {accent};
            }}
            """
        )
        ed_style = self._editor_style()
        self.edit_prompt.setStyleSheet(ed_style)
        self.edit_resp.setStyleSheet(ed_style)

    def _editor_style(self) -> str:
        pal = theme_manager.get_palette()
        bg_window = pal.get("BG_WINDOW", "#0B0F17")
        border_subtle = pal.get("BORDER_SUBTLE", "#1E293B")
        editor_text = pal.get("DIFF_INS_TEXT", pal.get("STATUS_ACTIVE", "#34D399"))
        return (
            "QPlainTextEdit {"
            f"background-color: {bg_window};"
            f"color: {editor_text};"
            "font-family: 'Cascadia Code', 'Consolas', monospace;"
            "font-size: 11px;"
            f"border: 1px solid {border_subtle};"
            "border-radius: 4px;"
            "padding: 4px;"
            "}"
        )

    def update_record(self, record: AITelemetryRecord) -> None:
        """Populate drawer with telemetry data."""
        self.record = record
        prompt_text = (
            f"=== SYSTEM PROMPT ===\n{record.system_prompt}\n\n"
            f"=== USER INPUT ===\n{record.user_prompt or record.raw_transcript}"
        )
        self.edit_prompt.setPlainText(prompt_text)

        self.lbl_model_info.setText(
            f"MODEL: {record.model_name or 'LLM'} | STATUS: {record.ai_status} | "
            f"LATENCY: {record.latency_ms} ms"
        )
        self.edit_resp.setPlainText(record.raw_response or (f"[{record.ai_status}] {record.skip_reason or ''}"))

    def _copy_prompt(self) -> None:
        QApplication.clipboard().setText(self.edit_prompt.toPlainText())

    def _copy_response(self) -> None:
        QApplication.clipboard().setText(self.edit_resp.toPlainText())
