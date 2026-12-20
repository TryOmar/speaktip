# Agent Guidelines & Project Instructions

### ⚡ Execution & Testing Rules (CRITICAL - DO NOT VIOLATE)
1. **NEVER run the full test suite (`pytest` or `pytest tests`).** The full suite takes >60s and causes background-task polling loops.
2. **Run ONLY targeted test files** matching the files you modified (takes <2 seconds):
   - For UI changes: `.\.venv\Scripts\python.exe -m pytest tests/test_gui.py tests/test_theme_parity.py -q` (or `.venv\Scripts\pytest.exe tests/test_gui.py tests/test_theme_parity.py -q`)
   - For AEC/Audio changes: `.\.venv\Scripts\python.exe -m pytest tests/test_aec_engine.py tests/test_dual_capture.py -q` (or `.venv\Scripts\pytest.exe tests/test_aec_engine.py tests/test_dual_capture.py -q`)
3. **Wait synchronously:** When calling `run_command`, set `WaitMsBeforeAsync` to `10000` (10 seconds) so fast targeted tests finish in a single turn without spawning background polling tasks.
