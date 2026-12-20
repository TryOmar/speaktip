"""
Dual Theme & Design System Engine
=================================
Whisper Flow Crisp Light & Studio Obsidian Dark theme palettes,
ThemeManager lifecycle with dynamic QSS template compiler, and
qtawesome vector icon helpers.
Strictly zero emojis are defined or loaded here.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional

# Exact Palette Tokens from Phase 5 Spec
DARK_PALETTE: Dict[str, str] = {
    "BG_WINDOW": "#0B0F17",
    "BG_RAIL": "#0E131F",
    "BG_CARD": "#131B2E",
    "BG_CARD_HOVER": "#182238",
    "BG_HERO": "#131C31",
    "BG_PILL": "#172033",
    "BG_DIFF_BOX": "#0E1525",
    "BORDER_SUBTLE": "#1E293B",
    "BORDER_CARD": "#1E293B",
    "BORDER_HERO": "#2563EB",  # 1px subtle blue
    "TEXT_PRIMARY": "#F8FAFC",
    "TEXT_SECONDARY": "#94A3B8",
    "TEXT_MUTED": "#64748B",
    "ACCENT_PRIMARY": "#4F46E5",
    "ACCENT_TEXT": "#818CF8",
    "STATUS_ACTIVE": "#10B981",
    "STATUS_PAUSED": "#F59E0B",
    "STATUS_ERROR": "#EF4444",
    "DIFF_DEL_BG": "#3F1D24",
    "DIFF_DEL_TEXT": "#F87171",
    "DIFF_INS_BG": "#133829",
    "DIFF_INS_TEXT": "#34D399",
    "BG_YOU_HERO": "#191528",
    "BORDER_YOU_HERO": "#4C3882",
    "BG_SPK_COMPACT": "#0D131F",
    "BORDER_SPK_COMPACT": "#1E293B",
}

LIGHT_PALETTE: Dict[str, str] = {
    "BG_WINDOW": "#F8FAFC",
    "BG_RAIL": "#F1F5F9",
    "BG_CARD": "#FFFFFF",
    "BG_CARD_HOVER": "#F8FAFC",
    "BG_HERO": "#EEF2FF",
    "BG_PILL": "#F1F5F9",
    "BG_DIFF_BOX": "#F8FAFC",
    "BORDER_SUBTLE": "#E2E8F0",
    "BORDER_CARD": "#E2E8F0",
    "BORDER_HERO": "#C7D2FE",
    "TEXT_PRIMARY": "#0F172A",
    "TEXT_SECONDARY": "#475569",
    "TEXT_MUTED": "#64748B",
    "ACCENT_PRIMARY": "#4F46E5",
    "ACCENT_TEXT": "#4338CA",
    "STATUS_ACTIVE": "#059669",
    "STATUS_PAUSED": "#D97706",
    "STATUS_ERROR": "#DC2626",
    "DIFF_DEL_BG": "#FEE2E2",
    "DIFF_DEL_TEXT": "#B91C1C",
    "DIFF_INS_BG": "#D1FAE5",
    "DIFF_INS_TEXT": "#047857",
    "BG_YOU_HERO": "#F5F3FF",
    "BORDER_YOU_HERO": "#DDD6FE",
    "BG_SPK_COMPACT": "#F1F5F9",
    "BORDER_SPK_COMPACT": "#E2E8F0",
}

# Typography Family Constants
FONT_UI = '"Segoe UI Variable Text", "Inter", "IBM Plex Sans Arabic", "Segoe UI", sans-serif'
FONT_MONO = '"JetBrains Mono", "Consolas", monospace'

# Backward Compatibility Constants (Pointing to dark defaults)
BG_WINDOW = DARK_PALETTE["BG_WINDOW"]
BG_RAIL = DARK_PALETTE["BG_RAIL"]
BG_CARD = DARK_PALETTE["BG_CARD"]
BG_CARD_HOVER = DARK_PALETTE["BG_CARD_HOVER"]
BG_HERO = DARK_PALETTE["BG_HERO"]
BG_PILL = DARK_PALETTE["BG_PILL"]
BG_DIFF_BOX = DARK_PALETTE["BG_DIFF_BOX"]
BORDER_CARD = DARK_PALETTE["BORDER_CARD"]
BORDER_HERO = DARK_PALETTE["BORDER_HERO"]
BG_CANVAS = DARK_PALETTE["BG_WINDOW"]
BG_SURFACE = DARK_PALETTE["BG_CARD"]
BG_ELEVATED = DARK_PALETTE["BG_CARD"]
BG_HOVER = DARK_PALETTE["BG_CARD_HOVER"]
BG_INPUT = DARK_PALETTE["BG_DIFF_BOX"]
BORDER_SUBTLE = DARK_PALETTE["BORDER_SUBTLE"]
BORDER_FOCUS = DARK_PALETTE["ACCENT_PRIMARY"]
TEXT_PRIMARY = DARK_PALETTE["TEXT_PRIMARY"]
TEXT_SECONDARY = DARK_PALETTE["TEXT_SECONDARY"]
TEXT_MUTED = DARK_PALETTE["TEXT_MUTED"]
ACCENT_PRIMARY = DARK_PALETTE["ACCENT_PRIMARY"]
ACCENT_TEXT = DARK_PALETTE["ACCENT_TEXT"]
STATUS_EMERALD = DARK_PALETTE["STATUS_ACTIVE"]
STATUS_AMBER = DARK_PALETTE["STATUS_PAUSED"]
STATUS_CRIMSON = DARK_PALETTE["STATUS_ERROR"]
BG_PRIMARY = BG_CANVAS
STATUS_ACTIVE = STATUS_EMERALD
STATUS_PAUSED = STATUS_AMBER
STATUS_ERROR = STATUS_CRIMSON
DIFF_DEL_BG = DARK_PALETTE["DIFF_DEL_BG"]
DIFF_DEL_TEXT = DARK_PALETTE["DIFF_DEL_TEXT"]
DIFF_INS_BG = DARK_PALETTE["DIFF_INS_BG"]
DIFF_INS_TEXT = DARK_PALETTE["DIFF_INS_TEXT"]

_STYLES_DIR = Path(__file__).resolve().parent.parent.parent / "assets" / "styles"
_IMAGES_DIR = Path(__file__).resolve().parent.parent.parent / "assets" / "images"

# Master QSS Template (Strictly selector-scoped, NO generic QFrame border inheritance)
MASTER_QSS_TEMPLATE = """/*
================================================================================
Master Studio Stylesheet — Generated Dynamically from Tokens
Strictly zero emojis.
================================================================================
*/

* {
    font-family: "Segoe UI Variable Text", "Inter", "Segoe UI", sans-serif;
    outline: none;
}

QMainWindow, QWidget#CentralWorkspace, QWidget#DashboardView, QWidget#PlainStreamView, QWidget#JournalView, QWidget#AnalyticsView, QWidget#SettingsView, QWidget#AIAnalyticsView, QScrollArea, QWidget#ScrollViewport {
    background-color: {{BG_WINDOW}};
    color: {{TEXT_PRIMARY}};
    border: none;
}

/* Explicit Global Label Reset: NEVER put borders or backgrounds on labels */
QLabel {
    background: transparent;
    border: none;
    color: {{TEXT_PRIMARY}};
    padding: 0px;
}

QSplitter::handle {
    background-color: {{BORDER_SUBTLE}};
    width: 1px;
}

/* ── Navigation Rail ── */
QWidget#LeftNavRail {
    background-color: {{BG_RAIL}};
    border-right: 1px solid {{BORDER_SUBTLE}};
    min-width: 220px;
    max-width: 220px;
}

QLabel#BrandTitle {
    color: {{TEXT_PRIMARY}};
    font-size: 15px;
    font-weight: 700;
}

QLabel#BrandSubtitle {
    color: {{TEXT_MUTED}};
    font-size: 11px;
}

QPushButton#NavButton {
    background-color: transparent;
    color: {{TEXT_SECONDARY}};
    border: 1px solid transparent;
    border-radius: 8px;
    padding: 8px 12px;
    text-align: left;
    font-size: 13px;
    font-weight: 500;
}

QPushButton#NavButton:hover {
    background-color: {{BG_CARD_HOVER}};
    color: {{TEXT_PRIMARY}};
}

QPushButton#NavButton[active="true"], QPushButton#NavButton:checked {
    background-color: {{BG_CARD}};
    color: {{ACCENT_PRIMARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    font-weight: 600;
}

/* ── Milestone Card, Metric Card & Telemetry Cards ── */
QFrame#MilestoneCard, QFrame#MetricCard, QFrame#FluencyVelocityCard, QFrame#FrictionPatternCard, QFrame#L1TransferPanel {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_CARD}};
    border-radius: 10px;
    padding: 10px;
}

QFrame#FrictionPatternRow {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 6px;
    padding: 8px 12px;
}

QLabel#CardTitle {
    color: {{TEXT_MUTED}};
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.8px;
}

QLabel#CardValue {
    color: {{TEXT_PRIMARY}};
    font-size: 12px;
    font-weight: 600;
}

/* ── Header Metrics Bar ── */
QFrame#HeaderMetricsBar {
    background-color: transparent;
    border: none;
    min-height: 48px;
    max-height: 48px;
}

QLabel#PageGreeting {
    color: {{TEXT_PRIMARY}};
    font-size: 18px;
    font-weight: 700;
}

QFrame#MetricPill {
    background-color: {{BG_PILL}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 16px;
    min-height: 32px;
    max-height: 32px;
}

/* ── Hero Banner Card ── */
QFrame#HeroBannerCard {
    background-color: {{BG_HERO}};
    border: 1px solid {{BORDER_HERO}};
    border-radius: 12px;
    min-height: 88px;
}

/* ── Top Title Bar ── */
QFrame#TopTitleBar {
    background-color: {{BG_RAIL}};
    border-bottom: 1px solid {{BORDER_SUBTLE}};
    min-height: 38px;
    max-height: 38px;
}

QLabel#TopTitleBarTitle {
    color: {{TEXT_PRIMARY}};
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.8px;
}

QPushButton#TopTitleBarButton {
    background-color: {{BG_CARD}};
    color: {{TEXT_SECONDARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 4px;
    padding: 2px 8px;
    font-size: 10px;
    font-weight: 600;
}

QPushButton#TopTitleBarButton:hover {
    border-color: {{ACCENT_PRIMARY}};
    color: {{TEXT_PRIMARY}};
}

QPushButton#TitleBarCtrlButton {
    background: transparent;
    border: none;
    border-radius: 4px;
    width: 26px;
    height: 24px;
}

QPushButton#TitleBarCtrlButton:hover {
    background-color: {{BG_CARD_HOVER}};
}

QPushButton#TitleBarCloseButton {
    background: transparent;
    border: none;
    border-radius: 4px;
    width: 26px;
    height: 24px;
}

QPushButton#TitleBarCloseButton:hover {
    background-color: #EF4444;
}

/* ── Tables & Headers ── */
QTableWidget, QTableView {
    background-color: {{BG_CARD}};
    color: {{TEXT_PRIMARY}};
    gridline-color: {{BORDER_SUBTLE}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 8px;
    selection-background-color: {{BG_CARD_HOVER}};
    selection-color: {{TEXT_PRIMARY}};
    alternate-background-color: {{BG_WINDOW}};
    outline: none;
}

QTableWidget::item, QTableView::item {
    color: {{TEXT_PRIMARY}};
    padding: 6px 10px;
    border-bottom: 1px solid {{BORDER_SUBTLE}};
}

QTableWidget::item:selected, QTableView::item:selected {
    background-color: {{BG_CARD_HOVER}};
    color: {{TEXT_PRIMARY}};
}

QTableWidget::item:focus, QTableView::item:focus {
    background-color: {{BG_CARD_HOVER}};
    color: {{TEXT_PRIMARY}};
    outline: none;
}

QTableWidget::item:alternate, QTableView::item:alternate {
    background-color: {{BG_WINDOW}};
    color: {{TEXT_PRIMARY}};
}

QHeaderView {
    background-color: {{BG_RAIL}};
    border: none;
}

QHeaderView::section {
    background-color: {{BG_RAIL}};
    color: {{TEXT_MUTED}};
    font-size: 10px;
    font-weight: 700;
    padding: 6px 10px;
    border: none;
    border-bottom: 1px solid {{BORDER_SUBTLE}};
    border-right: 1px solid {{BORDER_SUBTLE}};
}

QTableCornerButton::section {
    background-color: {{BG_RAIL}};
    border: none;
    border-bottom: 1px solid {{BORDER_SUBTLE}};
    border-right: 1px solid {{BORDER_SUBTLE}};
}

/* ── Form Controls (Settings & Filter) ── */
QComboBox, QSpinBox, QDoubleSpinBox {
    background-color: {{BG_CARD}};
    color: {{TEXT_PRIMARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 12px;
    min-height: 28px;
}

QComboBox:focus, QSpinBox:focus, QDoubleSpinBox:focus {
    border-color: {{ACCENT_PRIMARY}};
}

QComboBox::drop-down {
    subcontrol-origin: padding;
    subcontrol-position: top right;
    width: 24px;
    border-left: 1px solid {{BORDER_SUBTLE}};
}

QComboBox QAbstractItemView {
    background-color: {{BG_CARD}};
    color: {{TEXT_PRIMARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    selection-background-color: {{BG_CARD_HOVER}};
    selection-color: {{TEXT_PRIMARY}};
}

/* ── Tabs ── */
QTabWidget::pane {
    border: 1px solid {{BORDER_SUBTLE}};
    background-color: {{BG_WINDOW}};
    border-radius: 8px;
}

QTabBar::tab {
    background-color: {{BG_RAIL}};
    color: {{TEXT_MUTED}};
    padding: 8px 16px;
    font-size: 11px;
    font-weight: 600;
    border-top-left-radius: 6px;
    border-top-right-radius: 6px;
    margin-right: 4px;
}

QTabBar::tab:selected {
    background-color: {{BG_CARD}};
    color: {{ACCENT_PRIMARY}};
    border-bottom: 2px solid {{ACCENT_PRIMARY}};
}

/* ── Text Editors (Plain Stream) ── */
QPlainTextEdit, QTextEdit {
    background-color: {{BG_CARD}};
    color: {{TEXT_PRIMARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 8px;
    padding: 8px;
    font-size: 13px;
}

/* ── Sleek Single-Line Audio Meter Bar ── */
QFrame#AudioMeterBar {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 19px;
    min-height: 38px;
    max-height: 38px;
}

/* ── Studio Dual-Lane Soundwave Monitor ── */
QFrame#WaveformMeterWidget {
    background: transparent;
    border: none;
}

/* ── Buttons ── */
QPushButton#PrimaryButton {
    background-color: {{ACCENT_PRIMARY}};
    color: #FFFFFF;
    border: none;
    border-radius: 8px;
    font-weight: 600;
    padding: 0px 14px;
    min-height: 34px;
}

QPushButton#PrimaryButton:hover {
    background-color: {{ACCENT_TEXT}};
}

QPushButton#SecondaryButton {
    background-color: {{BG_CARD}};
    color: {{TEXT_PRIMARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 8px;
    font-weight: 600;
    padding: 0px 14px;
    min-height: 34px;
}

QPushButton#SecondaryButton:hover {
    background-color: {{BG_CARD_HOVER}};
}

QPushButton#SecondaryButton:checked {
    background-color: #8B5CF6;
    color: #FFFFFF;
    border: 1px solid #7C3AED;
}

/* ── Activity Feed Segmented Filter Pills ── */
QPushButton#TimelineFilterBtn {
    background-color: {{BG_PILL}};
    color: {{TEXT_SECONDARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    padding: 0px 14px;
    min-height: 32px;
    max-height: 32px;
    outline: none;
}

QPushButton#TimelineFilterBtn:hover {
    background-color: {{BG_CARD_HOVER}};
    color: {{TEXT_PRIMARY}};
}

QPushButton#TimelineFilterBtn:checked {
    background-color: #8B5CF6;
    color: #FFFFFF;
    border: 1px solid #7C3AED;
}

QPushButton#TimelineFilterBtn:checked:hover {
    background-color: #7C3AED;
    color: #FFFFFF;
    border: 1px solid #7C3AED;
}

/* ── Timeline Cards & Drawers ── */
QFrame#TimelineRowCard {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_CARD}};
    border-radius: 10px;
    padding: 0px;
}

/* [YOU] Hero Spotlight Card (Elevated purple tint + 48px left indent) */
QFrame#TimelineRowCard[trackType="you"] {
    background-color: {{BG_YOU_HERO}};
    border: 1px solid {{BORDER_YOU_HERO}};
    border-radius: 10px;
    margin-left: 48px;
    margin-right: 0px;
}

QFrame#TimelineRowCard[trackType="you"]:hover {
    background-color: {{BG_CARD_HOVER}};
    border-color: #8B5CF6;
}

QFrame#TimelineRowCard[trackType="you"][hasError="true"] {
    background-color: {{BG_YOU_HERO}};
    border: 1px solid {{BORDER_YOU_HERO}};
    border-left: 4px solid #F59E0B;
}

/* [DISCORD / SPEAKER] Compact Context Strip (Subtle flat + 48px right indent) */
QFrame#TimelineRowCard[trackType="speaker"] {
    background-color: {{BG_SPK_COMPACT}};
    border: 1px solid {{BORDER_SPK_COMPACT}};
    border-radius: 8px;
    margin-left: 0px;
    margin-right: 48px;
}

QFrame#TimelineRowCard[trackType="speaker"]:hover {
    background-color: {{BG_CARD_HOVER}};
    border-color: {{BORDER_HERO}};
}

QFrame#TimelineRowCard[trackType="speaker"][hasError="true"] {
    background-color: {{BG_SPK_COMPACT}};
    border: 1px solid {{BORDER_SPK_COMPACT}};
    border-left: 2px solid #F59E0B;
}

QFrame#CoachDrawer {
    background-color: {{BG_DIFF_BOX}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 8px;
    padding: 10px 12px;
}

QFrame#CorrectionCard {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_CARD}};
    border-radius: 10px;
    padding: 14px;
}

/* ── Journal View SaaS Components ── */
QFrame#JournalStatCard, QFrame#JournalInsightCard {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_CARD}};
    border-radius: 10px;
}

QFrame#JournalStatCard:hover, QFrame#JournalInsightCard:hover {
    background-color: {{BG_CARD_HOVER}};
    border-color: {{BORDER_HERO}};
}

QFrame#JournalDateGroup {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 8px;
}

QFrame#JournalDateGroup:hover {
    border-color: {{BORDER_HERO}};
}

QPushButton#FilterPillButton {
    background-color: {{BG_CARD}};
    color: {{TEXT_SECONDARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 14px;
    padding: 2px 14px;
    font-size: 11px;
    font-weight: 600;
}

QPushButton#FilterPillButton:hover {
    background-color: {{BG_CARD_HOVER}};
    color: {{TEXT_PRIMARY}};
    border-color: {{BORDER_HERO}};
}

QPushButton#FilterPillButton:checked {
    background-color: {{ACCENT_PRIMARY}};
    color: #FFFFFF;
    border: 1px solid {{ACCENT_PRIMARY}};
}

/* ── Text Labels ── */
QLabel#SectionHeader {
    color: {{TEXT_MUTED}};
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 1.0px;
}

QLabel#SecondaryText {
    color: {{TEXT_SECONDARY}};
    font-size: 12px;
}

QLabel#MutedText {
    color: {{TEXT_MUTED}};
    font-size: 11px;
}

QLabel#UtteranceLabel {
    color: {{TEXT_PRIMARY}};
    font-size: 14px;
    line-height: 22px;
}

/* ── Inputs ── */
QLineEdit#SearchInput {
    background-color: {{BG_CARD}};
    color: {{TEXT_PRIMARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 12px;
}

QLineEdit#SearchInput:focus {
    border-color: {{ACCENT_PRIMARY}};
}

/* ── Scrollbars (Ultra-Sleek 6px) ── */
QScrollBar:vertical {
    background: transparent;
    width: 6px;
    margin: 0;
}

QScrollBar::handle:vertical {
    background: {{BORDER_SUBTLE}};
    min-height: 24px;
    border-radius: 3px;
}

QScrollBar::handle:vertical:hover {
    background: {{ACCENT_PRIMARY}};
}

QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical,
QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {
    background: none;
    height: 0;
    width: 0;
}

/* ── Progress Bar ── */
QProgressBar {
    background-color: {{BORDER_SUBTLE}};
    border: none;
    border-radius: 3px;
}

QProgressBar::chunk {
    background-color: {{STATUS_ACTIVE}};
    border-radius: 3px;
}

/* ── Context Menus & Popups ── */
QMenu {
    background-color: {{BG_CARD}};
    color: {{TEXT_PRIMARY}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 6px;
    padding: 4px;
}

QMenu::item {
    padding: 6px 20px 6px 12px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    color: {{TEXT_PRIMARY}};
}

QMenu::item:selected {
    background-color: {{BG_CARD_HOVER}};
    color: {{ACCENT_PRIMARY}};
}

QMenu::separator {
    height: 1px;
    background: {{BORDER_SUBTLE}};
    margin: 4px 6px;
}

/* ── Command Palette Modal ── */
QFrame#CmdKCard {
    background-color: {{BG_CARD}};
    border: 1px solid {{BORDER_HERO}};
    border-radius: 10px;
}

QFrame#CmdKSearchBox {
    background-color: {{BG_DIFF_BOX}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 6px;
}

QLineEdit#CmdKSearchInput {
    border: none;
    background: transparent;
    color: {{TEXT_PRIMARY}};
    font-size: 13px;
    font-weight: 500;
}

QListWidget#CmdKList {
    background-color: transparent;
    border: none;
    color: {{TEXT_PRIMARY}};
    font-size: 12px;
}

QListWidget#CmdKList::item {
    padding: 8px 10px;
    border-radius: 6px;
    margin-bottom: 2px;
    color: {{TEXT_PRIMARY}};
}

QListWidget#CmdKList::item:hover {
    background-color: {{BG_CARD_HOVER}};
}

QListWidget#CmdKList::item:selected {
    background-color: {{BG_HERO}};
    color: {{ACCENT_PRIMARY}};
}

/* ── AI Inspector Drawer ── */
QFrame#AIInspectorDrawer {
    background-color: {{BG_DIFF_BOX}};
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 6px;
    padding: 6px;
}

QPlainTextEdit#AIInspectorCode {
    background-color: {{BG_WINDOW}};
    color: {{STATUS_ACTIVE}};
    font-family: "Cascadia Code", "Consolas", monospace;
    font-size: 11px;
    border: 1px solid {{BORDER_SUBTLE}};
    border-radius: 4px;
    padding: 4px;
}
"""


def compile_stylesheet(palette: Dict[str, str]) -> str:
    """Compile master template QSS by replacing {{TOKEN}} with palette values."""
    qss = MASTER_QSS_TEMPLATE
    for token, val in palette.items():
        qss = qss.replace(f"{{{{{token}}}}}", val)
    return qss


class ThemeManager:
    """Manages active theme state and runtime QSS stylesheet compilation & application."""

    def __init__(self, initial_mode: str = "dark") -> None:
        self.current_mode: str = initial_mode if initial_mode in ("dark", "light") else "dark"
        self._ensure_stylesheets_compiled()

    def _ensure_stylesheets_compiled(self) -> None:
        """Write compiled stylesheets to disk."""
        try:
            _STYLES_DIR.mkdir(parents=True, exist_ok=True)
            (_STYLES_DIR / "studio_dark.qss").write_text(compile_stylesheet(DARK_PALETTE), encoding="utf-8")
            (_STYLES_DIR / "studio_light.qss").write_text(compile_stylesheet(LIGHT_PALETTE), encoding="utf-8")
        except Exception:
            pass

    def get_palette(self) -> Dict[str, str]:
        """Return the active palette dictionary."""
        return DARK_PALETTE if self.current_mode == "dark" else LIGHT_PALETTE

    def is_dark_theme(self) -> bool:
        """Return True if currently in Dark mode, False otherwise."""
        return self.current_mode == "dark"

    def get_token(self, key: str) -> str:
        """Retrieve token hex code from active palette, with dark fallback."""
        pal = self.get_palette()
        if key in pal:
            return pal[key]
        return DARK_PALETTE.get(key, "#FFFFFF")

    def load_stylesheet(self, mode: Optional[str] = None) -> str:
        """Load and return the QSS stylesheet for given mode (compiled dynamically)."""
        target_mode = mode if mode in ("dark", "light") else self.current_mode
        pal = DARK_PALETTE if target_mode == "dark" else LIGHT_PALETTE
        return compile_stylesheet(pal)

    def create_qpalette(self, mode: Optional[str] = None) -> Any:
        """Create a complete QPalette for given mode (dark or light) so widgets inherit correct text colors."""
        from PySide6.QtGui import QColor, QPalette

        target_mode = mode if mode in ("dark", "light") else self.current_mode
        pal = DARK_PALETTE if target_mode == "dark" else LIGHT_PALETTE

        qp = QPalette()
        # Window & Canvas
        qp.setColor(QPalette.ColorRole.Window, QColor(pal["BG_WINDOW"]))
        qp.setColor(QPalette.ColorRole.WindowText, QColor(pal["TEXT_PRIMARY"]))

        # Base & AlternateBase (used by QTableWidget, QTableView, QListView, QTextEdit)
        qp.setColor(QPalette.ColorRole.Base, QColor(pal["BG_CARD"]))
        qp.setColor(QPalette.ColorRole.AlternateBase, QColor(pal["BG_WINDOW"]))

        # Text & ToolTip
        qp.setColor(QPalette.ColorRole.Text, QColor(pal["TEXT_PRIMARY"]))
        qp.setColor(QPalette.ColorRole.ToolTipText, QColor(pal["TEXT_PRIMARY"]))
        qp.setColor(QPalette.ColorRole.ToolTipBase, QColor(pal["BG_CARD"]))

        # Button & ButtonText
        qp.setColor(QPalette.ColorRole.Button, QColor(pal["BG_CARD"]))
        qp.setColor(QPalette.ColorRole.ButtonText, QColor(pal["TEXT_PRIMARY"]))

        # Highlight & HighlightedText (Selection)
        qp.setColor(QPalette.ColorRole.Highlight, QColor(pal["BG_CARD_HOVER"]))
        qp.setColor(QPalette.ColorRole.HighlightedText, QColor(pal["TEXT_PRIMARY"]))

        # Placeholder & Disabled
        qp.setColor(QPalette.ColorGroup.Disabled, QPalette.ColorRole.Text, QColor(pal["TEXT_MUTED"]))
        qp.setColor(QPalette.ColorGroup.Disabled, QPalette.ColorRole.WindowText, QColor(pal["TEXT_MUTED"]))
        qp.setColor(QPalette.ColorGroup.Disabled, QPalette.ColorRole.ButtonText, QColor(pal["TEXT_MUTED"]))

        return qp

    def apply_theme(self, target: Any, mode: Optional[str] = None) -> None:
        """Apply compiled QSS stylesheet and synchronous QPalette to QApplication or top-level QWidget."""
        if mode in ("dark", "light"):
            self.current_mode = mode
        qss = self.load_stylesheet(self.current_mode)
        qpal = self.create_qpalette(self.current_mode)

        if target is not None:
            if hasattr(target, "setStyleSheet"):
                target.setStyleSheet(qss)
            if hasattr(target, "setPalette"):
                target.setPalette(qpal)

        # Also sync QApplication.instance() palette if available
        try:
            from PySide6.QtWidgets import QApplication
            app = QApplication.instance()
            if app is not None and app != target:
                app.setPalette(qpal)
        except Exception:
            pass

        self._ensure_stylesheets_compiled()

    def toggle_theme(self, target: Any = None) -> str:
        """Switch between dark and light themes."""
        new_mode = "light" if self.current_mode == "dark" else "dark"
        self.apply_theme(target, new_mode)
        return new_mode


# Shared singleton instance
theme_manager = ThemeManager(initial_mode="dark")


def load_stylesheet(mode: str = "dark") -> str:
    """Module-level helper to load stylesheet."""
    return theme_manager.load_stylesheet(mode)


def get_asset_path(filename: str) -> Path:
    """Return the absolute path to an image asset."""
    return _IMAGES_DIR / filename


def get_logo_path(mode: Optional[str] = None) -> Path:
    """Return the absolute path to the adaptive app logo (dark/light aware)."""
    target_mode = mode if mode in ("dark", "light") else theme_manager.current_mode
    variant = _IMAGES_DIR / f"app_logo_{target_mode}.png"
    if variant.exists():
        return variant
    default = _IMAGES_DIR / "app_logo.png"
    if default.exists():
        return default
    return _IMAGES_DIR / "app_icon.ico"


def get_logo_pixmap(mode: Optional[str] = None, width: int = 32, height: int = 32):
    """Return a scaled QPixmap for the adaptive app logo."""
    from PySide6.QtCore import Qt
    from PySide6.QtGui import QPixmap

    logo_path = get_logo_path(mode)
    if logo_path.exists():
        pix = QPixmap(str(logo_path))
        if not pix.isNull():
            return pix.scaled(
                width,
                height,
                Qt.AspectRatioMode.KeepAspectRatio,
                Qt.TransformationMode.SmoothTransformation,
            )
    return get_icon("fa5s.wave-square", color=theme_manager.get_token("ACCENT_PRIMARY")).pixmap(width, height)


def get_icon(name: str, color_key: str = "TEXT_SECONDARY", scale_factor: float = 1.0, size: int = 16, color: Optional[str] = None):
    """Safely obtain a vector icon via qtawesome with automatic token resolution and fallback."""
    try:
        import qtawesome as qta
        target_color = color if color is not None else color_key
        pal = theme_manager.get_palette()
        resolved_color = pal.get(target_color, target_color)

        # Normalize common fontawesome alias typos (fa5r -> fa5, fa6r -> fa6)
        normalized_name = name
        if normalized_name.startswith("fa5r."):
            normalized_name = "fa5." + normalized_name[5:]
        elif normalized_name.startswith("fa6r."):
            normalized_name = "fa6." + normalized_name[5:]

        try:
            return qta.icon(normalized_name, color=resolved_color, scale_factor=scale_factor)
        except Exception:
            fallbacks = {
                "mdi6.waveform": "fa5s.wave-square",
                "mdi6.view-dashboard": "fa5s.home",
                "mdi6.microphone": "fa5s.microphone",
                "mdi6.book-open-page-variant": "fa5s.book-open",
                "mdi6.chart-timeline-variant": "fa5s.chart-bar",
                "mdi6.cog": "fa5s.cog",
                "mdi6.lightning-bolt": "fa5s.bolt",
                "mdi6.check-circle": "fa5s.check-circle",
                "mdi6.content-copy": "fa5s.copy",
                "mdi6.weather-sunny": "fa5s.sun",
                "mdi6.weather-night": "fa5s.moon",
                "mdi6.open-in-new": "fa5s.external-link-alt",
                "fa5r.star": "fa5.star",
                "fa6r.star": "fa6.star",
                "fa.star-o": "fa5.star",
            }
            fb_name = fallbacks.get(name, fallbacks.get(normalized_name, "fa5s.circle"))
            return qta.icon(fb_name, color=resolved_color, scale_factor=scale_factor)
    except Exception:
        from PySide6.QtGui import QIcon
        return QIcon()
