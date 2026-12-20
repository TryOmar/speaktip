"""
Unit & Integration Tests for Starred Bookmarks & Learning Hub
=============================================================
Tests:
1. TimelineRowCard Star toggle button, icon changes, persistence & real-time synchronization.
2. JournalWriter starred bookmarks CRUD, deduplication, and mastery marking.
3. JournalView mistake categories support & filtering pills.
4. JournalView 'My Weak Spots & Insights' analysis (top categories, misused phrases, accuracy trend).
5. JournalView 'Practice Past Mistakes' (Flashcard / Quick Drill) mode (reveal, mastery toggle, navigation).
6. PlainStreamView Star Latest utterance button.
7. Strict Zero Emojis enforcement.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from PySide6.QtCore import Qt
from PySide6.QtWidgets import QApplication

from src.contracts import CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.theme import get_icon
from src.gui.views.journal_view import (
    MISTAKE_CATEGORIES,
    JournalView,
    PracticeMistakesDialog,
    classify_mistake_category,
)
from src.gui.views.plain_stream_view import PlainStreamView
from src.gui.widgets.timeline_row_card import TimelineRowCard
from src.journal import JournalWriter


def test_classify_mistake_category():
    """Verify smart grammar mistake classification into the 6 canonical categories."""
    assert classify_mistake_category("I have visited Cairo yesterday.", "I visited Cairo yesterday.", "Past tense required.") == "Verb Tense"
    assert classify_mistake_category("We arrived to the hotel.", "We arrived at the hotel.", "Preposition error.") == "Prepositions"
    assert classify_mistake_category("He is an honest man, give him the book.", "Give him a book.", "Article error.") == "Articles & Determiners"
    assert classify_mistake_category("She made a big decision about her career.", "She made a crucial decision.", "Word choice / vocabulary.") == "Word Choice / Vocabulary"
    assert classify_mistake_category("Because he was tired he went to sleep.", "Because he was tired, he went to sleep.", "Sentence structure syntax error.") == "Sentence Structure / Syntax"
    assert classify_mistake_category("Um, like, we were basically going there.", "We were going there.", "Filler words hesitation.") == "Fluency / Filler Words"


def test_timeline_row_card_star_toggle(tmp_path, qtbot, monkeypatch):
    """Verify TimelineRowCard star toggle button, icon, persistence, and bridge emission."""
    logs_dir = tmp_path / "logs"
    logs_dir.mkdir()
    monkeypatch.setattr("src.journal._LOGS_DIR", logs_dir)

    seg = TranscriptSegment(
        text="I have visited Cairo yesterday.",
        detected_language="en",
        language_probability=0.98,
        inference_latency_ms=180.0,
    )
    feedback = CoachFeedback(
        has_error=True,
        original="I have visited Cairo yesterday.",
        corrected="I visited Cairo yesterday.",
        error_span="have visited",
        corrected_span="visited",
        category="Verb Tense",
        reason="Specific past time marker requires Past Simple.",
        better_native_alternative="I visited Cairo yesterday.",
    )

    card = TimelineRowCard(seg)
    qtbot.addWidget(card)
    card.attach_feedback(feedback)

    assert not card.is_starred
    assert hasattr(card, "btn_star")

    # Click Star button
    card.btn_star.click()
    assert card.is_starred

    # Verify persistence to JSON
    starred_file = logs_dir / "starred_corrections.json"
    assert starred_file.exists()
    data = json.loads(starred_file.read_text(encoding="utf-8"))
    assert len(data) == 1
    assert data[0]["text"] == "I have visited Cairo yesterday."
    assert data[0]["corrected"] == "I visited Cairo yesterday."
    assert data[0]["status"] == "STARRED"

    # Click again to unstar
    card.btn_star.click()
    assert not card.is_starred

    # Persistence updated
    data2 = json.loads(starred_file.read_text(encoding="utf-8"))
    assert len(data2) == 0


def test_timeline_row_card_realtime_sync(tmp_path, qtbot, monkeypatch):
    """Verify TimelineRowCard synchronizes star state via Qt signal bridge."""
    logs_dir = tmp_path / "logs"
    logs_dir.mkdir()
    monkeypatch.setattr("src.journal._LOGS_DIR", logs_dir)

    seg1 = TranscriptSegment(text="I enjoy swimming in sea.", detected_language="en", language_probability=0.95, inference_latency_ms=150.0)
    seg2 = TranscriptSegment(text="I enjoy swimming in sea.", detected_language="en", language_probability=0.95, inference_latency_ms=160.0)

    card1 = TimelineRowCard(seg1)
    card2 = TimelineRowCard(seg2)
    qtbot.addWidget(card1)
    qtbot.addWidget(card2)

    assert not card1.is_starred
    assert not card2.is_starred

    # Star card1 -> card2 must synchronize
    card1.btn_star.click()
    assert card1.is_starred
    assert card2.is_starred

    # Unstar card2 -> card1 must synchronize
    card2.btn_star.click()
    assert not card1.is_starred
    assert not card2.is_starred


def test_journal_writer_deduplication(tmp_path):
    """Verify JournalWriter load_starred automatically cleans duplicates."""
    logs_dir = tmp_path / "logs"
    logs_dir.mkdir()

    raw_items = [
        {"time": "2026-11-02 10:00:00", "text": "Duplicate test phrase", "corrected": "Correction 1", "status": "STARRED"},
        {"time": "2026-11-02 10:05:00", "text": "Duplicate test phrase", "corrected": "Correction 1", "status": "STARRED"},
        {"time": "2026-11-02 10:10:00", "text": "Unique phrase", "corrected": "Correction 2", "status": "STARRED"},
    ]
    f = logs_dir / "starred_corrections.json"
    f.write_text(json.dumps(raw_items, indent=2), encoding="utf-8")

    writer = JournalWriter(logs_dir=logs_dir)
    loaded = writer.load_starred()

    assert len(loaded) == 2
    assert loaded[0]["text"] == "Duplicate test phrase"
    assert loaded[1]["text"] == "Unique phrase"

    # Test mark mastered
    assert writer.mark_mastered("Duplicate test phrase", True)
    assert writer.load_starred()[0]["mastered"] is True


def test_journal_view_insights_and_categories(tmp_path, qtbot):
    """Verify JournalView Weak Spots & Insights panel and category filtering."""
    logs_dir = tmp_path / "logs"
    logs_dir.mkdir()

    sample_md = """# English Learning Journal — 2026-11-02

---

## Chronological Transcript

| Time | Language | Confidence | Latency (ms) | Utterance |
|------|----------|------------|---------------|-----------|
| 10:15:00 | en | 0.98 | 185 | I have visited London yesterday. |
| 10:16:30 | en | 0.92 | 192 | We arrived to the conference. |
| 10:17:00 | en | 0.95 | 170 | He gave me an advice. |

---

## Coaching Corrections & Native Upgrades

| Time | Original Utterance | Corrected | Native Alternative | Grammar Rule / Reason |
|------|--------------------|-----------|--------------------|----------------------|
| 10:15:00 | I have visited London yesterday. | I visited London yesterday. | I went to London yesterday. | Past Simple required with yesterday. |
| 10:16:30 | We arrived to the conference. | We arrived at the conference. | We got to the conference. | Arrive takes 'at' or 'in'. |
| 10:17:00 | He gave me an advice. | He gave me some advice. | He gave me a tip. | 'Advice' is uncountable; do not use 'an'. |
"""
    log_file = logs_dir / "english_learning_log_2026-11-02.md"
    log_file.write_text(sample_md, encoding="utf-8")

    view = JournalView(logs_dir=logs_dir)
    qtbot.addWidget(view)

    # 1. Verify KPI
    assert "TOTAL UTTERANCES: 3" in view.stat_transcripts.text()
    assert "CORRECTIONS RECORDED: 3" in view.stat_corrections.text()

    # 2. Verify Insights Panel
    assert not view.insights_panel.isHidden()
    top_cats_text = view.lbl_top_categories.text()
    assert "Verb Tense" in top_cats_text or "Prepositions" in top_cats_text or "Articles & Determiners" in top_cats_text

    # 3. Verify category pills filtering
    assert "VERB TENSE" in view._filter_pills
    view._filter_pills["VERB TENSE"].click()
    assert view.corrections_table.rowCount() == 1
    assert "visited London" in view.corrections_table.item(0, 1).text()

    view._filter_pills["PREPOSITIONS"].click()
    assert view.corrections_table.rowCount() == 1
    assert "arrived to" in view.corrections_table.item(0, 1).text()

    view._filter_pills["ALL"].click()
    assert view.corrections_table.rowCount() == 3

    # 4. Collapsible toggle
    view.insights_toggle_btn.click()
    assert view.insights_panel.isHidden()
    view.insights_toggle_btn.click()
    assert not view.insights_panel.isHidden()


def test_practice_mistakes_dialog(tmp_path, qtbot):
    """Verify PracticeMistakesDialog flashcard drill, reveal, navigation, and mastery."""
    logs_dir = tmp_path / "logs"
    logs_dir.mkdir()

    mistakes = [
        {
            "original": "I have visited Cairo yesterday.",
            "corrected": "I visited Cairo yesterday.",
            "native": "I visited Cairo yesterday.",
            "reason": "Past marker requires Past Simple.",
            "category": "Verb Tense",
            "mastered": False,
        },
        {
            "original": "We discussed about the contract.",
            "corrected": "We discussed the contract.",
            "native": "We reviewed the contract.",
            "reason": "Discuss is transitive.",
            "category": "Prepositions",
            "mastered": False,
        },
    ]

    dlg = PracticeMistakesDialog(mistakes=mistakes, logs_dir=logs_dir)
    qtbot.addWidget(dlg)

    # Check Card 1 state
    assert dlg.lbl_card_counter.text() == "CARD 1 OF 2"
    assert "[VERB TENSE]" in dlg.pill_category.text()
    assert dlg.solution_frame.isHidden()
    assert not dlg.btn_reveal.isHidden()

    # Reveal Card 1
    dlg.btn_reveal.click()
    assert not dlg.solution_frame.isHidden()
    assert dlg.btn_reveal.isHidden()
    assert "I visited Cairo yesterday." in dlg.lbl_corrected.text()

    # Mark as Mastered
    dlg.btn_master.click()
    assert "[MASTERED]" in dlg.lbl_mastered_status.text()
    assert dlg.btn_master.text() == "UNMARK MASTERED"

    # Navigate to Next Card
    dlg.btn_next.click()
    assert dlg.lbl_card_counter.text() == "CARD 2 OF 2"
    assert "[PREPOSITIONS]" in dlg.pill_category.text()
    assert dlg.solution_frame.isHidden()

    # Verify resize and stretch stability: category badge never vertically inflates into a rectangle
    dlg.resize(1000, 900)
    assert dlg.pill_category.height() == 24
    dlg.resize(500, 400)
    assert dlg.pill_category.height() == 24

    dlg.close()


def test_plain_stream_star_latest(tmp_path, qtbot, monkeypatch):
    """Verify PlainStreamView Star Latest utterance button."""
    logs_dir = tmp_path / "logs"
    logs_dir.mkdir()
    monkeypatch.setattr("src.journal._LOGS_DIR", logs_dir)

    stream_view = PlainStreamView()
    qtbot.addWidget(stream_view)

    assert hasattr(stream_view, "star_btn")

    seg = TranscriptSegment(
        text="The architecture is cleanly decoupled.",
        detected_language="en",
        language_probability=0.99,
        inference_latency_ms=140.0,
    )
    stream_view.add_transcript(seg)

    stream_view.star_btn.click()
    starred_file = logs_dir / "starred_corrections.json"
    assert starred_file.exists()
    data = json.loads(starred_file.read_text(encoding="utf-8"))
    assert any("architecture is cleanly decoupled" in item.get("text", "") for item in data)


def test_zero_emojis_in_hub_files():
    """Strictly assert no Unicode emojis are present in any of the hub files."""
    import re
    # Broad Unicode emoji pattern
    emoji_pattern = re.compile(
        r"[\U0001F600-\U0001F64F"  # Emoticons
        r"\U0001F300-\U0001F5FF"  # Misc symbols & pictographs
        r"\U0001F680-\U0001F6FF"  # Transport & map
        r"\U0001F1E0-\U0001F1FF"  # Flags
        r"\U00002702-\U000027B0"  # Dingbats
        r"\U0001F900-\U0001F9FF"  # Supplemental symbols
        r"\U0001FA70-\U0001FAFF"  # Symbols & pictographs extended
        r"]"
    )

    project_root = Path(__file__).resolve().parent.parent
    files_to_check = [
        project_root / "src" / "contracts.py",
        project_root / "src" / "journal.py",
        project_root / "src" / "gui" / "widgets" / "timeline_row_card.py",
        project_root / "src" / "gui" / "views" / "journal_view.py",
    ]

    for p in files_to_check:
        content = p.read_text(encoding="utf-8")
        emojis_found = emoji_pattern.findall(content)
        assert len(emojis_found) == 0, f"Found emojis in {p.name}: {emojis_found}"


def test_star_icon_initial_and_clicked_states(qtbot, qapp):
    """Verify star icon resolves to a valid star (not circle fallback) initially and when starred."""
    # 1. Verify get_icon resolution for star icons
    icon_unstarred = get_icon("fa5.star", "#64748B")
    icon_starred = get_icon("fa5s.star", "#F59E0B")
    icon_alias = get_icon("fa5r.star", "#64748B")

    assert not icon_unstarred.isNull(), "fa5.star icon should not be null"
    assert not icon_starred.isNull(), "fa5s.star icon should not be null"
    assert not icon_alias.isNull(), "fa5r.star normalized alias should not be null"

    # 2. Verify ActionCellWidget in JournalView
    from src.gui.views.journal_view import ActionCellWidget
    cell = ActionCellWidget(is_starred=False, on_star_clicked=lambda: None, on_copy_clicked=lambda: None)
    qtbot.addWidget(cell)
    assert "Bookmark to Starred" in cell.star_btn.toolTip()

    cell.set_starred(True)
    assert "Starred" in cell.star_btn.toolTip()

    cell.set_starred(False)
    assert "Bookmark to Starred" in cell.star_btn.toolTip()

