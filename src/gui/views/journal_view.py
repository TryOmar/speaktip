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
    QSplitter,
    QTabWidget,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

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
    get_asset_path,
    get_icon,
)


class JournalView(QWidget):
    """View 2: Learning Journal and Transcripts Archive."""

    def __init__(self, logs_dir: Path | str | None = None, parent: QWidget | None = None) -> None:
        super().__init__(parent)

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
        layout.setContentsMargins(18, 16, 18, 16)
        layout.setSpacing(14)

        # --- 1. Top Controls Bar ---
        top_bar = QFrame()
        top_bar.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 8px;"
        )
        top_layout = QHBoxLayout(top_bar)
        top_layout.setContentsMargins(12, 10, 12, 10)
        top_layout.setSpacing(12)

        # Date Dropdown
        date_lbl = QLabel("SELECT JOURNAL DATE:")
        date_lbl.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 700; letter-spacing: 0.5px;")
        top_layout.addWidget(date_lbl)

        self.date_combo = QComboBox()
        self.date_combo.setMinimumWidth(160)
        self.date_combo.currentTextChanged.connect(self._on_date_changed)
        top_layout.addWidget(self.date_combo)

        # Refresh Button
        self.refresh_btn = QPushButton("REFRESH")
        self.refresh_btn.setProperty("class", "btnSecondary")
        self.refresh_btn.setIcon(get_icon("fa5s.sync-alt", color=TEXT_SECONDARY))
        self.refresh_btn.clicked.connect(self.refresh_log_files)
        top_layout.addWidget(self.refresh_btn)

        # Search Bar
        top_layout.addSpacing(16)
        search_icon = QLabel()
        search_icon.setPixmap(get_icon("fa5s.search", color=TEXT_SECONDARY).pixmap(14, 14))
        top_layout.addWidget(search_icon)

        self.search_input = QLineEdit()
        self.search_input.setPlaceholderText("Filter records by keyword or phrasing...")
        self._search_timer = QTimer(self)
        self._search_timer.setSingleShot(True)
        self._search_timer.setInterval(150)
        self._search_timer.timeout.connect(self._apply_filter)
        self.search_input.textChanged.connect(lambda: self._search_timer.start())
        top_layout.addWidget(self.search_input, stretch=1)

        # Export Button
        self.export_btn = QPushButton("EXPORT CSV")
        self.export_btn.setProperty("class", "btnPrimary")
        self.export_btn.setIcon(get_icon("fa5s.file-export", color="#FFFFFF"))
        self.export_btn.clicked.connect(self._export_to_csv)
        top_layout.addWidget(self.export_btn)

        layout.addWidget(top_bar)

        # --- 2. Stats Bar ---
        self.stats_bar = QFrame()
        self.stats_bar.setStyleSheet(
            f"background-color: {BG_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; border-radius: 6px;"
        )
        stats_layout = QHBoxLayout(self.stats_bar)
        stats_layout.setContentsMargins(14, 8, 14, 8)
        stats_layout.setSpacing(24)

        self.stat_transcripts = QLabel("TOTAL UTTERANCES: 0")
        self.stat_transcripts.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600;")
        stats_layout.addWidget(self.stat_transcripts)

        self.stat_corrections = QLabel("CORRECTIONS RECORDED: 0")
        self.stat_corrections.setStyleSheet(f"color: {STATUS_ERROR}; font-size: 11px; font-weight: 600;")
        stats_layout.addWidget(self.stat_corrections)

        self.stat_accuracy = QLabel("FLUENCY ACCURACY: 100%")
        self.stat_accuracy.setStyleSheet(f"color: {STATUS_ACTIVE}; font-size: 11px; font-weight: 600;")
        stats_layout.addWidget(self.stat_accuracy)

        stats_layout.addStretch()
        layout.addWidget(self.stats_bar)

        # --- 2b. Quick Filter Pills ---
        filter_pills_row = QHBoxLayout()
        filter_pills_row.setSpacing(8)

        pills_lbl = QLabel("FILTER CATEGORY:")
        pills_lbl.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 10px; font-weight: 700; letter-spacing: 0.5px;")
        filter_pills_row.addWidget(pills_lbl)

        self._filter_pills: Dict[str, QPushButton] = {}
        for pill_name in ["ALL", "GRAMMAR", "STARRED"]:
            p_btn = QPushButton(f"[{pill_name}]")
            p_btn.setCheckable(True)
            p_btn.setChecked(pill_name == "ALL")
            p_btn.clicked.connect(lambda checked, name=pill_name: self._set_filter_pill(name))
            self._update_pill_style(p_btn, pill_name == "ALL")
            filter_pills_row.addWidget(p_btn)
            self._filter_pills[pill_name] = p_btn

        filter_pills_row.addStretch()
        layout.addLayout(filter_pills_row)

        # --- 3. Tabs: Corrections vs Transcripts vs Starred ---
        self.tab_widget = QTabWidget()
        self.tab_widget.setStyleSheet(
            f"""
            QTabWidget::pane {{
                border: 1px solid {BORDER_SUBTLE};
                background: {BG_SURFACE};
                border-radius: 8px;
            }}
            QTabBar::tab {{
                background: {BG_PRIMARY};
                color: {TEXT_SECONDARY};
                padding: 8px 16px;
                margin-right: 4px;
                border: 1px solid {BORDER_SUBTLE};
                border-bottom: none;
                border-top-left-radius: 6px;
                border-top-right-radius: 6px;
                font-weight: 600;
                font-size: 11px;
            }}
            QTabBar::tab:selected {{
                background: {BG_SURFACE};
                color: {TEXT_PRIMARY};
                border-bottom: 2px solid {ACCENT_PRIMARY};
            }}
            """
        )

        # Tab 1: Corrections Table
        self.corrections_table = self._build_table([
            ("TIME", 80),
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
            ("TIME", 80),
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
        table.setShowGrid(False)

        header = table.horizontalHeader()
        header.setHighlightSections(False)
        for idx, (_, width) in enumerate(columns):
            if idx == len(columns) - 1:
                header.setSectionResizeMode(idx, QHeaderView.ResizeMode.Stretch)
            else:
                table.setColumnWidth(idx, width)

        table.setStyleSheet(
            f"""
            QTableWidget {{
                background-color: {BG_SURFACE};
                color: {TEXT_PRIMARY};
                gridline-color: {BORDER_SUBTLE};
                border: none;
                selection-background-color: {BG_ELEVATED};
                selection-color: {TEXT_PRIMARY};
            }}
            QTableWidget::item {{
                padding: 8px 10px;
                border-bottom: 1px solid {BORDER_SUBTLE};
            }}
            QHeaderView::section {{
                background-color: {BG_PRIMARY};
                color: {TEXT_SECONDARY};
                padding: 8px 10px;
                border: none;
                border-bottom: 1px solid {BORDER_SUBTLE};
                font-size: 11px;
                font-weight: 700;
                letter-spacing: 0.5px;
            }}
            """
        )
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
            dates = [date.today().isoformat()]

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
        """Parse tables from daily markdown journal format."""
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

                if section == "transcripts" and len(parts) >= 5:
                    self._transcripts_data.append((parts[0], parts[1], parts[2], parts[3], parts[4]))
                elif section == "corrections" and len(parts) >= 5:
                    self._corrections_data.append((parts[0], parts[1], parts[2], parts[3], parts[4]))

    def _set_filter_pill(self, name: str) -> None:
        """Switch active filter category pill and jump to matching tab."""
        self._active_filter_pill = name
        for pill_name, btn in self._filter_pills.items():
            is_active = (pill_name == name)
            btn.setChecked(is_active)
            self._update_pill_style(btn, is_active)

        if name == "GRAMMAR":
            self.tab_widget.setCurrentIndex(0)
        elif name == "STARRED":
            self.tab_widget.setCurrentIndex(2)
        elif name == "ALL":
            self.tab_widget.setCurrentIndex(0)

        self._apply_filter()

    def _update_pill_style(self, btn: QPushButton, is_active: bool) -> None:
        if is_active:
            btn.setStyleSheet(
                f"""
                QPushButton {{
                    background-color: {BG_ELEVATED};
                    color: {ACCENT_PRIMARY};
                    border: 1px solid {ACCENT_PRIMARY};
                    border-radius: 4px;
                    padding: 3px 10px;
                    font-size: 11px;
                    font-weight: 700;
                    font-family: monospace;
                }}
                """
            )
        else:
            btn.setStyleSheet(
                f"""
                QPushButton {{
                    background-color: {BG_PRIMARY};
                    color: {TEXT_SECONDARY};
                    border: 1px solid {BORDER_SUBTLE};
                    border-radius: 4px;
                    padding: 3px 10px;
                    font-size: 11px;
                    font-weight: 700;
                    font-family: monospace;
                }}
                QPushButton:hover {{
                    border-color: {ACCENT_PRIMARY};
                    color: {TEXT_PRIMARY};
                }}
                """
            )

    def _load_starred_data(self) -> None:
        """Load bookmarked items from logs/starred_corrections.json."""
        self._starred_data = []
        starred_file = self.logs_dir / "starred_corrections.json"
        if starred_file.exists():
            try:
                self._starred_data = json.loads(starred_file.read_text(encoding="utf-8"))
            except Exception:
                self._starred_data = []

    def _show_corrections_menu(self, pos) -> None:
        row = self.corrections_table.currentRow()
        if row < 0:
            return
        menu = QMenu(self)
        menu.setStyleSheet(
            f"QMenu {{ background-color: {BG_SURFACE}; color: {TEXT_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; border-radius: 6px; padding: 4px; }} "
            f"QMenu::item {{ padding: 6px 16px; font-size: 11px; font-weight: 600; }} "
            f"QMenu::item:selected {{ background-color: {BG_ELEVATED}; color: {ACCENT_PRIMARY}; }}"
        )
        act_copy_orig = menu.addAction(get_icon("fa5s.copy", color=TEXT_SECONDARY), "Copy Original Utterance")
        act_copy_rec = menu.addAction(get_icon("fa5s.check", color=STATUS_ACTIVE), "Copy Recommended Phrasing")
        act_star = menu.addAction(get_icon("fa5s.bookmark", color="#F59E0B"), "Bookmark to Starred")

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
        menu.setStyleSheet(
            f"QMenu {{ background-color: {BG_SURFACE}; color: {TEXT_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; border-radius: 6px; padding: 4px; }} "
            f"QMenu::item {{ padding: 6px 16px; font-size: 11px; font-weight: 600; }} "
            f"QMenu::item:selected {{ background-color: {BG_ELEVATED}; color: {ACCENT_PRIMARY}; }}"
        )
        act_copy = menu.addAction(get_icon("fa5s.copy", color=TEXT_SECONDARY), "Copy Utterance")
        act_star = menu.addAction(get_icon("fa5s.bookmark", color="#F59E0B"), "Bookmark to Starred")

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
        menu.setStyleSheet(
            f"QMenu {{ background-color: {BG_SURFACE}; color: {TEXT_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; border-radius: 6px; padding: 4px; }} "
            f"QMenu::item {{ padding: 6px 16px; font-size: 11px; font-weight: 600; }} "
            f"QMenu::item:selected {{ background-color: {BG_ELEVATED}; color: {ACCENT_PRIMARY}; }}"
        )
        act_copy = menu.addAction(get_icon("fa5s.copy", color=TEXT_SECONDARY), "Copy Bookmark")
        act_del = menu.addAction(get_icon("fa5s.trash-alt", color=STATUS_ERROR), "Remove Bookmark")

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
                    item.setForeground(Qt.GlobalColor.darkRed)
                elif col_idx == 2:  # Corrected
                    item.setForeground(Qt.GlobalColor.cyan)
                elif col_idx == 3:  # Native
                    item.setForeground(Qt.GlobalColor.green)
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

        # Update Stats Bar
        total_t = len(self._transcripts_data)
        total_c = len(self._corrections_data)
        self.stat_transcripts.setText(f"TOTAL UTTERANCES: {total_t}")
        self.stat_corrections.setText(f"CORRECTIONS RECORDED: {total_c}")
        if total_t > 0:
            accuracy = max(0.0, 100.0 * (1.0 - (total_c / total_t)))
            self.stat_accuracy.setText(f"FLUENCY ACCURACY: {accuracy:.1f}%")
        else:
            self.stat_accuracy.setText("FLUENCY ACCURACY: 100%")

    def _export_to_csv(self) -> None:
        """Export the currently selected tab table to a CSV file."""
        is_corrections = self.tab_widget.currentIndex() == 0
        default_name = (
            f"coaching_corrections_{self.date_combo.currentText()}.csv"
            if is_corrections
            else f"transcripts_{self.date_combo.currentText()}.csv"
        )
        file_path, _ = QFileDialog.getSaveFileName(
            self,
            "Export Journal to CSV",
            default_name,
            "CSV Files (*.csv);;All Files (*)",
        )
        if not file_path:
            return

        table = self.corrections_table if is_corrections else self.transcripts_table
        headers = [table.horizontalHeaderItem(i).text() for i in range(table.columnCount())]

        with open(file_path, "w", newline="", encoding="utf-8") as fh:
            writer = csv.writer(fh)
            writer.writerow(headers)
            for row in range(table.rowCount()):
                row_data = [
                    table.item(row, col).text() if table.item(row, col) else ""
                    for col in range(table.columnCount())
                ]
                writer.writerow(row_data)
