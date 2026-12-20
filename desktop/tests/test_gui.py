"""
GUI & Visual Identity Automated Test Suite
==========================================
Validates:
  1. Strict Zero-Emoji Mandate across the entire codebase.
  2. PySide6 MainWindow lifecycle, navigation rail, and view switching.
  3. MetricCard, WaveformMeter, and CorrectionCard components.
  4. JournalView parsing and filtering of Markdown journals.
  5. AnalyticsView telemetry ingestion and chart updates.
  6. SettingsView load and save operations.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import re
import sys
import pytest
from PySide6.QtCore import QMargins, Qt
from PySide6.QtWidgets import QApplication, QLabel

from src.contracts import (
    AITelemetryRecord,
    AudioLevelSample,
    CoachFeedback,
    SystemTelemetry,
    TranscriptSegment,
)
from src.gui.bridge import bridge
from src.gui.main_window import MainWindow
from src.gui.views.ai_analytics_view import AIAnalyticsView
from src.gui.views.analytics_view import AnalyticsView
from src.gui.views.dashboard_view import DashboardView
from src.gui.views.journal_view import JournalView
from src.gui.views.plain_stream_view import PlainStreamView
from src.gui.views.settings_view import SettingsView
from src.gui.widgets.ai_inspector import AIInspectorDrawer
from src.gui.widgets.cmd_k_modal import CmdKModal
from src.gui.widgets.compact_hud import CompactHudBar
from src.gui.widgets.correction_card import CorrectionCard
from src.gui.widgets.fluency_grid import FluencyVelocityGrid
from src.gui.widgets.frameless_titlebar import FramelessTitleBar
from src.gui.widgets.friction_patterns import L1TransferPatternPanel
from src.gui.widgets.metric_card import MetricCard
from src.gui.widgets.timeline_row_card import TimelineRowCard
from src.gui.widgets.transcript_card import TranscriptCard, format_bilingual_utterance_html
from src.gui.widgets.waveform_meter import WaveformMeterWidget
from src.gui.sound_cue import _MISTAKE_CHIME_PCM, _MILESTONE_CHIME_PCM, _synthesize_soft_tap, _synthesize_milestone_double_tap


# ==============================================================================
# 1. Strict Zero-Emoji Mandate Test
# ==============================================================================

EMOJI_PATTERN = re.compile(
    "["
    "\U0001F600-\U0001F64F"  # Emoticons
    "\U0001F300-\U0001F5FF"  # Misc Symbols & Pictographs (💡, 🎙️, etc.)
    "\U0001F680-\U0001F6FF"  # Transport & Map
    "\U0001F900-\U0001F9FF"  # Supplemental Symbols & Pictographs
    "\U0001FA00-\U0001FAFF"  # Extended Pictographs
    "\U00002702-\U000027B0"  # Dingbats (✅, ❌, etc.)
    "\U0001F3AF"              # Bullseye / Target 🎯
    "]+",
    flags=re.UNICODE,
)


def test_strict_zero_emojis_in_source_code():
    """Ensure absolutely zero emojis exist anywhere in python source and styles."""
    project_root = Path(__file__).resolve().parent.parent
    scan_dirs = [project_root / "src", project_root / "assets" / "styles"]

    violations = []
    for s_dir in scan_dirs:
        if not s_dir.exists():
            continue
        for file_path in s_dir.rglob("*"):
            if file_path.suffix in (".py", ".qss"):
                text = file_path.read_text(encoding="utf-8")
                matches = EMOJI_PATTERN.findall(text)
                if matches:
                    violations.append(f"{file_path.name}: found emojis {matches}")

    assert not violations, f"Emoji violations found in production code:\n" + "\n".join(violations)


# ==============================================================================
# 2. PySide6 GUI Components Tests (with qtbot)
# ==============================================================================

@pytest.fixture(scope="session")
def qapp():
    app = QApplication.instance()
    if app is None:
        app = QApplication([])
    yield app


def test_main_window_init(qtbot, qapp):
    """Test MainWindow creation, title, minimum size, and views stack."""
    window = MainWindow()
    qtbot.addWidget(window)

    assert "Voice Transcriber & English Coach" in window.windowTitle()
    assert window.minimumWidth() >= 1024
    assert window.minimumHeight() >= 680
    assert window.stack.count() == 6
    assert isinstance(window.stack.widget(0), DashboardView)
    assert isinstance(window.stack.widget(1), PlainStreamView)
    assert isinstance(window.stack.widget(2), JournalView)
    assert isinstance(window.stack.widget(3), AnalyticsView)
    assert isinstance(window.stack.widget(4), SettingsView)
    assert isinstance(window.stack.widget(5), AIAnalyticsView)


def test_main_window_navigation(qtbot, qapp):
    """Test switching between views via navigation buttons."""
    window = MainWindow()
    qtbot.addWidget(window)

    # Initially view 0
    assert window.stack.currentIndex() == 0

    # Switch to view 1 (Plain Stream)
    window.switch_view(1)
    assert window.stack.currentIndex() == 1
    assert window.nav_buttons[1].isChecked()

    # Switch to view 2 (Journal)
    window.switch_view(2)
    assert window.stack.currentIndex() == 2
    assert window.nav_buttons[2].isChecked()

    # Switch to view 3 (Analytics)
    window.switch_view(3)
    assert window.stack.currentIndex() == 3
    assert window.nav_buttons[3].isChecked()

    # Switch to view 4 (Settings)
    window.switch_view(4)
    assert window.stack.currentIndex() == 4
    assert window.nav_buttons[4].isChecked()

    # Switch to view 5 (AI Requests & Quotas)
    window.switch_view(5)
    assert window.stack.currentIndex() == 5
    assert window.nav_buttons[5].isChecked()


def test_main_window_mute_toggle(qtbot, qapp):
    """Test toggling mute state alters text and signals."""
    window = MainWindow()
    qtbot.addWidget(window)

    assert not window._is_paused
    assert window.status_text.text() == "LISTENING"

    # Toggle Mute
    window.toggle_mute()
    assert window._is_paused
    assert window.status_text.text() == "MUTED"

    # Toggle back to Listen
    window.toggle_mute()
    assert not window._is_paused
    assert window.status_text.text() == "LISTENING"


def test_metric_card(qtbot, qapp):
    """Test MetricCard readout updates."""
    card = MetricCard("RTX 5060 VRAM", "1.20", unit="GB")
    qtbot.addWidget(card)

    assert card.title_label.text() == "RTX 5060 VRAM"
    assert card.value_label.text() == "1.20"

    card.set_value("2.45")
    assert card.value_label.text() == "2.45"


def test_waveform_meter_level_update(qtbot, qapp):
    """Test waveform meter updates RMS and VAD state."""
    meter = WaveformMeterWidget()
    qtbot.addWidget(meter)

    assert len(meter._history) > 0

    meter.update_level(0.45, 0.88)
    assert meter._current_vad == 0.88
    assert meter._current_rms == 0.45

    meter.update_level(0.01, 0.05)
    assert meter._current_vad == 0.05
    assert meter._current_rms == 0.01


def test_waveform_meter_dual_lane_structured_sample(qtbot, qapp):
    """Test Dual-Lane Soundwave Monitor handles structured AudioLevelSample with echo blocking and double-talk."""
    meter = WaveformMeterWidget()
    qtbot.addWidget(meter)

    # 1. Simulate external speaker playing with mic bleed successfully blocked
    sample_blocked = AudioLevelSample(
        rms=0.0,
        vad_probability=0.0,
        discord_rms=0.45,
        discord_vad_probability=0.94,
        erle_db=21.4,
        aec_active=True,
        raw_mic_rms=0.22,
        bleed_gate_closed=True,
        active_speaker_label="YOUTUBE",
    )
    meter.update_level(sample_blocked)

    assert meter._speaker_label == "YOUTUBE"
    assert meter._bleed_blocked is True
    assert meter._get_mic_status_text() in ("ECHO CANCELED", "ECHO BLOCKED")
    assert meter._get_mic_status_color().name().upper() == "#10B981"

    meter._tick_animation()
    assert meter._you_bars[-1] == 0.0
    assert meter._you_raw_bars[-1] > 0.0
    assert meter._spk_bars[-1] > 0.0

    # 2. Simulate double-talk: user speaks over speaker audio
    sample_double_talk = AudioLevelSample(
        rms=0.38,
        vad_probability=0.92,
        discord_rms=0.45,
        discord_vad_probability=0.94,
        erle_db=15.2,
        aec_active=True,
        raw_mic_rms=0.42,
        bleed_gate_closed=False,
        active_speaker_label="YOUTUBE",
    )
    meter.update_level(sample_double_talk)

    assert meter._bleed_blocked is False
    assert meter._get_mic_status_text() == "DOUBLE-TALK"
    assert meter._get_mic_status_color().name().upper() == "#8B5CF6"


def test_correction_card(qtbot, qapp):
    """Test CorrectionCard display of category, original, and pinpoint highlighting."""
    fb = CoachFeedback(
        has_error=True,
        original="I have go to the office yesterday.",
        corrected="I went to the office yesterday.",
        error_span="have go",
        corrected_span="went",
        category="Verb Tense",
        better_native_alternative="I was at the office yesterday.",
        reason="Use simple past 'went' for finished past events.",
    )
    card = CorrectionCard(fb)
    qtbot.addWidget(card)

    assert "have go" in card.orig_val.text()
    assert "went" in card.corr_val.text()
    assert "[VERB TENSE]" in card.badge_cat.text()
    assert "background-color: #3F1D24" in card.orig_val.text()
    assert "background-color: #133829" in card.corr_val.text()


def test_top_down_feed_order(qtbot, qapp):
    """Test DashboardView inserts newest items at index 0 with LATEST badge."""
    dash = DashboardView()
    qtbot.addWidget(dash)

    seg1 = TranscriptSegment(
        text="First sentence.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=250.0,
    )
    seg2 = TranscriptSegment(
        text="Second sentence.",
        detected_language="en",
        language_probability=0.98,
        inference_latency_ms=180.0,
    )

    dash.add_transcript(seg1)
    dash.add_transcript(seg2)

    # First widget in t_items_layout should be seg2 (newest)
    top_widget = dash.t_items_layout.itemAt(0).widget()
    assert "Second sentence." in top_widget.text_lbl.text()


def test_plain_stream_view(qtbot, qapp):
    """Test PlainStreamView accumulates text and toggles ordering."""
    stream = PlainStreamView()
    qtbot.addWidget(stream)

    seg1 = TranscriptSegment(
        text="First continuous thought.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=150.0,
    )
    seg2 = TranscriptSegment(
        text="Second thought following immediately.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=160.0,
    )

    stream.add_transcript(seg1)
    stream.add_transcript(seg2)

    full_text = stream.text_editor.toPlainText()
    assert "First continuous thought." in full_text
    assert "Second thought following immediately." in full_text
    assert stream._total_sentences == 2

    # Toggle order
    stream._toggle_order()
    assert stream._newest_first is True

    # Clear
    stream.clear_view()
    assert stream.text_editor.toPlainText() == ""
    assert stream._total_sentences == 0


def test_journal_view_markdown_parsing(qtbot, tmp_path):
    """Test JournalView parsing and filtering of markdown files."""
    logs_dir = tmp_path / "logs"
    logs_dir.mkdir()

    sample_md = """# English Learning Journal — 2026-11-02

---

## Chronological Transcript

| Time | Language | Confidence | Latency (ms) | Utterance |
|------|----------|------------|---------------|-----------|
| 10:15:00 | en | 0.98 | 185 | I am working on the database query. |
| 10:16:30 | en | 0.92 | 192 | We need to discuss about this issue. |

---

## Coaching Corrections & Native Upgrades

| Time | Original Utterance | Corrected | Native Alternative | Grammar Rule / Reason |
|------|--------------------|-----------|--------------------|----------------------|
| 10:16:30 | We need to discuss about this issue. | We need to discuss this issue. | Let's look into this problem. | 'Discuss' is transitive; omit 'about'. |
"""
    log_file = logs_dir / "english_learning_log_2026-11-02.md"
    log_file.write_text(sample_md, encoding="utf-8")

    view = JournalView(logs_dir=logs_dir)
    qtbot.addWidget(view)

    assert view.corrections_table.rowCount() == 1
    assert view.transcripts_table.rowCount() == 2

    # Check parsed values
    assert view.corrections_table.item(0, 1).text() == "We need to discuss about this issue."
    assert view.corrections_table.item(0, 2).text() == "We need to discuss this issue."

    # Test search filter
    view.search_input.setText("database")
    view._apply_filter()
    assert view.transcripts_table.rowCount() == 1
    assert view.corrections_table.rowCount() == 0

    view.search_input.setText("")
    view._apply_filter()
    assert view.transcripts_table.rowCount() == 2
    assert view.corrections_table.rowCount() == 1


def test_analytics_view_telemetry(qtbot, qapp):
    """Test AnalyticsView ingestion of SystemTelemetry."""
    view = AnalyticsView()
    qtbot.addWidget(view)

    telem = SystemTelemetry(
        cpu_percent=4.5,
        ram_mb=1200.0,
        vram_allocated_gb=2.15,
        vram_total_gb=8.15,
        average_stt_latency_ms=175.0,
        english_accuracy_percent=95.5,
    )

    view._on_telemetry_updated(telem)

    assert view.card_cpu.value_label.text() == "4.5"
    assert view.card_vram.value_label.text() == "2.15"
    assert view.card_latency.value_label.text() == "175"
    assert view.card_accuracy.value_label.text() == "95.5"


def test_settings_view_load_and_save(qtbot, tmp_path):
    """Test SettingsView loading and updating config.yaml and .env."""
    cfg_file = tmp_path / "config.yaml"
    env_file = tmp_path / ".env"

    initial_cfg = """
audio:
  sample_rate: 16000
  chunk_ms: 30
  vad_threshold: 0.6
  silence_duration_ms: 1500
  pre_roll_ms: 500
stt:
  model_size: small
  device: cuda
  compute_type: float16
coach:
  backend: groq
  groq_model: qwen/qwen3.8-27b
  min_english_words: 4
  notification_cooldown_sec: 20
ui:
  toggle_hotkey: ctrl+alt+m
  enable_toasts: true
"""
    cfg_file.write_text(initial_cfg.strip(), encoding="utf-8")
    env_file.write_text("GROQ_API_KEY=test_key_12345\n", encoding="utf-8")

    settings = SettingsView(config_path=cfg_file, env_path=env_file)
    qtbot.addWidget(settings)

    assert settings.vad_slider.value() == 60
    assert settings.silence_spin.value() == 1500
    assert settings.min_words_spin.value() == 4
    assert settings.api_key_edit.text() == "test_key_12345"
    assert settings.chk_loopback.isChecked() is True
    assert settings.chk_aec.isChecked() is True

    # Modify and save
    settings.vad_slider.setValue(75)
    settings.silence_spin.setValue(1800)
    settings.api_key_edit.setText("new_groq_key_999")
    settings.chk_loopback.setChecked(False)
    settings.chk_aec.setChecked(False)
    idx_eng = settings.aec_engine_combo.findData("subband_nlms")
    if idx_eng >= 0:
        settings.aec_engine_combo.setCurrentIndex(idx_eng)
    idx_coach = settings.coaching_mode_combo.findData("coach_both_separately")
    if idx_coach >= 0:
        settings.coaching_mode_combo.setCurrentIndex(idx_coach)
    settings.save_settings()

    # Verify files on disk
    saved_cfg = cfg_file.read_text(encoding="utf-8")
    assert "0.75" in saved_cfg
    assert "1800" in saved_cfg
    assert "enable_speaker_loopback: false" in saved_cfg
    assert "enable_aec: false" in saved_cfg
    assert "subband_nlms" in saved_cfg
    assert "coach_both_separately" in saved_cfg

    saved_env = env_file.read_text(encoding="utf-8")
    assert "new_groq_key_999" in saved_env


def test_ai_inspector_drawer(qtbot, qapp):
    """Test AIInspectorDrawer populates prompts and switches tabs."""
    drawer = AIInspectorDrawer()
    qtbot.addWidget(drawer)

    record = AITelemetryRecord(
        utterance_id="utt-test-123",
        raw_transcript="I have finished my work.",
        language_detected="en",
        ai_status="REVIEWED",
        model_name="groq/qwen3.8-27b",
        system_prompt="You are an English coach.",
        user_prompt="Evaluate: I have finished my work.",
        raw_response='{"has_error": false}',
        latency_ms=138,
    )
    drawer.update_record(record)

    assert "groq/qwen3.8-27b" in drawer.lbl_model_info.text()
    assert "138 ms" in drawer.lbl_model_info.text()
    assert "Evaluate: I have finished my work." in drawer.edit_prompt.toPlainText()
    assert '{"has_error": false}' in drawer.edit_resp.toPlainText()

    # Switch tabs
    drawer.tabs.setCurrentIndex(1)
    assert drawer.tabs.currentIndex() == 1
    drawer.tabs.setCurrentIndex(0)
    assert drawer.tabs.currentIndex() == 0


def test_transcript_card_telemetry_flow(qtbot, qapp):
    """Test TranscriptCard updates status badges upon receiving telemetry."""
    seg = TranscriptSegment(
        text="I goes to school every day.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=210.0,
    )
    card = TranscriptCard(seg, is_latest=True)
    qtbot.addWidget(card)

    assert not card.latest_badge.isHidden()
    assert card.ai_status_badge.text() == "AI PENDING..."

    # Emit telemetry: REVIEWED
    record = AITelemetryRecord(
        utterance_id=seg.utterance_id,
        raw_transcript=seg.text,
        language_detected="en",
        ai_status="REVIEWED",
        model_name="groq/qwen3.8-27b",
        latency_ms=164,
    )
    card.update_telemetry(record)
    assert "AI REVIEWED" in card.ai_status_badge.text()
    assert "164ms" in card.ai_status_badge.text()

    # Emit telemetry: SKIPPED
    skip_record = AITelemetryRecord(
        utterance_id=seg.utterance_id,
        raw_transcript="Short",
        language_detected="en",
        ai_status="SKIPPED",
        skip_reason="Below min word count (<3 words)",
    )
    card.update_telemetry(skip_record)
    assert "AI SKIPPED" in card.ai_status_badge.text()


def test_cmd_k_modal_actions(qtbot, qapp):
    """Test CmdKModal fuzzy filtering and action dispatch."""
    modal = CmdKModal()
    qtbot.addWidget(modal)

    executed = []
    modal.register_command("Jump to Settings", "Navigation", "Ctrl+5", "fa5s.cog", lambda: executed.append("settings"))
    modal.register_command("Toggle Mute", "Audio", "Ctrl+Alt+M", "fa5s.microphone", lambda: executed.append("mute"))

    assert len(modal._all_commands) == 2

    # Filter for settings
    modal._filter_commands("setting")
    assert modal.list_widget.count() == 1
    assert "Jump to Settings" in modal.list_widget.item(0).text()

    # Execute
    modal._execute_selected()
    assert executed == ["settings"]


def test_frameless_titlebar(qtbot, qapp):
    """Test FramelessTitleBar title, controls and status pill."""
    win = MainWindow()
    qtbot.addWidget(win)

    bar = win.title_bar
    assert "VOICE COACH" in bar.title_lbl.text()
    assert bar.status_pill.text() == "ACTIVE"

    # Mute
    win.toggle_mute()
    assert bar.status_pill.text() == "MUTED"

    # Unmute
    win.toggle_mute()
    assert bar.status_pill.text() == "ACTIVE"


def test_analytics_view_ratio_and_breakdown(qtbot, qapp):
    """Test AnalyticsView language ratio bar and mistake breakdown updates."""
    view = AnalyticsView()
    qtbot.addWidget(view)

    seg_en = TranscriptSegment(text="Hello world", detected_language="en", language_probability=0.99, inference_latency_ms=150.0)
    seg_ar = TranscriptSegment(text="مرحبا", detected_language="ar", language_probability=0.99, inference_latency_ms=160.0)

    view._on_transcript_received(seg_en)
    assert view.lang_ratio_bar.value() == 100

    view._on_transcript_received(seg_ar)
    assert view.lang_ratio_bar.value() == 50
    assert "50% EN / 50% AR" in view.lang_ratio_lbl.text()

    # Coaching feedback category tracking
    fb = CoachFeedback(
        has_error=True,
        original="I go yesterday.",
        corrected="I went yesterday.",
        category="Verb Tense",
        reason="Finished past event.",
        better_native_alternative="I went yesterday.",
    )
    view._on_coaching_received(fb)
    assert "1 Grammar" in view.category_breakdown_lbl.text()


def test_compact_hud_lifecycle(qtbot, qapp):
    """Test CompactHudBar idle state, VAD transitions, and smooth correction expansion."""
    hud = CompactHudBar()
    qtbot.addWidget(hud)

    assert hud.height() == 44
    assert "Listening" in hud.lbl_status.text()
    assert "Fluency Streak" in hud.lbl_streak.text()

    # VAD Speaking state
    hud.set_vad_state(True)
    assert "Speaking" in hud.lbl_status.text()

    hud.set_vad_state(False)
    assert "Listening" in hud.lbl_status.text()

    # Live correction expansion
    hud.show_live_correction(
        wrong_span="I go yesterday",
        correct_span="I went yesterday",
        rule_summary="Past simple required for finished past time",
    )
    assert hud.height() == 76
    assert "I go yesterday" in hud.lbl_wrong.text()
    assert "I went yesterday" in hud.lbl_correct.text()
    assert not hud.correction_drawer.isHidden()


def test_sound_cue_synthesis():
    """Verify synthesized soft wooden/glass tap and harmonic double-tap cues."""
    tap = _synthesize_soft_tap()
    assert len(tap) > 0
    assert hasattr(tap, "shape")
    assert _MISTAKE_CHIME_PCM is not None

    milestone = _synthesize_milestone_double_tap()
    assert len(milestone) > 0
    assert hasattr(milestone, "shape")
    assert _MILESTONE_CHIME_PCM is not None


def test_bilingual_utterance_html_formatting():
    """Verify format_bilingual_utterance_html produces BiDi isolation and error styling."""
    # Monolingual English with flagged error
    html_en = format_bilingual_utterance_html("I go to school yesterday.", error_span="go")
    assert "color: #FBBF24" in html_en
    assert "border-bottom: 1px dotted #F59E0B" in html_en
    assert "go</span>" in html_en

    # Bilingual English with Egyptian Arabic code-switching
    html_ar = format_bilingual_utterance_html("I think that بصراحه this is great.", error_span=None)
    assert "\u2068" in html_ar
    assert "\u2069" in html_ar
    assert "بصراحه" in html_ar


def test_sentence_card_3_states_and_actions(qtbot, qapp):
    """Verify TranscriptCard 3-state progressive disclosure, hotkeys, and actions."""
    seg = TranscriptSegment(
        text="I have visited Cairo yesterday.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=195.0,
    )
    card = TranscriptCard(seg, is_latest=True)
    qtbot.addWidget(card)

    # State 1: Fluent / Default
    assert card.property("state") == "fluent"
    assert card.count_pill.isHidden()
    assert card.insight_drawer.isHidden()

    # State 2: Flagged with Upgrade
    fb = CoachFeedback(
        has_error=True,
        original="I have visited Cairo yesterday.",
        corrected="I visited Cairo yesterday.",
        category="Verb Tense",
        reason="Specific past time marker 'yesterday' requires Past Simple.",
        better_native_alternative="I visited Cairo yesterday.",
    )
    card.apply_coach_feedback(fb)
    assert card.property("state") == "grammar-flag"
    assert not card.count_pill.isHidden()
    assert "1" in card.count_pill.text()

    # State 3: Expanded with Coach Insight Drawer
    card.toggle_expand()
    assert not card.insight_drawer.isHidden()
    assert "I visited Cairo yesterday." in card.rec_lbl.text()
    assert "Specific past time marker" in card.rule_lbl.text()

    # Actions: Copy Native phrasing
    card._copy_native_phrasing()
    assert QApplication.clipboard().text() == "I visited Cairo yesterday."

    # Actions: Star bookmark
    assert not card.is_starred
    card._save_bookmark()
    assert card.is_starred
    card._save_bookmark()
    assert not card.is_starred


def test_fluency_velocity_grid_and_friction_panel(qtbot, qapp):
    """Verify FluencyVelocityGrid and L1TransferPatternPanel updates."""
    grid = FluencyVelocityGrid()
    qtbot.addWidget(grid)
    grid.record_live_utterance(is_clean=True)
    grid.record_live_utterance(is_clean=False)
    assert len(grid.canvas._data) > 0

    panel = L1TransferPatternPanel()
    qtbot.addWidget(panel)
    initial_prep = panel.row_prep.active_count
    panel.record_coaching_category("Preposition error with arrive to")
    assert panel.row_prep.active_count == initial_prep + 1


def test_waveform_meter_set_theme_sync(qtbot, qapp):
    """Verify waveform_meter.set_theme(is_dark) synchronization via DashboardView."""
    dash = DashboardView()
    qtbot.addWidget(dash)

    # Test sync to light mode
    dash.set_theme(False)
    assert dash.waveform._is_dark is False

    # Test sync to dark mode
    dash.set_theme(True)
    assert dash.waveform._is_dark is True


def test_timeline_row_card_margin_metrics_and_spacing(qtbot, qapp):
    """Verify TimelineRowCard margins (22, 18, 22, 18), column and row spacing, and styling."""
    # 1. Spoken by You
    seg_you = TranscriptSegment(
        text="I am testing the new card metrics.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=180.0,
        track="you",
        speaker_label="YOU",
    )
    card_you = TimelineRowCard(seg_you)
    qtbot.addWidget(card_you)

    # Check root margins: QMargins(22, 18, 22, 18)
    margins = card_you.layout().contentsMargins()
    assert margins == QMargins(22, 18, 22, 18)
    assert margins.left() == 22
    assert margins.top() == 18
    assert margins.right() == 22
    assert margins.bottom() == 18

    # Check right column vertical spacing (12px)
    assert card_you.right_col.spacing() == 12

    # Check metadata row horizontal spacing (10px)
    assert card_you.meta_row.spacing() == 10

    # Check left accent bar color for [YOU]
    assert card_you.accent_color == "#8B5CF6"

    # Check spoken sentence typography
    assert ("font-size: 15px;" in card_you.lbl_text.text() or "font-size: 14px;" in card_you.lbl_text.text())
    assert ("font-weight: 600;" in card_you.lbl_text.text() or "font-weight: 500;" in card_you.lbl_text.text())
    assert "line-height: 1.45;" in card_you.lbl_text.text()

    # 2. Spoken by Discord / Call
    seg_discord = TranscriptSegment(
        text="Can you hear me clearly?",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=170.0,
        track="discord",
        speaker_label="DISCORD",
    )
    card_discord = TimelineRowCard(seg_discord)
    qtbot.addWidget(card_discord)
    assert card_discord.accent_color == "#06B6D4"

    # 3. Media / System Speaker
    seg_media = TranscriptSegment(
        text="Welcome to the video playback.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=190.0,
        track="discord",
        speaker_label="YOUTUBE",
    )
    card_media = TimelineRowCard(seg_media)
    qtbot.addWidget(card_media)
    assert card_media.accent_color == "#F59E0B"


def test_asymmetric_timeline_cards_differentiation(qtbot, qapp):
    """Verify YOU Hero Spotlight Card vs SPEAKER Compact Context Strip asymmetric hierarchy."""
    seg_you = TranscriptSegment(
        text="I am presenting the architecture overview.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=210.0,
        track="you",
        speaker_label="YOU",
    )
    card_you = TimelineRowCard(seg_you)
    qtbot.addWidget(card_you)

    assert card_you.is_you is True
    assert card_you.property("trackType") == "you"
    assert "font-size: 15px;" in card_you.lbl_text.text()
    assert "[YOU]" in card_you.pill_speaker.text()

    seg_spk = TranscriptSegment(
        text="All right.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=160.0,
        track="discord",
        speaker_label="DISCORD",
    )
    card_spk = TimelineRowCard(seg_spk)
    qtbot.addWidget(card_spk)

    assert card_spk.is_you is False
    assert card_spk.property("trackType") == "speaker"
    assert "font-size: 13px;" in card_spk.lbl_text.text()
    assert "[DISCORD]" in card_spk.pill_speaker.text()
    # Compact low padding
    margins = card_spk.layout().contentsMargins()
    assert margins.top() == 8
    assert margins.bottom() == 8


def test_dashboard_view_auto_merge_consecutive_speaker_lines(qtbot, qapp):
    """Verify consecutive speaker utterances within 5 seconds merge into a single row."""
    from datetime import datetime, timedelta

    dash = DashboardView()
    qtbot.addWidget(dash)

    base_time = datetime(2026, 11, 2, 22, 0, 0)

    # 1. First speaker utterance
    seg1 = TranscriptSegment(
        text="I'll do this video.",
        detected_language="en",
        language_probability=0.99,
        timestamp=base_time,
        track="discord",
        speaker_label="DISCORD",
        inference_latency_ms=180.0,
    )
    dash.add_transcript(seg1)
    assert len(dash._all_cards) == 1

    # 2. Consecutive speaker utterance within 2 seconds
    seg2 = TranscriptSegment(
        text="All right.",
        detected_language="en",
        language_probability=0.99,
        timestamp=base_time + timedelta(seconds=2),
        track="discord",
        speaker_label="DISCORD",
        inference_latency_ms=190.0,
    )
    dash.add_transcript(seg2)
    # Should be merged into the existing card, not spawn a new one
    assert len(dash._all_cards) == 1
    assert "I'll do this video. All right." in dash._latest_spk_card.segment.text

    # 3. Third speaker utterance within 4 seconds of first
    seg3 = TranscriptSegment(
        text="Okay",
        detected_language="en",
        language_probability=0.99,
        timestamp=base_time + timedelta(seconds=4),
        track="discord",
        speaker_label="DISCORD",
        inference_latency_ms=175.0,
    )
    dash.add_transcript(seg3)
    assert len(dash._all_cards) == 1
    assert "I'll do this video. All right. Okay" in dash._latest_spk_card.segment.text

    # 4. User speech interrupts
    seg_you = TranscriptSegment(
        text="Thanks for checking.",
        detected_language="en",
        language_probability=0.99,
        timestamp=base_time + timedelta(seconds=6),
        track="you",
        speaker_label="YOU",
        inference_latency_ms=210.0,
    )
    dash.add_transcript(seg_you)
    assert len(dash._all_cards) == 2

    # 5. Speaker speaks again after YOU
    seg4 = TranscriptSegment(
        text="No problem.",
        detected_language="en",
        language_probability=0.99,
        timestamp=base_time + timedelta(seconds=7),
        track="discord",
        speaker_label="DISCORD",
        inference_latency_ms=160.0,
    )
    dash.add_transcript(seg4)
    # Since YOU spoke in between, speaker cannot merge over YOU
    assert len(dash._all_cards) == 3


def test_dashboard_view_filter_buttons_metrics_and_spacing(qtbot, qapp):
    """Verify DashboardView 32px filter buttons and layout spacing."""
    dash = DashboardView()
    qtbot.addWidget(dash)

    # Check filter button fixed heights
    assert dash.btn_filter_all.maximumHeight() == 32
    assert dash.btn_filter_corrections.maximumHeight() == 32
    assert dash.btn_track_all.maximumHeight() == 32
    assert dash.btn_track_you.maximumHeight() == 32
    assert dash.btn_track_discord.maximumHeight() == 32

    # Check button text and active state
    assert dash.btn_filter_all.isChecked() is True
    assert dash.btn_track_all.isChecked() is True


def test_dashboard_view_skips_arabic_transcripts(qtbot, qapp):
    """Verify DashboardView skips Arabic utterances from the activity timeline."""
    dash = DashboardView()
    qtbot.addWidget(dash)

    # 1. Arabic segment with detected_language="ar"
    seg_ar = TranscriptSegment(
        text="مرحبا كيف الحال",
        detected_language="ar",
        language_probability=0.98,
        track="you",
        speaker_label="YOU",
        inference_latency_ms=150.0,
    )
    dash.add_transcript(seg_ar)
    assert len(dash._all_cards) == 0

    # 2. Arabic speaker segment
    seg_ar_spk = TranscriptSegment(
        text="تمام الحمد لله",
        detected_language="ar",
        language_probability=0.99,
        track="discord",
        speaker_label="DISCORD",
        inference_latency_ms=140.0,
    )
    dash.add_transcript(seg_ar_spk)
    assert len(dash._all_cards) == 0

    # 3. Pure Arabic script even if detected_language not marked as 'ar'
    seg_ar_script = TranscriptSegment(
        text="صباح الخير جميعا",
        detected_language="unknown",
        language_probability=0.5,
        track="you",
        speaker_label="YOU",
        inference_latency_ms=160.0,
    )
    dash.add_transcript(seg_ar_script)
    assert len(dash._all_cards) == 0

    # 4. English segment should be added normally
    seg_en = TranscriptSegment(
        text="Good morning everyone.",
        detected_language="en",
        language_probability=0.99,
        track="you",
        speaker_label="YOU",
        inference_latency_ms=180.0,
    )
    dash.add_transcript(seg_en)
    assert len(dash._all_cards) == 1
    assert "Good morning everyone." in dash._latest_you_card.segment.text



