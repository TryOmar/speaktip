"""
Unit Tests for AI Requests & Quotas Analytics View
===================================================
Validates:
1. Strict zero-emoji policy in ai_analytics_view.py.
2. AIAnalyticsView instantiation and layout components.
3. Ingestion of STT (TranscriptSegment) and LLM (AITelemetryRecord) records.
4. Quotas calculation (RPM, RPD, TPM, TPD) and Local vs Remote Offload Ratio.
5. AI Model Performance Matrix table aggregation (Avg, P95, Throughput, Flags).
6. Filtering by location, model, status, and snippet text.
7. Row click and PayloadInspectorDrawer payload inspection.
8. PayloadInspectorDialog modal popout.
9. CSV audit export and clear logs lifecycle.
10. MainWindow CmdK registration and Ctrl+6 shortcut integration.

Strictly zero emojis are used anywhere in this file.
"""

from __future__ import annotations

import csv
from datetime import datetime
from pathlib import Path
import re
from unittest.mock import patch
import pytest

from PySide6.QtCore import Qt
from PySide6.QtWidgets import QApplication

from src.contracts import AITelemetryRecord, CoachFeedback, TranscriptSegment
from src.gui.bridge import bridge
from src.gui.main_window import MainWindow
from src.gui.views.ai_analytics_view import (
    AIAnalyticsView,
    AIRequestRecord,
    AIRequestsInspectorView,
    PayloadInspectorDialog,
    PayloadInspectorDrawer,
    detect_execution_type,
)


EMOJI_PATTERN = re.compile(r'[\U0001F300-\U0001FAFF\u2600-\u27BF]', flags=re.UNICODE)


@pytest.fixture(scope="session")
def qapp():
    app = QApplication.instance()
    if app is None:
        app = QApplication([])
    yield app


def test_zero_emojis_in_ai_analytics_view():
    """Verify zero emojis exist in ai_analytics_view.py."""
    view_path = Path(__file__).resolve().parent.parent / "src" / "gui" / "views" / "ai_analytics_view.py"
    assert view_path.exists()
    content = view_path.read_text(encoding="utf-8")
    matches = EMOJI_PATTERN.findall(content)
    assert not matches, f"Emoji violations found in ai_analytics_view.py: {matches}"


def test_detect_execution_type():
    """Test LOCAL vs REMOTE classification helper."""
    assert detect_execution_type("whisper-small", "STT") == "LOCAL"
    assert detect_execution_type("whisper-large-v3-turbo", "STT") == "LOCAL"
    assert detect_execution_type("groq/llama-3.3-70b-versatile", "LLM") == "REMOTE"
    assert detect_execution_type("llama-3.3-70b-versatile", "LLM") == "REMOTE"
    assert detect_execution_type("ollama/qwen2.5:7b", "LLM") == "LOCAL"
    assert detect_execution_type("qwen2.5:7b-instruct", "LLM") == "LOCAL"
    assert detect_execution_type("openai/gpt-4o", "LLM") == "REMOTE"


def test_ai_analytics_view_init(qtbot, qapp):
    """Test AIAnalyticsView creation, default state, and components."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    assert view.objectName() == "AIAnalyticsView"
    assert AIRequestsInspectorView is AIAnalyticsView
    assert view.table_requests.columnCount() == 8
    assert view.table_matrix.columnCount() == 8
    assert view.bar_rpm.value() == 0
    assert view.bar_rpd.value() == 0
    assert view.bar_tpm.value() == 0
    assert view.bar_tpd.value() == 0
    assert "100.0% LOCAL OFFLOAD" in view.lbl_offload_ratio.text()
    assert isinstance(view.drawer, PayloadInspectorDrawer)


def test_ingest_stt_transcript_segment(qtbot, qapp):
    """Test live STT transcript ingestion and UI rendering."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    seg = TranscriptSegment(
        text="Hello and welcome to Voice Coach Pro.",
        detected_language="en",
        language_probability=0.98,
        inference_latency_ms=215.4,
        timestamp=datetime.now(),
        utterance_id="utt_test_001",
    )

    bridge.transcript_received.emit(seg)

    requests = view.get_requests()
    assert len(requests) == 1
    req = requests[0]
    assert req.request_type == "STT"
    assert req.execution_type == "LOCAL"
    assert req.model_name == "whisper-small"
    assert req.latency_ms == pytest.approx(215.4, rel=1e-2)
    assert req.snippet == "Hello and welcome to Voice Coach Pro."
    assert view.table_requests.rowCount() == 1


def test_ingest_llm_telemetry_record(qtbot, qapp):
    """Test live LLM AITelemetryRecord ingestion via bridge signals."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    rec = AITelemetryRecord(
        utterance_id="utt_llm_002",
        raw_transcript="I has gone to the store yesterday.",
        language_detected="en",
        ai_status="REVIEWED",
        model_name="llama-3.3-70b-versatile",
        system_prompt="You are an elite English coach.",
        user_prompt="I has gone to the store yesterday.",
        raw_response='{"has_error": true, "original": "I has gone", "corrected": "I went"}',
        latency_ms=340,
        tokens_used=48,
        timestamp=datetime.now().timestamp(),
    )

    bridge.telemetry_record_emitted.emit(rec)

    requests = view.get_requests()
    assert len(requests) == 1
    req = requests[0]
    assert req.request_type == "LLM"
    assert req.execution_type == "REMOTE"
    assert req.model_name == "llama-3.3-70b-versatile"
    assert req.latency_ms == 340.0
    assert req.token_usage == 48
    assert req.flagged is True
    assert view.table_requests.rowCount() == 1


def test_ai_record_logged_signal_dict(qtbot, qapp):
    """Test logging an event via dictionary payload on ai_record_logged signal."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    payload = {
        "request_id": "req_custom_99",
        "timestamp": datetime.now(),
        "request_type": "LLM",
        "model_name": "ollama/qwen2.5:7b",
        "latency_ms": 195.0,
        "token_usage": 32,
        "status": "SUCCESS",
        "snippet": "Custom test prompt snippet",
        "prompt_payload": "System: evaluate\nUser: prompt",
        "response_payload": "No errors detected.",
        "flagged": False,
    }

    bridge.ai_record_logged.emit(payload)

    requests = view.get_requests()
    assert len(requests) == 1
    req = requests[0]
    assert req.request_id == "req_custom_99"
    assert req.execution_type == "LOCAL"
    assert req.token_usage == 32
    assert req.latency_ms == 195.0


def test_quotas_and_offload_ratio_calculation(qtbot, qapp):
    """Test rate-limit and offload ratio calculations with mixed local & remote."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    # 3 Local requests
    for i in range(3):
        view.log_request(
            model_name="whisper-small",
            request_type="STT",
            latency_ms=200.0,
            token_usage=10,
            execution_type="LOCAL",
        )

    # 1 Remote request
    view.log_request(
        model_name="groq/llama-3.3-70b",
        request_type="LLM",
        latency_ms=450.0,
        token_usage=90,
        execution_type="REMOTE",
    )

    metrics = view.get_quota_metrics()
    assert metrics["rpm"] == 4
    assert metrics["rpd"] == 4
    assert metrics["tpm"] == 120  # 3*10 + 90
    assert metrics["tpd"] == 120
    assert metrics["offload_ratio"] == 75  # 3/4 = 75% local

    assert "75.0% LOCAL OFFLOAD" in view.lbl_offload_ratio.text()
    assert "Local: 3 reqs (75.0%)" in view.lbl_offload_stats.text()
    assert "Remote: 1 reqs (25.0%)" in view.lbl_offload_stats.text()


def test_model_performance_matrix_aggregation(qtbot, qapp):
    """Test AI Model Performance Matrix table computation."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    # Insert 2 requests for whisper-small
    view.log_request("whisper-small", request_type="STT", latency_ms=100.0, token_usage=10)
    view.log_request("whisper-small", request_type="STT", latency_ms=200.0, token_usage=20)

    # Insert 2 requests for groq/llama-3.3-70b (one flagged)
    view.log_request("groq/llama-3.3-70b", request_type="LLM", latency_ms=300.0, token_usage=50, flagged=True)
    view.log_request("groq/llama-3.3-70b", request_type="LLM", latency_ms=500.0, token_usage=50, flagged=False)

    assert view.table_matrix.rowCount() == 2

    # Verify whisper row
    whisper_row = None
    llama_row = None
    for r in range(view.table_matrix.rowCount()):
        m_name = view.table_matrix.item(r, 0).text()
        if m_name == "whisper-small":
            whisper_row = r
        elif m_name == "groq/llama-3.3-70b":
            llama_row = r

    assert whisper_row is not None
    assert llama_row is not None

    # Whisper: total reqs = 2, avg = 150.0 ms
    assert view.table_matrix.item(whisper_row, 3).text() == "2"
    assert "150.0 ms" in view.table_matrix.item(whisper_row, 4).text()
    assert "[LOCAL]" in view.table_matrix.item(whisper_row, 2).text()

    # Llama: total reqs = 2, avg = 400.0 ms, p95 = 500.0 ms, flag trigger rate = 50.0%
    assert view.table_matrix.item(llama_row, 3).text() == "2"
    assert "400.0 ms" in view.table_matrix.item(llama_row, 4).text()
    assert "500.0 ms" in view.table_matrix.item(llama_row, 5).text()
    assert "50.0%" in view.table_matrix.item(llama_row, 7).text()
    assert "[REMOTE]" in view.table_matrix.item(llama_row, 2).text()


def test_filters(qtbot, qapp):
    """Test filtering requests table by location, model, status, and query."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    view.log_request("whisper-small", request_type="STT", execution_type="LOCAL", status="SUCCESS", snippet="apple pie")
    view.log_request("groq/llama-3.3-70b", request_type="LLM", execution_type="REMOTE", status="REVIEWED", snippet="banana bread")
    view.log_request("ollama/qwen", request_type="LLM", execution_type="LOCAL", status="ERROR", snippet="cherry tart")

    assert view.table_requests.rowCount() == 3

    # 1. Filter by location: LOCAL ONLY
    view.combo_filter_loc.setCurrentIndex(1)  # LOCATION: LOCAL ONLY
    assert view.table_requests.rowCount() == 2

    # 2. Filter by location: REMOTE ONLY
    view.combo_filter_loc.setCurrentIndex(2)  # LOCATION: REMOTE ONLY
    assert view.table_requests.rowCount() == 1
    assert "banana bread" in view.table_requests.item(0, 4).text()

    # Reset location
    view.combo_filter_loc.setCurrentIndex(0)
    assert view.table_requests.rowCount() == 3

    # 3. Filter by search text
    view.txt_filter_search.setText("cherry")
    assert view.table_requests.rowCount() == 1
    assert "cherry tart" in view.table_requests.item(0, 4).text()

    # Reset search
    view.txt_filter_search.clear()
    assert view.table_requests.rowCount() == 3

    # 4. Filter by status: ERROR
    view.combo_filter_status.setCurrentText("ERROR")
    assert view.table_requests.rowCount() == 1
    assert "ERROR" in view.table_requests.item(0, 7).text()

    # 5. Reset button
    view._reset_filters()
    assert view.table_requests.rowCount() == 3


def test_row_selection_and_drawer(qtbot, qapp):
    """Test clicking a row displays payload in drawer."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    req = view.log_request(
        model_name="groq/llama-3.3-70b",
        request_type="LLM",
        latency_ms=250.0,
        token_usage=35,
        status="REVIEWED",
        snippet="He go to work yesterday.",
        prompt_payload="System: You are an English coach.\nUser: He go to work yesterday.",
        response_payload='{"has_error": true, "original": "He go", "corrected": "He went"}',
    )

    # Select row 0
    view.table_requests.selectRow(0)

    assert "PAYLOAD INSPECTOR" in view.drawer.lbl_title.text()
    assert "groq/llama-3.3-70b" in view.drawer.lbl_title.text()
    assert "He go to work yesterday." in view.drawer.edit_prompt.toPlainText()
    assert "He went" in view.drawer.edit_resp.toPlainText()

    # Test clipboard copy functions don't raise
    view.drawer._copy_prompt()
    view.drawer._copy_response()


def test_payload_inspector_dialog(qtbot, qapp):
    """Test PayloadInspectorDialog modal layout and tabs."""
    rec = AIRequestRecord(
        request_id="test_modal_1",
        timestamp=datetime.now(),
        request_type="LLM",
        model_name="llama-3.3-70b-versatile",
        execution_type="REMOTE",
        latency_ms=280.0,
        token_usage=45,
        status="REVIEWED",
        snippet="Sample utterance for modal test",
        prompt_payload="System Prompt Here\nUser Input Here",
        response_payload='{"has_error": false}',
    )

    dlg = PayloadInspectorDialog(rec)
    qtbot.addWidget(dlg)

    assert "AI Payload Inspector - test_modal_1" in dlg.windowTitle()
    assert dlg.minimumWidth() >= 600
    assert dlg.minimumHeight() >= 400


def test_clear_logs(qtbot, qapp):
    """Test clear logs resets requests, tables, and drawer."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    view.log_request("whisper-small", request_type="STT", latency_ms=120.0)
    assert len(view.get_requests()) == 1

    view.clear_logs()
    assert len(view.get_requests()) == 0
    assert view.table_requests.rowCount() == 0
    assert view.table_matrix.rowCount() == 0
    assert view.bar_rpm.value() == 0


def test_export_csv(qtbot, qapp, tmp_path):
    """Test CSV export functionality."""
    view = AIAnalyticsView()
    qtbot.addWidget(view)

    view.log_request(
        model_name="whisper-small",
        request_type="STT",
        latency_ms=180.0,
        token_usage=12,
        snippet="Testing csv export",
        prompt_payload="Audio info",
        response_payload="Testing csv export",
    )

    csv_target = tmp_path / "test_audit.csv"
    with patch("PySide6.QtWidgets.QFileDialog.getSaveFileName", return_value=(str(csv_target), "CSV")):
        exported = view.export_csv()
        assert exported == str(csv_target)
        assert csv_target.exists()

        with open(csv_target, "r", encoding="utf-8") as f:
            reader = list(csv.reader(f))
            assert len(reader) == 2  # Header + 1 record
            assert reader[0][0] == "Request_ID"
            assert reader[1][3] == "whisper-small"
            assert reader[1][4] == "LOCAL"


def test_main_window_integration_tab_6(qtbot, qapp):
    """Test MainWindow 6th navigation button, hotkey Ctrl+6, and CmdK registration."""
    window = MainWindow()
    qtbot.addWidget(window)

    # 1. 6 Views stacked
    assert window.stack.count() == 6
    assert isinstance(window.stack.widget(5), AIAnalyticsView)

    # 2. 6 Navigation buttons
    assert len(window.nav_buttons) == 6
    assert "AI Requests & Quotas" in window.nav_buttons[5].text()

    # 3. View switching to 5
    window.switch_view(5)
    assert window.stack.currentIndex() == 5
    assert window.nav_buttons[5].isChecked()

    # 4. CmdK command registered
    commands = window.cmd_k._all_commands
    matching = [c for c in commands if "AI Requests & Quotas" in c.title]
    assert len(matching) == 1
    assert matching[0].shortcut == "Ctrl+6"
    assert matching[0].category == "Navigation"
