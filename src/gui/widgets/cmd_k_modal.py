"""
Command Palette Modal (Ctrl+K)
==============================
Raycast-style floating universal command palette with fuzzy search
for navigation, audio controls, model hot-swapping, and exports.
Strictly zero emojis.
"""

from __future__ import annotations

from typing import Callable, List, Tuple
from PySide6.QtCore import Qt
from PySide6.QtGui import QKeyEvent
from PySide6.QtWidgets import (
    QDialog,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QVBoxLayout,
    QWidget,
)

from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_ELEVATED,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
    theme_manager,
)


class CommandItem:
    """Action entry within the command palette."""

    def __init__(
        self,
        title: str,
        category: str,
        shortcut: str,
        icon_name: str,
        action: Callable[[], None],
    ) -> None:
        self.title = title
        self.category = category
        self.shortcut = shortcut
        self.icon_name = icon_name
        self.action = action


class CmdKModal(QDialog):
    """Floating Raycast-style command palette overlay."""

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent, Qt.WindowType.FramelessWindowHint | Qt.WindowType.Popup)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setFixedWidth(560)
        self.setFixedHeight(380)

        self._all_commands: List[CommandItem] = []
        self._filtered_commands: List[CommandItem] = []

        self._init_ui()
        self.refresh_theme()

    def _init_ui(self) -> None:
        outer_layout = QVBoxLayout(self)
        outer_layout.setContentsMargins(0, 0, 0, 0)

        # Card container
        self.card = QFrame(self)
        self.card.setObjectName("CmdKCard")
        card_layout = QVBoxLayout(self.card)
        card_layout.setContentsMargins(12, 12, 12, 12)
        card_layout.setSpacing(10)

        # 1. Search Bar
        self.search_box = QFrame(self.card)
        self.search_box.setObjectName("CmdKSearchBox")
        s_layout = QHBoxLayout(self.search_box)
        s_layout.setContentsMargins(4, 2, 4, 2)
        s_layout.setSpacing(8)

        self.search_icon = QLabel()
        s_layout.addWidget(self.search_icon)

        self.search_edit = QLineEdit()
        self.search_edit.setObjectName("CmdKSearchInput")
        self.search_edit.setPlaceholderText("Type a command or jump to view... (ESC to close)")
        self.search_edit.textChanged.connect(self._filter_commands)
        s_layout.addWidget(self.search_edit, stretch=1)

        card_layout.addWidget(self.search_box)

        # 2. Results List
        self.list_widget = QListWidget(self.card)
        self.list_widget.setObjectName("CmdKList")
        self.list_widget.itemActivated.connect(self._execute_selected)
        card_layout.addWidget(self.list_widget, stretch=1)

        # 3. Footer hint
        self.footer = QLabel("Navigate: Up / Down    Select: Enter    Dismiss: Esc")
        card_layout.addWidget(self.footer)

        outer_layout.addWidget(self.card)

    def refresh_theme(self) -> None:
        """Update palette tokens, inline styling, and icons for active theme."""
        pal = theme_manager.get_palette()
        bg_card = pal.get("BG_CARD", "#131B2E")
        border_hero = pal.get("BORDER_HERO", "#2563EB")
        bg_diff = pal.get("BG_DIFF_BOX", "#0E1525")
        border_subtle = pal.get("BORDER_SUBTLE", "#1E293B")
        text_pri = pal.get("TEXT_PRIMARY", "#F8FAFC")
        text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
        accent = pal.get("ACCENT_PRIMARY", "#4F46E5")
        bg_hover = pal.get("BG_CARD_HOVER", "#182238")
        bg_elev = pal.get("BG_HERO", pal.get("BG_CARD_HOVER", "#131C31"))

        self.card.setStyleSheet(
            f"""
            QFrame#CmdKCard {{
                background-color: {bg_card};
                border: 1px solid {border_hero};
                border-radius: 10px;
            }}
            """
        )
        self.search_box.setStyleSheet(
            f"""
            QFrame#CmdKSearchBox {{
                background-color: {bg_diff};
                border: 1px solid {border_subtle};
                border-radius: 6px;
                padding: 4px 8px;
            }}
            """
        )
        self.search_icon.setPixmap(get_icon("fa5s.search", color=accent).pixmap(14, 14))
        self.search_edit.setStyleSheet(
            f"""
            QLineEdit#CmdKSearchInput {{
                border: none;
                background: transparent;
                color: {text_pri};
                font-size: 13px;
                font-weight: 500;
            }}
            """
        )
        self.list_widget.setStyleSheet(
            f"""
            QListWidget#CmdKList {{
                background-color: transparent;
                border: none;
                color: {text_pri};
                font-size: 12px;
            }}
            QListWidget#CmdKList::item {{
                padding: 8px 10px;
                border-radius: 6px;
                margin-bottom: 2px;
                color: {text_pri};
            }}
            QListWidget#CmdKList::item:hover {{
                background-color: {bg_hover};
            }}
            QListWidget#CmdKList::item:selected {{
                background-color: {bg_elev};
                color: {accent};
            }}
            """
        )
        self.footer.setStyleSheet(
            f"color: {text_sec}; font-size: 10px; font-weight: 600; padding-top: 4px;"
        )
        # Refresh rendered command items
        self._filter_commands(self.search_edit.text())

    def register_command(
        self,
        title: str,
        category: str,
        shortcut: str,
        icon_name: str,
        action: Callable[[], None],
    ) -> None:
        """Register an executable command into the palette."""
        cmd = CommandItem(title, category, shortcut, icon_name, action)
        self._all_commands.append(cmd)

    def show_centered(self, parent_window: QWidget) -> None:
        """Position modal in the upper-center of the parent window and focus search."""
        self.refresh_theme()
        self.search_edit.clear()
        self._filter_commands("")
        geo = parent_window.geometry()
        x = geo.x() + (geo.width() - self.width()) // 2
        y = geo.y() + max(40, (geo.height() - self.height()) // 3)
        self.move(x, y)
        self.show()
        self.search_edit.setFocus()
        if self.list_widget.count() > 0:
            self.list_widget.setCurrentRow(0)

    def _filter_commands(self, text: str) -> None:
        query = text.strip().lower()
        self.list_widget.clear()
        self._filtered_commands = []
        pal = theme_manager.get_palette()
        text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")

        for cmd in self._all_commands:
            if not query or query in cmd.title.lower() or query in cmd.category.lower():
                self._filtered_commands.append(cmd)
                item = QListWidgetItem()
                item.setIcon(get_icon(cmd.icon_name, color=text_sec))
                label = f"[{cmd.category.upper()}]  {cmd.title}"
                if cmd.shortcut:
                    label += f"   ({cmd.shortcut})"
                item.setText(label)
                self.list_widget.addItem(item)

        if self.list_widget.count() > 0:
            self.list_widget.setCurrentRow(0)

    def _execute_selected(self) -> None:
        row = self.list_widget.currentRow()
        if 0 <= row < len(self._filtered_commands):
            cmd = self._filtered_commands[row]
            self.close()
            cmd.action()

    def keyPressEvent(self, event: QKeyEvent) -> None:
        if event.key() == Qt.Key.Key_Escape:
            self.close()
        elif event.key() == Qt.Key.Key_Return or event.key() == Qt.Key.Key_Enter:
            self._execute_selected()
        elif event.key() == Qt.Key.Key_Down:
            curr = self.list_widget.currentRow()
            if curr < self.list_widget.count() - 1:
                self.list_widget.setCurrentRow(curr + 1)
        elif event.key() == Qt.Key.Key_Up:
            curr = self.list_widget.currentRow()
            if curr > 0:
                self.list_widget.setCurrentRow(curr - 1)
        else:
            super().keyPressEvent(event)
