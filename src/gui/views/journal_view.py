"""
Journal View — Daily Learning & Correction History
===================================================
Visual log explorer that parses daily markdown files from logs/,
providing searchable tables for coaching corrections and raw transcripts,
statistics summaries, and CSV export.
Strictly zero emojis.
"""

from __future__ import annotations

import csv
from datetime import date, datetime
import json
from pathlib import Path
import re
from typing import Any, Dict, List, Tuple

from PySide6.QtCore import Qt, QTimer
from PySide6.QtGui import QColor
from PySide6.QtWidgets import (
    QApplication,
    QComboBox,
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

from src.gui.theme import (
    ACCENT_PRIMARY,
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
    theme_manager,
)


class JournalView(QWidget):
    """View 2: Learning Journal and Transcripts Archive."""

    def __init__(self, logs_dir: Path | str | None = None, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("JournalView")

        if logs_dir is None:
            self.logs_dir = Path(__file__).resolve().parent.parent.parent.parent / "logs"
        else:
            self.logs_dir = Path(logs_dir)

        # Raw parsed records: (time, original, corrected, native, reason)
        self._corrections_data: List[Tuple[str, str, str, str, str]] = []
        # Raw transcripts: (time, lang, conf, lat, text)
        self._transcripts_data: List[Tuple[str, str, str, str, str]] = []
        # Starred / bookmarked items
        self._starred_data: List[Dict[str, Any]] = []
        self._active_filter_pill: str = "ALL"

        self._init_ui()
        self.refresh_log_files()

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
        self.search_input.setPlaceholderText("Filter records by keyword or phrasing...")
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(150)
        self._search_timer.timeout.connect(self._apply_filter)
        self.search_input.textChanged.connect(lambda: self._search_timer.start())
        top_layout.addWidget(self.search_input, stretch=1)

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
        layout.addWidget(self.stats_bar)

        # ── 2b. Quick Filter Pills ──
        filter_pills_row = QHBoxLayout()
        filter_pills_row.setSpacing(8)

        pills_lbl = QLabel("FILTER CATEGORY:")
        pills_lbl.setObjectName("SectionHeader")
        filter_pills_row.addWidget(pills_lbl)

        self._filter_pills: Dict[str, QPushButton] = {}
        for pill_name in ["ALL", "GRAMMAR", "STARRED"]:
            p_btn = QPushButton(f"[{pill_name}]")
            p_btn.setObjectName("SecondaryButton")
            p_btn.setCheckable(True)
            p_btn.setChecked(pill_name == "ALL")
            p_btn.setFixedHeight(28)
            p_btn.clicked.connect(lambda checked, name=pill_name: self._set_filter_pill(name))
            filter_pills_row.addWidget(p_btn)
            self._filter_pills[pill_name] = p_btn

        filter_pills_row.addStretch()
        layout.addLayout(filter_pills_row)

        # ── 3. Tabs: Corrections vs Transcripts vs Starred ──
        self.tab_widget = QTabWidget()

        # Tab 1: Corrections Table
        self.corrections_table = self._build_table([
            ("TIME", 85),
            ("ORIGINAL UTTERANCE", 240),
            ("RECOMMENDED CORRECTION", 240),
            ("NATIVE UPGRADE", 200),
            ("GRAMMAR RULE / REASON", 240),
        ])
        self.corrections_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.corrections_table.customContextMenuRequested.connect(self._show_corrections_menu)
        self.tab_widget.addTab(self.corrections_table, "COACHING CORRECTIONS")

        # Tab 2: Chronological Transcripts Table
        self.transcripts_table = self._build_table([
            ("TIME", 85),
            ("LANGUAGE", 90),
            ("CONFIDENCE", 100),
            ("LATENCY (MS)", 110),
            ("UTTERANCE", 450),
        ])
        self.transcripts_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.transcripts_table.customContextMenuRequested.connect(self._show_transcripts_menu)
        self.tab_widget.addTab(self.transcripts_table, "RAW TRANSCRIPTS")

        # Tab 3: Starred Bookmarks Table
        self.starred_table = self._build_table([
            ("TIME", 140),
            ("LANGUAGE", 90),
            ("SAVED UTTERANCE", 450),
            ("AI STATUS", 120),
        ])
        self.starred_table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.starred_table.customContextMenuRequested.connect(self._show_starred_menu)
        self.tab_widget.addTab(self.starred_table, "STARRED BOOKMARKS")

        layout.addWidget(self.tab_widget, stretch=1)

    def _build_table(self, columns: List[Tuple[str, int]]) -> QTableWidget:
        table = QTableWidget()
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
            if idx == len(columns) - 1:
                header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Stretch)
            else:
                table.setColumnWidth(idx, width)

        return table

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
                            self._transcripts_data.append((parts[0], parts[1], parts[2], parts[3], parts[4]))
                    elif section == "corrections" and not is_raw_transcript:
                        self._corrections_data.append((parts[0], parts[1], parts[2], parts[3], parts[4]))

    def _set_filter_pill(self, name: str) -> None:
        """Switch active filter category pill and jump to matching tab."""
        self._active_filter_pill = name
        for pill_name, btn in self._filter_pills.items():
            btn.setChecked(pill_name == name)

        if name == "GRAMMAR":
            self.tab_widget.setCurrentIndex(0)
        elif name == "STARRED":
            self.tab_widget.setCurrentIndex(2)
        elif name == "ALL":
            self.tab_widget.setCurrentIndex(0)

        self._apply_filter()

    def _load_starred_data(self) -> None:
        starred_file = self.logs_dir / "starred_corrections.json"
        if starred_file.exists():
            try:
                self._starred_data = json.loads(starred_file.read_text(encoding="utf-8"))
            except Exception:
                self._starred_data = []
        else:
            self._starred_data = []

    def _show_corrections_menu(self, pos) -> None:
        row = self.corrections_table.currentRow()
        if row < 0:
            return
        menu = QMenu(self)
        act_copy_orig = menu.addAction(get_icon("fa5s.copy", TEXT_SECONDARY), "Copy Original")
        act_copy_rec = menu.addAction(get_icon("fa5s.check", STATUS_ACTIVE), "Copy Recommendation")
        act_star = menu.addAction(get_icon("fa5s.bookmark", STATUS_PAUSED), "Bookmark to Starred")

        chosen = menu.exec(self.corrections_table.viewport().mapToGlobal(pos))
        orig_text = self.corrections_table.item(row, 1).text() if self.corrections_table.item(row, 1) else ""
        rec_text = self.corrections_table.item(row, 2).text() if self.corrections_table.item(row, 2) else ""
        time_text = self.corrections_table.item(row, 0).text() if self.corrections_table.item(row, 0) else ""

        if chosen == act_copy_orig:
            QApplication.clipboard().setText(orig_text)
        elif chosen == act_copy_rec:
            QApplication.clipboard().setText(rec_text)
        elif chosen == act_star:
            self._save_to_starred({"time": time_text, "text": orig_text, "language": "en", "status": "STARRED"})

    def _show_transcripts_menu(self, pos) -> None:
        row = self.transcripts_table.currentRow()
        if row < 0:
            return
        menu = QMenu(self)
        act_copy = menu.addAction(get_icon("fa5s.copy", TEXT_SECONDARY), "Copy Utterance")
        act_star = menu.addAction(get_icon("fa5s.bookmark", STATUS_PAUSED), "Bookmark to Starred")

        chosen = menu.exec(self.transcripts_table.viewport().mapToGlobal(pos))
        text = self.transcripts_table.item(row, 4).text() if self.transcripts_table.item(row, 4) else ""
        time_text = self.transcripts_table.item(row, 0).text() if self.transcripts_table.item(row, 0) else ""
        lang_text = self.transcripts_table.item(row, 1).text() if self.transcripts_table.item(row, 1) else "en"

        if chosen == act_copy:
            QApplication.clipboard().setText(text)
        elif chosen == act_star:
            self._save_to_starred({"time": time_text, "text": text, "language": lang_text, "status": "STARRED"})

    def _show_starred_menu(self, pos) -> None:
        row = self.starred_table.currentRow()
        if row < 0:
            return
        menu = QMenu(self)
        act_copy = menu.addAction(get_icon("fa5s.copy", TEXT_SECONDARY), "Copy Bookmark")
        act_del = menu.addAction(get_icon("fa5s.trash-alt", STATUS_ERROR), "Remove Bookmark")

        chosen = menu.exec(self.starred_table.viewport().mapToGlobal(pos))
        text = self.starred_table.item(row, 2).text() if self.starred_table.item(row, 2) else ""

        if chosen == act_copy:
            QApplication.clipboard().setText(text)
        elif chosen == act_del:
            self._remove_from_starred(row)

    def _save_to_starred(self, item: Dict[str, Any]) -> None:
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        starred_file = self.logs_dir / "starred_corrections.json"
        self._load_starred_data()
        self._starred_data.append(item)
        starred_file.write_text(json.dumps(self._starred_data, indent=2, ensure_ascii=False), encoding="utf-8")
        self._apply_filter()

    def _remove_from_starred(self, row_idx: int) -> None:
        starred_file = self.logs_dir / "starred_corrections.json"
        if 0 <= row_idx < len(self._starred_data):
            self._starred_data.pop(row_idx)
            starred_file.write_text(json.dumps(self._starred_data, indent=2, ensure_ascii=False), encoding="utf-8")
            self._apply_filter()

    def _apply_filter(self) -> None:
        """Populate tables filtered by search keyword and category pill."""
        query = self.search_input.text().strip().lower()
        self._load_starred_data()

        pal = theme_manager.get_palette()
        err_color = QColor(pal.get("STATUS_ERROR", "#EF4444"))
        active_color = QColor(pal.get("STATUS_ACTIVE", "#10B981"))
        accent_color = QColor(pal.get("ACCENT_PRIMARY", "#4F46E5"))

        # Update Corrections Table
        self.corrections_table.setRowCount(0)
        filtered_corrections = [
            row for row in self._corrections_data
            if not query or any(query in col.lower() for col in row)
        ]

        self.corrections_table.setRowCount(len(filtered_corrections))
        for row_idx, data in enumerate(filtered_corrections):
            for col_idx, text in enumerate(data):
                item = QTableWidgetItem(text)
                if col_idx == 1:  # Original
                    item.setForeground(err_color)
                elif col_idx == 2:  # Corrected
                    item.setForeground(active_color)
                elif col_idx == 3:  # Native
                    item.setForeground(accent_color)
                self.corrections_table.setItem(row_idx, col_idx, item)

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
                self.transcripts_table.setItem(row_idx, col_idx, item)

        # Update Starred Table
        self.starred_table.setRowCount(0)
        filtered_starred = [
            s for s in self._starred_data
            if not query or query in s.get("text", "").lower()
        ]
        self.starred_table.setRowCount(len(filtered_starred))
        for row_idx, s in enumerate(filtered_starred):
            self.starred_table.setItem(row_idx, 0, QTableWidgetItem(str(s.get("time", ""))))
            self.starred_table.setItem(row_idx, 1, QTableWidgetItem(str(s.get("language", "en")).upper()))
            self.starred_table.setItem(row_idx, 2, QTableWidgetItem(str(s.get("text", ""))))
            self.starred_table.setItem(row_idx, 3, QTableWidgetItem(str(s.get("status", "STARRED"))))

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

    def _export_to_csv(self) -> None:
        """Export the currently selected tab table to a CSV file."""
        is_corrections = self.tab_widget.currentIndex() == 0
        default_name = f"journal_corrections_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv" if is_corrections else f"journal_transcripts_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"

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
            headers = [active_table.horizontalHeaderItem(c).text() for c in range(active_table.columnCount())]
            writer.writerow(headers)
            for r in range(active_table.rowCount()):
                row_vals = [active_table.item(r, c).text() if active_table.item(r, c) else "" for c in range(active_table.columnCount())]
                writer.writerow(row_vals)
