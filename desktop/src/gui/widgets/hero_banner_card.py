"""
Hero Banner Card Widget
=======================
Whisper Flow / Speechify style callout card highlighting global hotkeys
and background status.
Strictly zero emojis.
"""

from __future__ import annotations

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QFrame,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BORDER_SUBTLE,
    FONT_MONO,
    FONT_UI,
    TEXT_MUTED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
    theme_manager,
)


class HeroBannerCard(QFrame):
    """Whisper Flow inspired hero callout surface with hotkey keycaps and status indicator."""

    launch_hud_clicked = Signal()
    test_mic_clicked = Signal()

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("HeroBannerCard")
        self.setFixedHeight(88)
        self._is_paused: bool = False
        self._init_ui()
        self._connect_signals()

    def _init_ui(self) -> None:
        layout = QHBoxLayout(self)
        layout.setContentsMargins(20, 14, 20, 14)
        layout.setSpacing(16)

        # Leading Icon: Keyboard hotkey callout badge
        icon_box = QFrame()
        icon_box.setFixedSize(40, 40)
        icon_box.setStyleSheet(
            f"background-color: rgba(79, 70, 229, 0.12); "
            f"border: 1px solid rgba(79, 70, 229, 0.28); "
            f"border-radius: 8px;"
        )
        icon_layout = QHBoxLayout(icon_box)
        icon_layout.setContentsMargins(0, 0, 0, 0)
        icon_layout.setAlignment(Qt.AlignmentFlag.AlignCenter)

        icon_lbl = QLabel()
        icon_lbl.setPixmap(get_icon("fa5s.keyboard", ACCENT_PRIMARY, scale_factor=0.9).pixmap(20, 20))
        icon_lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        icon_layout.addWidget(icon_lbl)
        layout.addWidget(icon_box)

        # Main Content: Headline with Keycaps & Subtitle Description
        text_col = QVBoxLayout()
        text_col.setContentsMargins(0, 0, 0, 0)
        text_col.setSpacing(4)
        text_col.setAlignment(Qt.AlignmentFlag.AlignVCenter)

        # Headline row with keycaps
        hl_row = QHBoxLayout()
        hl_row.setSpacing(8)
        hl_row.setContentsMargins(0, 0, 0, 0)

        lbl_lead = QLabel("Hold down")
        lbl_lead.setObjectName("BannerHeadline")
        lbl_lead.setStyleSheet(f"font-size: 15px; font-weight: 700; font-family: {FONT_UI};")
        hl_row.addWidget(lbl_lead)

        # Keycap: Ctrl+Alt+M
        self.keycap_mic = QLabel("Ctrl+Alt+M")
        hl_row.addWidget(self.keycap_mic)

        lbl_mid = QLabel("to toggle coaching or")
        lbl_mid.setObjectName("BannerHeadline")
        lbl_mid.setStyleSheet(f"font-size: 15px; font-weight: 700; font-family: {FONT_UI};")
        hl_row.addWidget(lbl_mid)

        # Keycap: Alt+H
        self.keycap_hud = QLabel("Alt+H")
        hl_row.addWidget(self.keycap_hud)

        lbl_tail = QLabel("for stealth HUD")
        lbl_tail.setObjectName("BannerHeadline")
        lbl_tail.setStyleSheet(f"font-size: 15px; font-weight: 700; font-family: {FONT_UI};")
        hl_row.addWidget(lbl_tail)
        hl_row.addStretch()

        text_col.addLayout(hl_row)

        lbl_subtitle = QLabel(
            "AI Voice Coach runs silently across all Windows apps. Dictate or speak naturally."
        )
        lbl_subtitle.setObjectName("SecondaryText")
        lbl_subtitle.setWordWrap(True)
        lbl_subtitle.setStyleSheet(f"font-size: 12px; font-family: {FONT_UI};")
        text_col.addWidget(lbl_subtitle)

        layout.addLayout(text_col, stretch=1)

        # Right Column: Sleek Hotkey Active Status Badge
        self.status_pill = QFrame()
        self.status_pill.setObjectName("HeroStatusPill")
        self.status_pill.setFixedHeight(30)
        self.status_pill.setStyleSheet(
            f"background-color: rgba(0, 0, 0, 0.18); border: 1px solid {BORDER_SUBTLE}; "
            f"border-radius: 15px;"
        )
        pill_layout = QHBoxLayout(self.status_pill)
        pill_layout.setContentsMargins(12, 0, 14, 0)
        pill_layout.setSpacing(6)
        pill_layout.setAlignment(Qt.AlignmentFlag.AlignCenter)

        self.lbl_status_dot = QLabel()
        self.lbl_status_dot.setPixmap(get_icon("fa5s.circle", "#10B981", scale_factor=0.6).pixmap(10, 10))
        self.lbl_status_dot.setFixedSize(12, 12)
        pill_layout.addWidget(self.lbl_status_dot)

        self.lbl_status_text = QLabel("Hotkeys Active")
        self.lbl_status_text.setStyleSheet(
            f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600; font-family: {FONT_UI};"
        )
        pill_layout.addWidget(self.lbl_status_text)

        layout.addWidget(self.status_pill, alignment=Qt.AlignmentFlag.AlignVCenter)

        # Compatibility fallbacks for existing tests/external callers (hidden, not in layout)
        self.btn_test_mic = QPushButton(self)
        self.btn_test_mic.setObjectName("SecondaryButton")
        self.btn_test_mic.hide()
        self.btn_test_mic.clicked.connect(self._toggle_mic)

        self.btn_launch_hud = QPushButton(self)
        self.btn_launch_hud.setObjectName("PrimaryButton")
        self.btn_launch_hud.hide()
        self.btn_launch_hud.clicked.connect(self.launch_hud_clicked.emit)

        self.refresh_theme()

    def _connect_signals(self) -> None:
        bridge.status_changed.connect(self._on_status_changed)

    def _toggle_mic(self) -> None:
        new_state = not self._is_paused
        bridge.status_changed.emit(new_state)
        self.test_mic_clicked.emit()

    def _on_status_changed(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        pal = theme_manager.get_palette()
        status_paused = pal.get("STATUS_PAUSED", "#F59E0B")
        status_active = pal.get("STATUS_ACTIVE", "#10B981")
        text_sec = pal.get("TEXT_SECONDARY", TEXT_SECONDARY)

        if is_paused:
            self.lbl_status_dot.setPixmap(get_icon("fa5s.circle", status_paused, scale_factor=0.6).pixmap(10, 10))
            self.lbl_status_text.setText("Mic Paused")
            if hasattr(self, "btn_test_mic"):
                self.btn_test_mic.setText("Resume Mic")
                self.btn_test_mic.setIcon(get_icon("fa5s.play", text_sec, scale_factor=0.85))
        else:
            self.lbl_status_dot.setPixmap(get_icon("fa5s.circle", status_active, scale_factor=0.6).pixmap(10, 10))
            self.lbl_status_text.setText("Hotkeys Active")
            if hasattr(self, "btn_test_mic"):
                self.btn_test_mic.setText("Test Microphone")
                self.btn_test_mic.setIcon(get_icon("fa5s.microphone", text_sec, scale_factor=0.85))

    def refresh_theme(self) -> None:
        """Update keycaps and status badge to match active theme."""
        pal = theme_manager.get_palette()
        border_subtle = pal.get("BORDER_SUBTLE", "#1E293B")
        text_pri = pal.get("TEXT_PRIMARY", "#F8FAFC")
        text_sec = pal.get("TEXT_SECONDARY", "#94A3B8")
        is_dark = theme_manager.current_mode == "dark"
        keycap_bg = "rgba(0, 0, 0, 0.22)" if is_dark else "rgba(0, 0, 0, 0.05)"

        keycap_style = (
            f"background-color: {keycap_bg}; color: {text_pri}; "
            f"border: 1px solid {border_subtle}; border-radius: 4px; "
            f"padding: 2px 7px; font-family: {FONT_MONO}; font-size: 11px; font-weight: 700; min-height: 20px;"
        )
        self.keycap_mic.setStyleSheet(keycap_style)
        self.keycap_hud.setStyleSheet(keycap_style)
        pill_bg = "rgba(0, 0, 0, 0.18)" if is_dark else "rgba(0, 0, 0, 0.04)"
        self.status_pill.setStyleSheet(
            f"background-color: {pill_bg}; border: 1px solid {border_subtle}; "
            f"border-radius: 15px;"
        )
        self.lbl_status_text.setStyleSheet(
            f"color: {text_sec}; font-size: 11px; font-weight: 600; font-family: {FONT_UI};"
        )
        self._on_status_changed(self._is_paused)
