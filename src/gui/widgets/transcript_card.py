"""
Transcript Card Widget
======================
Studio-grade card representing a single transcribed utterance with
color-coded latency, AI audit status pill, right-click context menu,
and an integrated expandable AIInspectorDrawer.
Strictly zero emojis.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Optional
from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QLabel,
    QMenu,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from src.contracts import AITelemetryRecord, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_ELEVATED,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
)
from src.gui.widgets.ai_inspector import AIInspectorDrawer


class TranscriptCard(QFrame):
    """Interactive card displaying an utterance and its AI audit inspection drawer."""

    def __init__(
        self,
        segment: TranscriptSegment,
        is_latest: bool = False,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.segment = segment
        self.telemetry_record: Optional[AITelemetryRecord] = None

        self.setMaximumWidth(760)
        self.setStyleSheet(
            f"""
            QFrame#cardFrame {{
                background-color: {BG_SURFACE};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 8px;
            }}
            QFrame#cardFrame:hover {{
                border: 1px solid {ACCENT_PRIMARY};
            }}
            """
        )
        self.setObjectName("cardFrame")
        self.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.customContextMenuRequested.connect(self._show_context_menu)

        layout = QVBoxLayout(self)
        layout.setContentsMargins(10, 8, 10, 8)
        layout.setSpacing(6)

        # 1. Header Meta Bar
        meta_row = QHBoxLayout()
        meta_row.setSpacing(8)

        # Timestamp
        time_str = segment.timestamp.strftime("%H:%M:%S")
        self.time_lbl = QLabel(time_str)
        self.time_lbl.setStyleSheet("color: #9CA3AF; font-size: 11px; font-family: monospace;")
        meta_row.addWidget(self.time_lbl)

        # Language Tag
        self.lang_lbl = QLabel(f"[{segment.detected_language.upper()}]")
        self.lang_lbl.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-size: 11px; font-weight: 700; font-family: monospace;")
        meta_row.addWidget(self.lang_lbl)

        # Latency (Color-Coded)
        lat = segment.inference_latency_ms
        lat_color = STATUS_ACTIVE if lat < 400 else (STATUS_PAUSED if lat <= 900 else STATUS_ERROR)
        self.lat_lbl = QLabel(f"{lat:.0f} ms")
        self.lat_lbl.setStyleSheet(f"color: {lat_color}; font-size: 11px; font-weight: 700; font-family: monospace;")
        meta_row.addWidget(self.lat_lbl)

        # LATEST Badge
        self.latest_badge = QLabel("LATEST")
        self.latest_badge.setStyleSheet(
            "background-color: #3B82F6; color: #FFFFFF; font-size: 9px; font-weight: 800; "
            "padding: 1px 6px; border-radius: 3px; letter-spacing: 0.5px;"
        )
        self.latest_badge.setVisible(is_latest)
        meta_row.addWidget(self.latest_badge)

        # AI Status Badge (Default PENDING or REVIEWED)
        self.ai_status_badge = QLabel("AI PENDING...")
        self.ai_status_badge.setStyleSheet(
            "background-color: rgba(59, 130, 246, 0.15); color: #3B82F6; "
            "border: 1px solid rgba(59, 130, 246, 0.4); border-radius: 4px; "
            "padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: monospace;"
        )
        meta_row.addWidget(self.ai_status_badge)

        meta_row.addStretch()

        # Inspect Toggle Button
        self.inspect_btn = QPushButton("</> INSPECT")
        self.inspect_btn.setStyleSheet(
            f"""
            QPushButton {{
                background-color: {BG_PRIMARY};
                color: {TEXT_SECONDARY};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 4px;
                padding: 2px 8px;
                font-size: 10px;
                font-weight: 700;
                font-family: monospace;
            }}
            QPushButton:hover {{
                border-color: {ACCENT_PRIMARY};
                color: {ACCENT_PRIMARY};
            }}
            """
        )
        self.inspect_btn.clicked.connect(self.toggle_inspector)
        meta_row.addWidget(self.inspect_btn)

        layout.addLayout(meta_row)

        # 2. Main Utterance Text
        self.text_lbl = QLabel(segment.text)
        self.text_lbl.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 13px; line-height: 1.4;")
        self.text_lbl.setWordWrap(True)
        self.text_lbl.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        layout.addWidget(self.text_lbl)

        # 3. Collapsible AI Inspector Drawer
        self.inspector_drawer = AIInspectorDrawer(parent=self)
        self.inspector_drawer.hide()
        layout.addWidget(self.inspector_drawer)

    def set_latest(self, is_latest: bool) -> None:
        """Update visibility of the LATEST badge."""
        self.latest_badge.setVisible(is_latest)

    def update_telemetry(self, record: AITelemetryRecord) -> None:
        """Update AI status pill and populate the inspector drawer."""
        self.telemetry_record = record
        self.inspector_drawer.update_record(record)

        status = record.ai_status
        if status == "REVIEWED":
            lat_str = f" • {record.latency_ms}ms" if record.latency_ms > 0 else ""
            self.ai_status_badge.setText(f"AI REVIEWED{lat_str}")
            self.ai_status_badge.setStyleSheet(
                "background-color: rgba(16, 185, 129, 0.15); color: #10B981; "
                "border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 4px; "
                "padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: monospace;"
            )
        elif status == "SKIPPED":
            reason = record.skip_reason or "Bypassed"
            self.ai_status_badge.setText(f"AI SKIPPED • {reason}")
            self.ai_status_badge.setStyleSheet(
                "background-color: rgba(107, 114, 128, 0.15); color: #9CA3AF; "
                "border: 1px solid rgba(107, 114, 128, 0.4); border-radius: 4px; "
                "padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: monospace;"
            )
        elif status == "ERROR":
            self.ai_status_badge.setText("AI ERROR")
            self.ai_status_badge.setStyleSheet(
                "background-color: rgba(239, 68, 68, 0.15); color: #EF4444; "
                "border: 1px solid rgba(239, 68, 68, 0.4); border-radius: 4px; "
                "padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: monospace;"
            )
        else:
            self.ai_status_badge.setText("AI PENDING...")
            self.ai_status_badge.setStyleSheet(
                "background-color: rgba(59, 130, 246, 0.15); color: #3B82F6; "
                "border: 1px solid rgba(59, 130, 246, 0.4); border-radius: 4px; "
                "padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: monospace;"
            )

    def toggle_inspector(self) -> None:
        """Toggle visibility of the collapsible AI inspection drawer."""
        if self.inspector_drawer.isVisible():
            self.inspector_drawer.hide()
            self.inspect_btn.setStyleSheet(
                f"""
                QPushButton {{
                    background-color: {BG_PRIMARY};
                    color: {TEXT_SECONDARY};
                    border: 1px solid {BORDER_SUBTLE};
                    border-radius: 4px;
                    padding: 2px 8px;
                    font-size: 10px;
                    font-weight: 700;
                    font-family: monospace;
                }}
                """
            )
        else:
            self.inspector_drawer.show()
            self.inspect_btn.setStyleSheet(
                f"""
                QPushButton {{
                    background-color: {ACCENT_PRIMARY};
                    color: #FFFFFF;
                    border: 1px solid {ACCENT_PRIMARY};
                    border-radius: 4px;
                    padding: 2px 8px;
                    font-size: 10px;
                    font-weight: 700;
                    font-family: monospace;
                }}
                """
            )

    def _show_context_menu(self, pos) -> None:
        """Show rich right-click context menu."""
        menu = QMenu(self)
        menu.setStyleSheet(
            """
            QMenu {
                background-color: #111827;
                color: #F9FAFB;
                border: 1px solid #263042;
                border-radius: 6px;
                padding: 4px;
            }
            QMenu::item {
                padding: 6px 18px 6px 10px;
                border-radius: 4px;
                font-size: 11px;
                font-weight: 600;
            }
            QMenu::item:selected {
                background-color: #1F2937;
                color: #3B82F6;
            }
            """
        )

        act_copy = menu.addAction(get_icon("fa5s.copy", color=TEXT_SECONDARY), "Copy Utterance")
        act_inspect = menu.addAction(get_icon("fa5s.code", color=ACCENT_PRIMARY), "Inspect AI Prompt & Response")
        act_reeval = menu.addAction(get_icon("fa5s.redo", color=STATUS_PAUSED), "Re-evaluate with Coach")
        act_bookmark = menu.addAction(get_icon("fa5s.bookmark", color="#F59E0B"), "Bookmark to Starred")

        chosen = menu.exec(self.mapToGlobal(pos))
        if chosen == act_copy:
            QApplication.clipboard().setText(self.segment.text)
        elif chosen == act_inspect:
            self.toggle_inspector()
        elif chosen == act_reeval:
            bridge.request_re_evaluate.emit(self.segment.text)
        elif chosen == act_bookmark:
            self._save_bookmark()

    def _save_bookmark(self) -> None:
        """Save this utterance to logs/starred_corrections.json."""
        logs_dir = Path(__file__).resolve().parent.parent.parent.parent / "logs"
        logs_dir.mkdir(parents=True, exist_ok=True)
        starred_file = logs_dir / "starred_corrections.json"

        data = []
        if starred_file.exists():
            try:
                data = json.loads(starred_file.read_text(encoding="utf-8"))
            except Exception:
                data = []

        item = {
            "time": self.segment.timestamp.strftime("%Y-%m-%d %H:%M:%S"),
            "text": self.segment.text,
            "language": self.segment.detected_language,
        }
        if item not in data:
            data.append(item)
            starred_file.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
