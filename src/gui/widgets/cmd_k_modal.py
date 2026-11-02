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

    def _init_ui(self) -> None:
        outer_layout = QVBoxLayout(self)
        outer_layout.setContentsMargins(0, 0, 0, 0)

        # Card container with dark border
        card = QFrame(self)
        card.setStyleSheet(
            f"""
            QFrame {{
                background-color: {BG_SURFACE};
                border: 1px solid #3B82F6;
                border-radius: 10px;
            }}
            """
        )
        card_layout = QVBoxLayout(card)
        card_layout.setContentsMargins(12, 12, 12, 12)
        card_layout.setSpacing(10)

        # 1. Search Bar
        search_box = QFrame()
        search_box.setStyleSheet(
            f"background-color: {BG_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; border-radius: 6px; padding: 4px 8px;"
        )
        s_layout = QHBoxLayout(search_box)
        s_layout.setContentsMargins(4, 2, 4, 2)
        s_layout.setSpacing(8)

        search_icon = QLabel()
        search_icon.setPixmap(get_icon("fa5s.search", color=ACCENT_PRIMARY).pixmap(14, 14))
        s_layout.addWidget(search_icon)

        self.search_edit = QLineEdit()
        self.search_edit.setPlaceholderText("Type a command or jump to view... (ESC to close)")
        self.search_edit.setStyleSheet(
            f"border: none; background: transparent; color: {TEXT_PRIMARY}; font-size: 13px; font-weight: 500;"
        )
        self.search_edit.textChanged.connect(self._filter_commands)
        s_layout.addWidget(self.search_edit, stretch=1)

        card_layout.addWidget(search_box)

        # 2. Results List
        self.list_widget = QListWidget()
        self.list_widget.setStyleSheet(
            f"""
            QListWidget {{
                background-color: transparent;
                border: none;
                color: {TEXT_PRIMARY};
                font-size: 12px;
            }}
            QListWidget::item {{
                padding: 8px 10px;
                border-radius: 6px;
                margin-bottom: 2px;
            }}
            QListWidget::item:selected {{
                background-color: {BG_ELEVATED};
                color: {ACCENT_PRIMARY};
            }}
            """
        )
        self.list_widget.itemActivated.connect(self._execute_selected)
        card_layout.addWidget(self.list_widget, stretch=1)

        # 3. Footer hint
        footer = QLabel("Navigate: Up / Down    Select: Enter    Dismiss: Esc")
        footer.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 10px; font-weight: 600; padding-top: 4px;")
        card_layout.addWidget(footer)

        outer_layout.addWidget(card)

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

        for cmd in self._all_commands:
            if not query or query in cmd.title.lower() or query in cmd.category.lower():
                self._filtered_commands.append(cmd)
                item = QListWidgetItem()
                item.setIcon(get_icon(cmd.icon_name, color=TEXT_SECONDARY))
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
