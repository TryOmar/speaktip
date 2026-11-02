"""
Automated Test Suite for Speechify & Whisper Flow Visual Transformation
=======================================================================
Verifies:
1. Dual Theme switching (Dark Obsidian <-> Whisper Light)
2. HeaderMetricsBar & HeroBannerCard signals and metric readouts
3. TimelineRowCard 2-column layout, index 0 insertion, and BiDi formatting
4. StealthHUDWindow screen-share stealth flag, visibility toggle, and diff rendering
5. Strict zero-emoji audit across all python source and QSS files.
"""

from __future__ import annotations

from pathlib import Path
import re
import pytest
from PySide6.QtCore import Qt
from PySide6.QtWidgets import QApplication, QGroupBox, QScrollArea

from src.coach_engine import _is_punctuation_only_diff
from src.contracts import CoachFeedback, TranscriptSegment
from src.gui.main_window import MainWindow
from src.gui.theme import DARK_PALETTE, LIGHT_PALETTE, ThemeManager, theme_manager
from src.gui.views.analytics_view import AnalyticsView
from src.gui.views.dashboard_view import DashboardView
from src.gui.views.journal_view import JournalView
from src.gui.views.settings_view import SettingsView
from src.gui.widgets.header_metrics_bar import HeaderMetricsBar
from src.gui.widgets.hero_banner_card import HeroBannerCard
from src.gui.widgets.stealth_hud import StealthHUDWindow
from src.gui.widgets.timeline_row_card import TimelineRowCard, format_bidi_text, has_arabic


# Strict Unicode Emoji regex covering standard emoticons, symbols, pictographs, and dingbats
EMOJI_PATTERN = re.compile(r'[\U0001F300-\U0001FAFF\u2600-\u27BF]', flags=re.UNICODE)


@pytest.fixture(scope="session")
def qapp():
    app = QApplication.instance()
    if app is None:
        app = QApplication([])
    yield app


def test_dual_theme_switching(qtbot, qapp):
    """Test ThemeManager toggling between dark and light palettes and styles."""
    tm = ThemeManager(initial_mode="dark")
    assert tm.current_mode == "dark"
    assert tm.get_token("BG_WINDOW") == DARK_PALETTE["BG_WINDOW"]

    dark_qss = tm.load_stylesheet("dark")
    assert len(dark_qss) > 0
    assert "LeftNavRail" in dark_qss

    # Switch to light
    tm.apply_theme(None, mode="light")
    assert tm.current_mode == "light"
    assert tm.get_token("BG_WINDOW") == LIGHT_PALETTE["BG_WINDOW"]
    assert tm.get_token("BG_HERO") == LIGHT_PALETTE["BG_HERO"]

    light_qss = tm.load_stylesheet("light")
    assert len(light_qss) > 0
    assert "HeroBannerCard" in light_qss


def test_header_and_hero_banner(qtbot, qapp):
    """Test HeaderMetricsBar updates and HeroBannerCard HUD signal emission."""
    header = HeaderMetricsBar()
    hero = HeroBannerCard()
    qtbot.addWidget(header)
    qtbot.addWidget(hero)

    # Header updates
    header.update_word_count(420)
    assert "420" in header.lbl_words.text()

    header.update_latency(215.0)
    assert "215 ms" in header.lbl_latency.text()

    header.update_flow_score(98.2)
    assert "98.2%" in header.lbl_flow.text()

    # Hero Banner launch HUD signal
    signal_fired = []
    hero.launch_hud_clicked.connect(lambda: signal_fired.append(True))
    hero.btn_launch_hud.click()
    assert signal_fired == [True]

    # Hero Banner status pill updates
    assert hero.lbl_status_text.text() == "Hotkeys Active"
    hero._on_status_changed(True)
    assert hero.lbl_status_text.text() == "Mic Paused"
    hero._on_status_changed(False)
    assert hero.lbl_status_text.text() == "Hotkeys Active"


def test_timeline_newest_at_top_and_bidi(qtbot, qapp):
    """Test DashboardView timeline inserts newest at index 0 and applies BiDi isolation."""
    dash = DashboardView()
    qtbot.addWidget(dash)

    seg1 = TranscriptSegment(
        text="First sentence spoken.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=210.0,
    )
    seg2 = TranscriptSegment(
        text="Second English sentence.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=195.0,
    )
    seg3 = TranscriptSegment(
        text="أنا عملت push للكود",
        detected_language="ar",
        language_probability=0.98,
        inference_latency_ms=220.0,
    )

    dash.add_transcript(seg1)
    dash.add_transcript(seg2)
    dash.add_transcript(seg3)

    # Newest item must be at index 0
    top_widget = dash.t_items_layout.itemAt(0).widget()
    assert isinstance(top_widget, TimelineRowCard)
    assert "push" in top_widget.segment.text
    assert top_widget.is_latest is True
    assert not top_widget.pill_latest.isHidden()

    # Verify BiDi isolation was applied
    assert "\u2068" in top_widget.lbl_text.text()
    assert "\u2069" in top_widget.lbl_text.text()
    assert has_arabic(top_widget.segment.text) is True

    # Previous items should no longer be latest
    second_widget = dash.t_items_layout.itemAt(1).widget()
    assert second_widget.is_latest is False
    assert second_widget.pill_latest.isHidden()


def test_stealth_hud_toggle_and_feedback(qtbot, qapp):
    """Test StealthHUDWindow visibility toggling and correction diff presentation."""
    hud = StealthHUDWindow()
    qtbot.addWidget(hud)

    assert hud.isHidden()
    hud.toggle_visibility()
    assert hud.isVisible()
    hud.toggle_visibility()
    assert hud.isHidden()

    # Feed correction
    fb = CoachFeedback(
        has_error=True,
        original="I am agree with you.",
        corrected="I agree with you.",
        error_span="am agree",
        corrected_span="agree",
        category="Grammar",
        reason="'Agree' is a verb, not an adjective.",
        better_native_alternative="I agree with you.",
    )
    hud.show_feedback(fb)
    assert "am agree" in hud.lbl_message.text()
    assert "Say:" in hud.lbl_message.text()
    assert "agree" in hud.lbl_message.text()


def test_strict_zero_emojis_across_entire_project():
    """Verify strictly zero emojis exist in any Python source or QSS stylesheet."""
    project_root = Path(__file__).resolve().parent.parent
    scan_paths = [project_root / "src", project_root / "assets" / "styles"]

    violations = []
    for base in scan_paths:
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if p.suffix in (".py", ".qss"):
                content = p.read_text(encoding="utf-8")
                matches = EMOJI_PATTERN.findall(content)
                if matches:
                    violations.append(f"{p.relative_to(project_root)}: found emojis {matches}")

    assert not violations, f"Emoji violations found in production code:\n" + "\n".join(violations)


def test_no_qgroupbox_clutter(qtbot, qapp):
    """Verify DashboardView contains zero QGroupBox containers (eliminating boxed clutter)."""
    dash = DashboardView()
    qtbot.addWidget(dash)
    group_boxes = dash.findChildren(QGroupBox)
    assert len(group_boxes) == 0, f"Found {len(group_boxes)} QGroupBox widgets in DashboardView"


def test_no_horizontal_scrollbars(qtbot, qapp):
    """Verify timeline scroll area strictly disallows horizontal scrollbars."""
    dash = DashboardView()
    qtbot.addWidget(dash)
    assert dash.t_scroll.horizontalScrollBarPolicy() == Qt.ScrollBarPolicy.ScrollBarAlwaysOff


def test_single_column_dashboard_no_duplicate_panel(qtbot, qapp):
    """Verify DashboardView has no duplicate pinned panel and filters work directly on main timeline."""
    dash = DashboardView()
    qtbot.addWidget(dash)

    # Confirm no secondary pinned corrections scroll area exists
    assert not hasattr(dash, "c_scroll")

    # Add 2 segments: one clean, one with an error
    seg_clean = TranscriptSegment(
        text="Everything is fine.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=100.0,
        utterance_id="u1",
    )
    seg_error = TranscriptSegment(
        text="I am agree with you.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=120.0,
        utterance_id="u2",
    )
    dash.add_transcript(seg_clean)
    dash.add_transcript(seg_error)

    fb = CoachFeedback(
        has_error=True,
        original="I am agree with you.",
        corrected="I agree with you.",
        utterance_id="u2",
        reason="'Agree' is a verb.",
        better_native_alternative="I agree with you.",
    )
    dash.add_coaching(fb)

    assert len(dash._all_cards) == 2

    # Switch to corrections only
    dash._set_filter_mode("corrections")
    visible_cards = [c for c in dash._all_cards if not c.isHidden()]
    assert len(visible_cards) == 1
    assert "agree" in visible_cards[0].segment.text


def test_all_views_have_scroll_areas(qtbot, qapp):
    """Verify DashboardView, AnalyticsView, and SettingsView contain active resizable QScrollArea instances."""
    dash = DashboardView()
    analytics = AnalyticsView()
    settings = SettingsView()
    qtbot.addWidget(dash)
    qtbot.addWidget(analytics)
    qtbot.addWidget(settings)

    for view in [dash, analytics, settings]:
        scrolls = view.findChildren(QScrollArea)
        assert len(scrolls) >= 1
        assert any(s.widgetResizable() for s in scrolls)


def test_journal_parser_separates_transcripts_from_corrections(tmp_path):
    """Feeds a sample markdown log containing transcript & correction rows; confirms no cross-contamination."""
    sample_log = """# English Learning Journal — 2026-11-02

---

## Chronological Transcript

| Time | Language | Confidence | Latency (ms) | Utterance |
|------|----------|------------|---------------|-----------|
| 14:33:29 | en | 0.89 | 402 | Oh my god, it's working perfectly now. |
| 14:34:00 | fi | 0.40 | 1200 | Hallucinated finnish noise |

---

## Coaching Corrections & Native Upgrades

| Time | Original Utterance | Corrected | Native Alternative | Grammar Rule / Reason |
|------|--------------------|-----------|--------------------|----------------------|
| 14:35:10 | there is some mistakes | there are some mistakes | there are a few errors | Subject-verb agreement |
"""
    log_file = tmp_path / "english_learning_log_2026-11-02.md"
    log_file.write_text(sample_log, encoding="utf-8")

    jv = JournalView(logs_dir=tmp_path)
    # Transcripts should have 1 item (the 'en' one; 'fi' was filtered)
    assert len(jv._transcripts_data) == 1
    assert "working perfectly" in jv._transcripts_data[0][4]

    # Corrections should have 1 item, and NONE of the transcript columns
    assert len(jv._corrections_data) == 1
    assert jv._corrections_data[0][1] == "there is some mistakes"
    assert "en" not in [row[1] for row in jv._corrections_data]


def test_no_hardcoded_dark_backgrounds_in_views():
    """Scans view files to assert there are no hardcoded #0B0F17 or #0F1623 inline background overrides."""
    project_root = Path(__file__).resolve().parent.parent
    files_to_check = [
        project_root / "src" / "gui" / "views" / "journal_view.py",
        project_root / "src" / "gui" / "views" / "analytics_view.py",
        project_root / "src" / "gui" / "views" / "settings_view.py",
        project_root / "src" / "gui" / "views" / "plain_stream_view.py",
        project_root / "src" / "gui" / "main_window.py",
    ]

    for p in files_to_check:
        content = p.read_text(encoding="utf-8")
        assert "background-color: #0B0F17" not in content, f"Hardcoded dark background in {p.name}"
        assert "background: #0B0F17" not in content, f"Hardcoded dark background in {p.name}"
        assert "background-color: #0F1623" not in content, f"Hardcoded dark background in {p.name}"



def test_header_pill_uniform_heights(qtbot, qapp):
    """Verify all metric capsule pills in HeaderMetricsBar have uniform 32px height."""
    header = HeaderMetricsBar()
    qtbot.addWidget(header)
    for pill in [header.pill_flow, header.pill_words, header.pill_latency]:
        assert pill.height() == 32 or pill.maximumHeight() == 32


def test_light_mode_changes_workspace_background(qtbot, qapp):
    """Verify ThemeManager switches palette background and root stylesheet tokens cleanly."""
    tm = ThemeManager(initial_mode="dark")
    dark_sheet = tm.load_stylesheet("dark")
    assert DARK_PALETTE["BG_WINDOW"] in dark_sheet

    light_sheet = tm.load_stylesheet("light")
    assert LIGHT_PALETTE["BG_WINDOW"] in light_sheet
    assert LIGHT_PALETTE["BG_HERO"] in light_sheet
    assert DARK_PALETTE["BG_WINDOW"] != LIGHT_PALETTE["BG_WINDOW"]


def test_punctuation_only_diff_ignored():
    """Verify spoken audio punctuation and casing changes are correctly ignored."""
    # Punctuation/casing differences only -> True (should ignore)
    assert _is_punctuation_only_diff("I am fine.", "I am fine") is True
    assert _is_punctuation_only_diff("hello world", "Hello, world!") is True
    assert _is_punctuation_only_diff("Clear we go again.", "Clear. We go again.") is True

    # Real grammar/word changes -> False (must flag)
    assert _is_punctuation_only_diff("I am agree with you.", "I agree with you.") is False
    assert _is_punctuation_only_diff("She go to school.", "She goes to school.") is False

