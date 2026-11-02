"""
Hero Banner Card Widget
=======================
Whisper Flow / Speechify style callout card highlighting global hotkeys,
quick status, and a 1-click CTA button to launch the Screen-Share Stealth HUD.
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
)


class HeroBannerCard(QFrame):
    """Whisper Flow inspired hero callout surface with hotkey keycaps and HUD launcher."""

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

        # ── Left Column: Headline with Keycaps & Subtitle Description ──
        text_col = QVBoxLayout()
        text_col.setContentsMargins(0, 0, 0, 0)
        text_col.setSpacing(4)
        text_col.setAlignment(Qt.AlignmentFlag.AlignVCenter)

        # Headline row
        hl_row = QHBoxLayout()
        hl_row.setSpacing(8)
        hl_row.setContentsMargins(0, 0, 0, 0)

        lbl_lead = QLabel("Hold down")
        lbl_lead.setObjectName("BannerHeadline")
        lbl_lead.setStyleSheet(f"font-size: 15px; font-weight: 700; font-family: {FONT_UI};")
        hl_row.addWidget(lbl_lead)

        # Keycap: Ctrl+Alt+M
        keycap_mic = QLabel("Ctrl+Alt+M")
        keycap_mic.setStyleSheet(
            f"background-color: rgba(0, 0, 0, 0.22); color: {TEXT_PRIMARY}; "
            f"border: 1px solid {BORDER_SUBTLE}; border-radius: 4px; "
            f"padding: 2px 7px; font-family: {FONT_MONO}; font-size: 11px; font-weight: 700; min-height: 20px;"
        )
        hl_row.addWidget(keycap_mic)

        lbl_mid = QLabel("to toggle coaching or")
        lbl_mid.setObjectName("BannerHeadline")
        lbl_mid.setStyleSheet(f"font-size: 15px; font-weight: 700; font-family: {FONT_UI};")
        hl_row.addWidget(lbl_mid)

        # Keycap: Alt+H
        keycap_hud = QLabel("Alt+H")
        keycap_hud.setStyleSheet(
            f"background-color: rgba(0, 0, 0, 0.22); color: {TEXT_PRIMARY}; "
            f"border: 1px solid {BORDER_SUBTLE}; border-radius: 4px; "
            f"padding: 2px 7px; font-family: {FONT_MONO}; font-size: 11px; font-weight: 700; min-height: 20px;"
        )
        hl_row.addWidget(keycap_hud)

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

        # ── Right Column: Action Buttons (Fixed height 34px) ──
        btn_row = QHBoxLayout()
        btn_row.setSpacing(10)
        btn_row.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)

        self.btn_test_mic = QPushButton("Test Microphone")
        self.btn_test_mic.setObjectName("SecondaryButton")
        self.btn_test_mic.setFixedHeight(34)
        self.btn_test_mic.setMinimumWidth(135)
        self.btn_test_mic.setIcon(get_icon("fa5s.microphone", TEXT_SECONDARY, scale_factor=0.85))
        self.btn_test_mic.clicked.connect(self._toggle_mic)
        btn_row.addWidget(self.btn_test_mic)

        self.btn_launch_hud = QPushButton("Launch Stealth HUD")
        self.btn_launch_hud.setObjectName("PrimaryButton")
        self.btn_launch_hud.setFixedHeight(34)
        self.btn_launch_hud.setMinimumWidth(155)
        self.btn_launch_hud.setIcon(get_icon("fa5s.external-link-alt", "#FFFFFF", scale_factor=0.85))
        self.btn_launch_hud.clicked.connect(self.launch_hud_clicked.emit)
        btn_row.addWidget(self.btn_launch_hud)

        layout.addLayout(btn_row)

    def _connect_signals(self) -> None:
        bridge.status_changed.connect(self._on_status_changed)

    def _toggle_mic(self) -> None:
        new_state = not self._is_paused
        bridge.status_changed.emit(new_state)
        self.test_mic_clicked.emit()

    def _on_status_changed(self, is_paused: bool) -> None:
        self._is_paused = is_paused
        if is_paused:
            self.btn_test_mic.setText("Resume Mic")
            self.btn_test_mic.setIcon(get_icon("fa5s.play", TEXT_SECONDARY, scale_factor=0.85))
        else:
            self.btn_test_mic.setText("Test Microphone")
            self.btn_test_mic.setIcon(get_icon("fa5s.microphone", TEXT_SECONDARY, scale_factor=0.85))
