"""
Transcript Card Widget — 3-State Progressive Disclosure
======================================================
Studio-grade card representing a single transcribed utterance with:
  State 1: Fluent / Verified (Clean, collapsed, 1px border)
  State 2: Flagged with Upgrade (3px solid left accent, pinpoint text underline, BiDi-isolated Arabic, count pill)
  State 3: Expanded with Coach Insight & Telemetry Drawer (Replacement, rule, copy/star, telemetry strip)
Strictly zero emojis.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
from typing import Optional

from PySide6.QtCore import QEasingCurve, QPropertyAnimation, Qt
from PySide6.QtGui import QKeyEvent, QMouseEvent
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

from src.contracts import AITelemetryRecord, CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_CANVAS,
    BG_ELEVATED,
    BG_INPUT,
    BG_SURFACE,
    BORDER_SUBTLE,
    FONT_MONO,
    FONT_UI,
    STATUS_AMBER,
    STATUS_CRIMSON,
    STATUS_EMERALD,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
    theme_manager,
)
from src.gui.widgets.ai_inspector import AIInspectorDrawer


def format_bilingual_utterance_html(
    text: str,
    error_span: str = "",
    arabic_clause: str = "",
) -> str:
    """Renders inline pinpoint error highlighting alongside BiDi-isolated Egyptian Arabic."""
    # Auto-detect Arabic clause if not explicitly supplied
    if not arabic_clause:
        ar_matches = re.findall(r"[\u0600-\u06FF\s]+", text)
        ar_matches = [m.strip() for m in ar_matches if len(m.strip()) > 1]
        if ar_matches:
            arabic_clause = ar_matches[0]

    content = text
    pal = theme_manager.get_palette()
    pill_bg = pal.get("BG_PILL", "#161F30")
    text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
    text_pri = pal.get("TEXT_PRIMARY", "#F8FAFC")

    # BiDi isolation capsule for Egyptian Arabic
    if arabic_clause and arabic_clause in content:
        capsule = (
            f'\u2068<span style="background-color: {pill_bg}; color: {text_sec}; '
            f'font-family: \'IBM Plex Sans Arabic\', sans-serif; font-size: 13px; '
            f'padding: 1px 6px; border-radius: 4px;">{arabic_clause}</span>\u2069'
        )
        content = content.replace(arabic_clause, capsule)

    # Pinpoint subtle amber highlight on error span
    if error_span and error_span in content:
        highlight = (
            f'<span style="background-color: rgba(245, 158, 11, 0.14); '
            f'color: #FBBF24; border-bottom: 1px dotted #F59E0B; padding: 0 2px;">'
            f'{error_span}</span>'
        )
        content = content.replace(error_span, highlight)

    return (
        f'<span style="color: {text_pri}; font-family: {FONT_UI}; '
        f'font-size: 14px; line-height: 22px;">{content}</span>'
    )


class TranscriptCard(QFrame):
    """3-State progressive disclosure sentence card with BiDi isolation and coach insight."""

    def __init__(
        self,
        segment: TranscriptSegment,
        is_latest: bool = False,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.segment = segment
        self.feedback: Optional[CoachFeedback] = None
        self.telemetry_record: Optional[AITelemetryRecord] = None
        self.card_state: str = "fluent"  # "fluent", "grammar-flag", "style-flag"
        self.is_expanded: bool = False
        self.is_starred: bool = False

        self.setObjectName("SentenceCard")
        self.setProperty("state", "fluent")
        self.setMaximumWidth(820)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self._apply_style()

        self.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.customContextMenuRequested.connect(self._show_context_menu)

        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(14, 10, 14, 10)
        main_layout.setSpacing(6)

        # ── 1. Top Bar: Timestamp + Utterance + Count Pill + Status ──
        top_row = QHBoxLayout()
        top_row.setSpacing(10)

        # Timestamp
        time_str = segment.timestamp.strftime("%H:%M:%S")
        self.time_lbl = QLabel(time_str)
        self.time_lbl.setStyleSheet(f"color: {TEXT_MUTED}; font-size: 11px; font-family: {FONT_MONO};")
        top_row.addWidget(self.time_lbl)

        # Latency readout
        lat = segment.inference_latency_ms
        lat_color = STATUS_EMERALD if lat < 400 else (STATUS_AMBER if lat <= 900 else STATUS_CRIMSON)
        self.lat_lbl = QLabel(f"{lat:.0f} ms")
        self.lat_lbl.setStyleSheet(f"color: {lat_color}; font-size: 11px; font-weight: 600; font-family: {FONT_MONO};")
        top_row.addWidget(self.lat_lbl)

        top_row.addStretch()

        # Count Pill (Visible in State 2/3: "1 ▲" or "1 ▼")
        self.count_pill = QLabel("1 ▲")
        self.count_pill.setStyleSheet(
            f"background-color: rgba(245, 158, 11, 0.15); color: {STATUS_AMBER}; "
            f"border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 4px; "
            f"padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: {FONT_MONO};"
        )
        self.count_pill.hide()
        top_row.addWidget(self.count_pill)

        # LATEST Badge
        self.latest_badge = QLabel("LATEST")
        self.latest_badge.setStyleSheet(
            f"background-color: {ACCENT_PRIMARY}; color: #FFFFFF; font-size: 9px; font-weight: 800; "
            "padding: 1px 6px; border-radius: 3px; letter-spacing: 0.5px;"
        )
        self.latest_badge.setVisible(is_latest)
        top_row.addWidget(self.latest_badge)

        # AI Status Pill
        self.ai_status_badge = QLabel("AI PENDING...")
        self.ai_status_badge.setStyleSheet(
            f"background-color: rgba(99, 102, 241, 0.15); color: {ACCENT_PRIMARY}; "
            f"border: 1px solid rgba(99, 102, 241, 0.35); border-radius: 4px; "
            f"padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: {FONT_MONO};"
        )
        top_row.addWidget(self.ai_status_badge)

        main_layout.addLayout(top_row)

        # ── 2. Utterance Text (with BiDi isolate & HTML diff) ──
        self.text_lbl = QLabel()
        self.text_lbl.setTextFormat(Qt.TextFormat.RichText)
        self.text_lbl.setWordWrap(True)
        self.text_lbl.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self._refresh_text_display()
        main_layout.addWidget(self.text_lbl)

        # ── 3. Expanded Coach Insight & Telemetry Drawer (State 3) ──
        self.insight_drawer = QFrame()
        self.insight_drawer.setObjectName("InsightDrawer")
        self.insight_drawer.setStyleSheet(
            f"""
            QFrame#InsightDrawer {{
                background-color: {BG_ELEVATED};
                border-top: 1px solid {BORDER_SUBTLE};
                border-radius: 6px;
                padding: 10px;
            }}
            """
        )
        self.insight_drawer.hide()

        drawer_layout = QVBoxLayout(self.insight_drawer)
        drawer_layout.setContentsMargins(8, 8, 8, 8)
        drawer_layout.setSpacing(8)

        # Action bar: Category + [Copy (C)] + [Star (S)]
        action_row = QHBoxLayout()
        self.insight_title = QLabel("GRAMMAR CORRECTION")
        self.insight_title.setStyleSheet(
            f"color: {STATUS_AMBER}; font-size: 10px; font-weight: 700; letter-spacing: 0.7px;"
        )
        action_row.addWidget(self.insight_title)
        action_row.addStretch()

        self.btn_copy = QPushButton("Copy (C)")
        self.btn_copy.setFixedHeight(22)
        self.btn_copy.setStyleSheet(self._button_style())
        self.btn_copy.clicked.connect(self._copy_native_phrasing)
        action_row.addWidget(self.btn_copy)

        self.btn_star = QPushButton("Star (S)")
        self.btn_star.setFixedHeight(22)
        self.btn_star.setStyleSheet(self._button_style())
        self.btn_star.clicked.connect(self._save_bookmark)
        action_row.addWidget(self.btn_star)

        self.btn_inspect = QPushButton("</> Prompt")
        self.btn_inspect.setFixedHeight(22)
        self.btn_inspect.setStyleSheet(self._button_style())
        self.btn_inspect.clicked.connect(self.toggle_raw_inspector)
        action_row.addWidget(self.btn_inspect)

        drawer_layout.addLayout(action_row)

        # Correction Recommendation
        self.rec_lbl = QLabel("")
        self.rec_lbl.setStyleSheet(f"color: {STATUS_EMERALD}; font-size: 13px; font-weight: 600;")
        self.rec_lbl.setWordWrap(True)
        drawer_layout.addWidget(self.rec_lbl)

        # Rule / Reason
        self.rule_lbl = QLabel("")
        self.rule_lbl.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 12px; line-height: 1.4;")
        self.rule_lbl.setWordWrap(True)
        drawer_layout.addWidget(self.rule_lbl)

        # Native Phrasing Alternative
        self.native_box = QWidget()
        native_layout = QVBoxLayout(self.native_box)
        native_layout.setContentsMargins(0, 4, 0, 0)
        native_layout.setSpacing(2)

        native_header = QLabel("NATIVE PHRASING UPGRADE")
        native_header.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-size: 10px; font-weight: 700; letter-spacing: 0.7px;")
        native_layout.addWidget(native_header)

        self.native_lbl = QLabel("")
        self.native_lbl.setStyleSheet(f"color: {TEXT_PRIMARY}; font-size: 13px; font-weight: 500;")
        self.native_lbl.setWordWrap(True)
        native_layout.addWidget(self.native_lbl)
        drawer_layout.addWidget(self.native_box)

        # Monospace Telemetry Strip
        self.telemetry_strip = QLabel("VAD: --  •  WHISPER: --  •  LLM: --  •  TOKENS: --")
        self.telemetry_strip.setStyleSheet(
            f"font-family: {FONT_MONO}; font-size: 10px; color: {TEXT_MUTED}; "
            f"background-color: {BG_INPUT}; padding: 6px 10px; border-radius: 4px; "
            f"border: 1px solid {BORDER_SUBTLE};"
        )
        drawer_layout.addWidget(self.telemetry_strip)

        # Raw AI Prompt / Response Drawer
        self.inspector_drawer = AIInspectorDrawer(parent=self)
        self.inspector_drawer.hide()
        drawer_layout.addWidget(self.inspector_drawer)

        main_layout.addWidget(self.insight_drawer)

    def _button_style(self) -> str:
        return f"""
        QPushButton {{
            background-color: {BG_SURFACE};
            color: {TEXT_SECONDARY};
            border: 1px solid {BORDER_SUBTLE};
            border-radius: 4px;
            padding: 2px 8px;
            font-size: 10px;
            font-weight: 600;
        }}
        QPushButton:hover {{
            background-color: {BG_CANVAS};
            color: {TEXT_PRIMARY};
            border-color: {ACCENT_PRIMARY};
        }}
        """

    def _apply_style(self) -> None:
        self.setProperty("state", self.card_state)
        pal = theme_manager.get_palette()
        bg_card = pal.get("BG_CARD", "#131B2E")
        bg_hover = pal.get("BG_CARD_HOVER", "#182238")
        border_subtle = pal.get("BORDER_SUBTLE", "#1E293B")
        status_amber = pal.get("STATUS_PAUSED", "#F59E0B")
        accent = pal.get("ACCENT_PRIMARY", "#4F46E5")

        if self.card_state == "grammar-flag":
            border_left = f"3px solid {status_amber}"
        elif self.card_state == "style-flag":
            border_left = f"3px solid {accent}"
        else:
            border_left = f"1px solid {border_subtle}"

        self.setStyleSheet(
            f"""
            QFrame#SentenceCard {{
                background-color: {bg_card};
                border: 1px solid {border_subtle};
                border-left: {border_left};
                border-radius: 6px;
            }}
            QFrame#SentenceCard:hover {{
                background-color: {bg_hover};
                border-color: {border_subtle};
                border-left: {border_left};
            }}
            QFrame#SentenceCard:focus {{
                border-color: {accent};
                border-left: {border_left};
            }}
            """
        )

    def _refresh_text_display(self) -> None:
        err_span = self.feedback.error_span if self.feedback and self.feedback.has_error else ""
        html = format_bilingual_utterance_html(self.segment.text, error_span=err_span)
        self.text_lbl.setText(html)

    def set_latest(self, is_latest: bool) -> None:
        """Update visibility of the LATEST badge."""
        self.latest_badge.setVisible(is_latest)

    def set_state(self, new_state: str) -> None:
        """Switch card between 'fluent', 'grammar-flag', or 'style-flag'."""
        self.card_state = new_state
        self._apply_style()
        if new_state != "fluent":
            self.count_pill.show()
            self.count_pill.setText("1 ▼" if self.is_expanded else "1 ▲")
        else:
            self.count_pill.hide()

    def update_feedback(self, feedback: CoachFeedback) -> None:
        """Ingest coach feedback: transition to State 2 or State 3 if error flagged."""
        self.feedback = feedback
        if feedback.has_error:
            cat = (feedback.category or "").lower()
            if "style" in cat or "phras" in cat:
                self.set_state("style-flag")
                self.insight_title.setText("NATIVE PHRASING UPGRADE")
                self.insight_title.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-size: 10px; font-weight: 700; letter-spacing: 0.7px;")
            else:
                self.set_state("grammar-flag")
                self.insight_title.setText("GRAMMAR CORRECTION")
                self.insight_title.setStyleSheet(f"color: {STATUS_AMBER}; font-size: 10px; font-weight: 700; letter-spacing: 0.7px;")

            self.rec_lbl.setText(f'"{feedback.corrected}"')
            self.rule_lbl.setText(feedback.reason)

            if feedback.better_native_alternative:
                self.native_lbl.setText(f'"{feedback.better_native_alternative}"')
                self.native_box.show()
            else:
                self.native_box.hide()
        else:
            self.set_state("fluent")

        self._refresh_text_display()

    apply_coach_feedback = update_feedback

    def update_telemetry(self, record: AITelemetryRecord) -> None:
        """Update AI status pill and telemetry strip."""
        self.telemetry_record = record
        self.inspector_drawer.update_record(record)

        # Update monospace strip
        stt_lat = f"{self.segment.inference_latency_ms:.0f}ms"
        llm_lat = f"{record.latency_ms}ms" if record.latency_ms > 0 else "--"
        tok_str = str(record.tokens_used) if record.tokens_used else "--"
        self.telemetry_strip.setText(
            f"VAD: 550ms  •  WHISPER: {stt_lat}  •  LLM: {llm_lat} ({record.model_name or 'Groq'})  •  TOKENS: {tok_str}"
        )

        status = record.ai_status
        if status == "REVIEWED":
            lat_str = f" • {record.latency_ms}ms" if record.latency_ms > 0 else ""
            self.ai_status_badge.setText(f"AI REVIEWED{lat_str}")
            self.ai_status_badge.setStyleSheet(
                f"background-color: rgba(16, 185, 129, 0.15); color: {STATUS_EMERALD}; "
                f"border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 4px; "
                f"padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: {FONT_MONO};"
            )
        elif status == "SKIPPED":
            reason = record.skip_reason or "Bypassed"
            self.ai_status_badge.setText(f"AI SKIPPED • {reason}")
            self.ai_status_badge.setStyleSheet(
                f"background-color: rgba(100, 116, 139, 0.15); color: {TEXT_MUTED}; "
                f"border: 1px solid rgba(100, 116, 139, 0.3); border-radius: 4px; "
                f"padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: {FONT_MONO};"
            )
        elif status == "ERROR":
            self.ai_status_badge.setText("AI ERROR")
            self.ai_status_badge.setStyleSheet(
                f"background-color: rgba(244, 63, 94, 0.15); color: {STATUS_CRIMSON}; "
                f"border: 1px solid rgba(244, 63, 94, 0.4); border-radius: 4px; "
                f"padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: {FONT_MONO};"
            )
        else:
            self.ai_status_badge.setText("AI PENDING...")
            self.ai_status_badge.setStyleSheet(
                f"background-color: rgba(99, 102, 241, 0.15); color: {ACCENT_PRIMARY}; "
                f"border: 1px solid rgba(99, 102, 241, 0.35); border-radius: 4px; "
                f"padding: 1px 6px; font-size: 10px; font-weight: 700; font-family: {FONT_MONO};"
            )

    def toggle_expand(self) -> None:
        """Toggle expansion of the Coach Insight drawer."""
        self.is_expanded = not self.is_expanded
        self.insight_drawer.setVisible(self.is_expanded)
        if self.card_state != "fluent":
            self.count_pill.setText("1 ▼" if self.is_expanded else "1 ▲")

    def toggle_raw_inspector(self) -> None:
        """Toggle inner monospace AI prompt/response inspector."""
        self.inspector_drawer.setVisible(not self.inspector_drawer.isVisible())

    def toggle_inspector(self) -> None:
        """Public alias for expanding the drawer and inspector."""
        if not self.is_expanded:
            self.toggle_expand()
        self.toggle_raw_inspector()

    def mousePressEvent(self, event: QMouseEvent) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            # Expand drawer on click
            self.toggle_expand()
        super().mousePressEvent(event)

    def keyPressEvent(self, event: QKeyEvent) -> None:
        if event.key() in (Qt.Key.Key_Return, Qt.Key.Key_Enter, Qt.Key.Key_Space):
            self.toggle_expand()
        elif event.key() == Qt.Key.Key_C:
            self._copy_native_phrasing()
        elif event.key() == Qt.Key.Key_S:
            self._save_bookmark()
        else:
            super().keyPressEvent(event)

    def _copy_native_phrasing(self) -> None:
        text_to_copy = ""
        if self.feedback and self.feedback.better_native_alternative:
            text_to_copy = self.feedback.better_native_alternative
        elif self.feedback and self.feedback.corrected:
            text_to_copy = self.feedback.corrected
        else:
            text_to_copy = self.segment.text

        QApplication.clipboard().setText(text_to_copy)
        self.btn_copy.setText("Copied!")
        from PySide6.QtCore import QTimer
        QTimer.singleShot(1500, lambda: self.btn_copy.setText("Copy (C)"))

    def _save_bookmark(self) -> None:
        self.is_starred = not self.is_starred
        logs_dir = Path(__file__).resolve().parent.parent.parent.parent / "logs"
        logs_dir.mkdir(parents=True, exist_ok=True)
        starred_file = logs_dir / "starred_corrections.json"

        data = []
        if starred_file.exists():
            try:
                data = json.loads(starred_file.read_text(encoding="utf-8"))
            except Exception:
                data = []

        if self.is_starred:
            item = {
                "time": self.segment.timestamp.strftime("%Y-%m-%d %H:%M:%S"),
                "text": self.segment.text,
                "language": self.segment.detected_language,
                "corrected": self.feedback.corrected if self.feedback else "",
                "better_native_alternative": self.feedback.better_native_alternative if self.feedback else "",
                "reason": self.feedback.reason if self.feedback else "",
                "status": "STARRED",
            }
            data.append(item)
            starred_file.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
            self.btn_star.setText("Starred!")
        else:
            self.btn_star.setText("Star (S)")

    def _show_context_menu(self, pos) -> None:
        menu = QMenu(self)
        menu.setStyleSheet(
            f"""
            QMenu {{
                background-color: {BG_SURFACE};
                color: {TEXT_PRIMARY};
                border: 1px solid {BORDER_SUBTLE};
                border-radius: 6px;
                padding: 4px;
            }}
            QMenu::item {{
                padding: 6px 18px 6px 10px;
                border-radius: 4px;
                font-size: 11px;
                font-weight: 600;
            }}
            QMenu::item:selected {{
                background-color: {BG_ELEVATED};
                color: {ACCENT_PRIMARY};
            }}
            """
        )

        act_copy = menu.addAction(get_icon("fa5s.copy", color=TEXT_SECONDARY), "Copy Utterance")
        act_copy_upgrade = menu.addAction(get_icon("fa5s.sparkles", color=ACCENT_PRIMARY), "Copy Native Upgrade (C)")
        act_star = menu.addAction(get_icon("fa5s.bookmark", color=STATUS_AMBER), "Star to Journal (S)")
        act_inspect = menu.addAction(get_icon("fa5s.code", color=TEXT_SECONDARY), "Inspect AI Prompt & Response")
        act_reeval = menu.addAction(get_icon("fa5s.redo", color=STATUS_AMBER), "Re-evaluate with Coach")

        chosen = menu.exec(self.mapToGlobal(pos))
        if chosen == act_copy:
            QApplication.clipboard().setText(self.segment.text)
        elif chosen == act_copy_upgrade:
            self._copy_native_phrasing()
        elif chosen == act_star:
            self._save_bookmark()
        elif chosen == act_inspect:
            self.toggle_inspector()
        elif chosen == act_reeval:
            bridge.request_re_evaluate.emit(self.segment.text)
