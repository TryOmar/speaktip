"""
Settings View — Hardware & AI Pipeline Configuration
=====================================================
Live configuration interface for Audio devices, Silero VAD,
faster-whisper STT, Groq/Ollama Coach, and system notifications.
Strictly zero emojis.
"""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, Dict

from PySide6.QtCore import Qt, QThread, Signal
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDoubleSpinBox,
    QFormLayout,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QProgressBar,
    QPushButton,
    QScrollArea,
    QSlider,
    QSpinBox,
    QVBoxLayout,
    QWidget,
)
import yaml

from src.gui.bridge import bridge
from src.gui.theme import (
    ACCENT_PRIMARY,
    BG_ELEVATED,
    BG_PRIMARY,
    BG_SURFACE,
    BORDER_SUBTLE,
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_PRIMARY,
    TEXT_SECONDARY,
    get_icon,
)


class ConnectionTestWorker(QThread):
    """Background worker for testing LLM API connection asynchronously."""

    finished_test = Signal(bool, str, int)

    def __init__(self, backend: str, model: str, api_key: str, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.backend = backend
        self.model = model
        self.api_key = api_key

    def run(self) -> None:
        start_time = time.perf_counter()
        try:
            if self.backend == "groq":
                from groq import Groq

                client = Groq(api_key=self.api_key)
                client.chat.completions.create(
                    model=self.model,
                    messages=[{"role": "user", "content": "ping"}],
                    max_tokens=1,
                    temperature=0.0,
                )
            else:
                import urllib.request

                req = urllib.request.Request("http://localhost:11434/api/tags", method="GET")
                with urllib.request.urlopen(req, timeout=3) as resp:
                    if resp.status != 200:
                        raise RuntimeError(f"HTTP Status {resp.status}")
            lat_ms = int((time.perf_counter() - start_time) * 1000)
            self.finished_test.emit(True, "", lat_ms)
        except Exception as e:
            lat_ms = int((time.perf_counter() - start_time) * 1000)
            err_msg = str(e)
            if len(err_msg) > 60:
                err_msg = err_msg[:57] + "..."
            self.finished_test.emit(False, err_msg, lat_ms)


class SettingsView(QWidget):
    """View 4: Engine preferences and hardware configuration."""

    def __init__(
        self,
        config_path: Path | str | None = None,
        env_path: Path | str | None = None,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)

        base_dir = Path(__file__).resolve().parent.parent.parent.parent
        self.config_path = Path(config_path) if config_path else base_dir / "config.yaml"
        self.env_path = Path(env_path) if env_path else base_dir / ".env"

        self._init_ui()
        self.load_settings()

    def _init_ui(self) -> None:
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(18, 16, 18, 16)
        main_layout.setSpacing(14)

        # Scroll area for form
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setStyleSheet("QScrollArea { border: none; background: transparent; }")

        container = QWidget()
        container_layout = QVBoxLayout(container)
        container_layout.setContentsMargins(0, 0, 10, 0)
        container_layout.setSpacing(18)

        # --- Section 1: Audio & Microphone ---
        sec_audio = self._create_card("AUDIO INPUT & MICROPHONE")
        form_audio = QFormLayout()
        form_audio.setSpacing(10)
        form_audio.setLabelAlignment(Qt.AlignmentFlag.AlignRight)

        dev_row = QHBoxLayout()
        self.device_combo = QComboBox()
        self._populate_audio_devices()
        dev_row.addWidget(self.device_combo, stretch=1)

        self.refresh_dev_btn = QPushButton("REFRESH")
        self.refresh_dev_btn.setProperty("class", "btnSecondary")
        self.refresh_dev_btn.setIcon(get_icon("fa5s.sync-alt", color=TEXT_SECONDARY))
        self.refresh_dev_btn.clicked.connect(self._populate_audio_devices)
        dev_row.addWidget(self.refresh_dev_btn)
        form_audio.addRow(self._make_label("Input Device:"), dev_row)

        # Sample rate display
        self.sample_rate_lbl = QLabel("16,000 Hz (Fixed 16 kHz for Whisper & Silero VAD)")
        self.sample_rate_lbl.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px;")
        form_audio.addRow(self._make_label("Sample Rate:"), self.sample_rate_lbl)

        sec_audio.layout().addLayout(form_audio)
        container_layout.addWidget(sec_audio)

        # --- Section 2: Voice Activity Detection (Silero) ---
        sec_vad = self._create_card("VOICE ACTIVITY DETECTION (SILERO VAD)")
        form_vad = QFormLayout()
        form_vad.setSpacing(10)
        form_vad.setLabelAlignment(Qt.AlignmentFlag.AlignRight)

        # Real-time dB / Speech Probability Bar
        self.db_meter = QProgressBar()
        self.db_meter.setRange(0, 100)
        self.db_meter.setValue(0)
        self.db_meter.setTextVisible(True)
        self.db_meter.setFormat("INPUT LEVEL: %v%")
        self.db_meter.setStyleSheet(
            f"QProgressBar {{ background-color: {BG_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; "
            f"border-radius: 4px; height: 16px; text-align: center; font-size: 10px; font-weight: 700; color: #9CA3AF; }} "
            f"QProgressBar::chunk {{ background-color: #374151; border-radius: 3px; }}"
        )
        form_vad.addRow(self._make_label("Live Audio Level:"), self.db_meter)

        # VAD Slider
        slider_layout = QHBoxLayout()
        self.vad_slider = QSlider(Qt.Orientation.Horizontal)
        self.vad_slider.setRange(10, 90)
        self.vad_slider.setValue(50)
        self.vad_slider.valueChanged.connect(self._on_vad_slider_changed)
        slider_layout.addWidget(self.vad_slider)

        self.vad_val_lbl = QLabel("0.50")
        self.vad_val_lbl.setFixedWidth(40)
        self.vad_val_lbl.setStyleSheet(f"color: {ACCENT_PRIMARY}; font-weight: 700; font-size: 12px;")
        slider_layout.addWidget(self.vad_val_lbl)
        form_vad.addRow(self._make_label("Speech Threshold:"), slider_layout)

        # Silence Duration
        self.silence_spin = QSpinBox()
        self.silence_spin.setRange(400, 4000)
        self.silence_spin.setSingleStep(100)
        self.silence_spin.setSuffix(" ms")
        self.silence_spin.setValue(1200)
        form_vad.addRow(self._make_label("End-of-Thought Pause:"), self.silence_spin)

        # Pre-roll Buffer
        self.preroll_spin = QSpinBox()
        self.preroll_spin.setRange(100, 1500)
        self.preroll_spin.setSingleStep(50)
        self.preroll_spin.setSuffix(" ms")
        self.preroll_spin.setValue(450)
        form_vad.addRow(self._make_label("Pre-roll Buffer:"), self.preroll_spin)

        sec_vad.layout().addLayout(form_vad)
        container_layout.addWidget(sec_vad)

        # --- Section 3: Speech-to-Text (faster-whisper CUDA) ---
        sec_stt = self._create_card("SPEECH-TO-TEXT ENGINE (WHISPER)")
        form_stt = QFormLayout()
        form_stt.setSpacing(10)
        form_stt.setLabelAlignment(Qt.AlignmentFlag.AlignRight)

        self.stt_model_combo = QComboBox()
        self.stt_model_combo.addItems(["small", "large-v3-turbo", "base", "medium", "tiny"])
        form_stt.addRow(self._make_label("Whisper Model:"), self.stt_model_combo)

        self.lang_mode_combo = QComboBox()
        self.lang_mode_combo.addItem("English + Arabic (Bilingual Lock)", userData="en_ar_only")
        self.lang_mode_combo.addItem("English Only (Strict)", userData="en_only")
        form_stt.addRow(self._make_label("Language Filter:"), self.lang_mode_combo)

        self.compute_combo = QComboBox()
        self.compute_combo.addItems(["float16", "int8_float16", "float32"])
        form_stt.addRow(self._make_label("Compute Type:"), self.compute_combo)

        self.device_type_combo = QComboBox()
        self.device_type_combo.addItems(["cuda", "cpu"])
        form_stt.addRow(self._make_label("Acceleration Device:"), self.device_type_combo)

        sec_stt.layout().addLayout(form_stt)
        container_layout.addWidget(sec_stt)

        # --- Section 4: AI English Coach ---
        sec_coach = self._create_card("AI ENGLISH COACH & GRAMMAR ENGINE")
        form_coach = QFormLayout()
        form_coach.setSpacing(10)
        form_coach.setLabelAlignment(Qt.AlignmentFlag.AlignRight)

        self.coach_backend_combo = QComboBox()
        self.coach_backend_combo.addItems(["groq", "ollama"])
        form_coach.addRow(self._make_label("Coach Backend:"), self.coach_backend_combo)

        self.groq_model_edit = QLineEdit("qwen/qwen3.8-27b")
        form_coach.addRow(self._make_label("Groq Model:"), self.groq_model_edit)

        # Groq API Key Input with Toggle Eye
        key_layout = QHBoxLayout()
        self.api_key_edit = QLineEdit()
        self.api_key_edit.setEchoMode(QLineEdit.EchoMode.Password)
        key_layout.addWidget(self.api_key_edit)

        self.toggle_key_btn = QPushButton()
        self.toggle_key_btn.setIcon(get_icon("fa5s.eye", color=TEXT_SECONDARY))
        self.toggle_key_btn.setFixedSize(32, 28)
        self.toggle_key_btn.clicked.connect(self._toggle_api_key_visibility)
        key_layout.addWidget(self.toggle_key_btn)
        form_coach.addRow(self._make_label("Groq API Key:"), key_layout)

        self.min_words_spin = QSpinBox()
        self.min_words_spin.setRange(1, 10)
        self.min_words_spin.setValue(3)
        self.min_words_spin.setSuffix(" words")
        form_coach.addRow(self._make_label("Min English Words:"), self.min_words_spin)

        self.max_sentence_spin = QSpinBox()
        self.max_sentence_spin.setRange(8, 30)
        self.max_sentence_spin.setValue(18)
        self.max_sentence_spin.setSuffix(" words/clause")
        form_coach.addRow(self._make_label("Max Clause Words:"), self.max_sentence_spin)

        # Connection Test Row
        test_row = QHBoxLayout()
        self.test_conn_btn = QPushButton("TEST CONNECTION")
        self.test_conn_btn.setProperty("class", "btnSecondary")
        self.test_conn_btn.clicked.connect(self._start_connection_test)
        test_row.addWidget(self.test_conn_btn)
        self.test_conn_status = QLabel("")
        self.test_conn_status.setStyleSheet("font-size: 11px; font-weight: 700; font-family: monospace;")
        test_row.addWidget(self.test_conn_status)
        test_row.addStretch()
        form_coach.addRow(self._make_label("Connection Test:"), test_row)

        sec_coach.layout().addLayout(form_coach)
        container_layout.addWidget(sec_coach)

        # --- Section 5: Notifications & UI ---
        sec_ui = self._create_card("NOTIFICATIONS & HOTKEYS")
        form_ui = QFormLayout()
        form_ui.setSpacing(10)
        form_ui.setLabelAlignment(Qt.AlignmentFlag.AlignRight)

        self.toast_check = QCheckBox("Enable Windows Native Toast Notifications")
        self.toast_check.setChecked(True)
        form_ui.addRow(self._make_label("Toast Alerts:"), self.toast_check)

        self.cooldown_spin = QSpinBox()
        self.cooldown_spin.setRange(3, 120)
        self.cooldown_spin.setValue(15)
        self.cooldown_spin.setSuffix(" sec")
        form_ui.addRow(self._make_label("Toast Cooldown:"), self.cooldown_spin)

        self.hotkey_edit = QLineEdit("ctrl+alt+m")
        form_ui.addRow(self._make_label("Mute Hotkey:"), self.hotkey_edit)

        sec_ui.layout().addLayout(form_ui)
        container_layout.addWidget(sec_ui)

        scroll.setWidget(container)
        main_layout.addWidget(scroll, stretch=1)

        # --- Bottom Action Bar ---
        action_bar = QFrame()
        action_bar.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 8px;"
        )
        action_layout = QHBoxLayout(action_bar)
        action_layout.setContentsMargins(14, 10, 14, 10)
        action_layout.setSpacing(12)

        self.status_feedback = QLabel("")
        self.status_feedback.setStyleSheet(f"font-size: 11px; font-weight: 700; color: {STATUS_ACTIVE};")
        action_layout.addWidget(self.status_feedback)
        action_layout.addStretch()

        self.reset_btn = QPushButton("RELOAD DEFAULTS")
        self.reset_btn.setProperty("class", "btnSecondary")
        self.reset_btn.clicked.connect(self.load_settings)
        action_layout.addWidget(self.reset_btn)

        self.save_btn = QPushButton("SAVE & APPLY")
        self.save_btn.setProperty("class", "btnPrimary")
        self.save_btn.setIcon(get_icon("fa5s.save", color="#FFFFFF"))
        self.save_btn.clicked.connect(self.save_settings)
        action_layout.addWidget(self.save_btn)

        main_layout.addWidget(action_bar)

        # Wire live audio meter
        bridge.audio_level_updated.connect(self._on_audio_level_sample)

    def _create_card(self, title: str) -> QFrame:
        card = QFrame()
        card.setStyleSheet(
            f"background-color: {BG_SURFACE}; border: 1px solid {BORDER_SUBTLE}; border-radius: 10px; padding: 10px;"
        )
        layout = QVBoxLayout(card)
        layout.setContentsMargins(12, 10, 12, 10)
        layout.setSpacing(12)

        header = QLabel(title)
        header.setStyleSheet(
            f"color: {TEXT_PRIMARY}; font-size: 12px; font-weight: 700; letter-spacing: 0.5px; border-bottom: 1px solid {BORDER_SUBTLE}; padding-bottom: 6px;"
        )
        layout.addWidget(header)
        return card

    def _make_label(self, text: str) -> QLabel:
        lbl = QLabel(text)
        lbl.setStyleSheet(f"color: {TEXT_SECONDARY}; font-size: 11px; font-weight: 600;")
        return lbl

    def _populate_audio_devices(self) -> None:
        """Query sounddevice for all active input microphones."""
        self.device_combo.clear()
        self.device_combo.addItem("Default System Microphone", userData=None)
        try:
            import sounddevice as sd
            devices = sd.query_devices()
            for idx, dev in enumerate(devices):
                if dev.get("max_input_channels", 0) > 0:
                    name = dev.get("name", f"Device #{idx}")
                    self.device_combo.addItem(f"{name} (Index {idx})", userData=idx)
        except Exception:
            pass

    def _on_vad_slider_changed(self, val: int) -> None:
        self.vad_val_lbl.setText(f"{val / 100.0:.2f}")

    def _toggle_api_key_visibility(self) -> None:
        if self.api_key_edit.echoMode() == QLineEdit.EchoMode.Password:
            self.api_key_edit.setEchoMode(QLineEdit.EchoMode.Normal)
            self.toggle_key_btn.setIcon(get_icon("fa5s.eye-slash", color=ACCENT_PRIMARY))
        else:
            self.api_key_edit.setEchoMode(QLineEdit.EchoMode.Password)
            self.toggle_key_btn.setIcon(get_icon("fa5s.eye", color=TEXT_SECONDARY))

    def _on_audio_level_sample(self, rms: float, prob: float) -> None:
        """Update live dB meter with current speech probability / RMS activity."""
        val = min(100, max(0, int(prob * 100)))
        self.db_meter.setValue(val)
        thresh = self.vad_slider.value()
        if val >= thresh:
            self.db_meter.setStyleSheet(
                f"QProgressBar {{ background-color: {BG_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; "
                f"border-radius: 4px; height: 16px; text-align: center; font-size: 10px; font-weight: 700; color: #FFFFFF; }} "
                f"QProgressBar::chunk {{ background-color: {STATUS_ACTIVE}; border-radius: 3px; }}"
            )
        else:
            self.db_meter.setStyleSheet(
                f"QProgressBar {{ background-color: {BG_PRIMARY}; border: 1px solid {BORDER_SUBTLE}; "
                f"border-radius: 4px; height: 16px; text-align: center; font-size: 10px; font-weight: 700; color: #9CA3AF; }} "
                f"QProgressBar::chunk {{ background-color: #374151; border-radius: 3px; }}"
            )

    def _start_connection_test(self) -> None:
        backend = self.coach_backend_combo.currentText()
        model = self.groq_model_edit.text().strip()
        api_key = self.api_key_edit.text().strip()
        self.test_conn_btn.setEnabled(False)
        self.test_conn_status.setText("TESTING CONNECTION...")
        self.test_conn_status.setStyleSheet(f"color: {STATUS_PAUSED}; font-size: 11px; font-weight: 700; font-family: monospace;")
        self._test_worker = ConnectionTestWorker(backend, model, api_key, self)
        self._test_worker.finished_test.connect(self._on_connection_test_finished)
        self._test_worker.start()

    def _on_connection_test_finished(self, success: bool, err_msg: str, lat_ms: int) -> None:
        self.test_conn_btn.setEnabled(True)
        if success:
            self.test_conn_status.setText(f"CONNECTED ({lat_ms}ms)")
            self.test_conn_status.setStyleSheet(f"color: {STATUS_ACTIVE}; font-size: 11px; font-weight: 700; font-family: monospace;")
        else:
            self.test_conn_status.setText(f"FAILED ({err_msg})")
            self.test_conn_status.setStyleSheet(f"color: {STATUS_ERROR}; font-size: 11px; font-weight: 700; font-family: monospace;")

    def load_settings(self) -> None:
        """Load values from config.yaml and .env."""
        if self.config_path.exists():
            try:
                with open(self.config_path, "r", encoding="utf-8") as f:
                    cfg = yaml.safe_load(f) or {}

                # Audio & VAD
                audio = cfg.get("audio", {})
                thresh = audio.get("vad_threshold", 0.5)
                self.vad_slider.setValue(int(thresh * 100))
                self.silence_spin.setValue(int(audio.get("silence_duration_ms", 1200)))
                self.preroll_spin.setValue(int(audio.get("pre_roll_ms", 450)))

                # STT
                stt = cfg.get("stt", {})
                model = stt.get("model_size", "small")
                idx = self.stt_model_combo.findText(model)
                if idx >= 0:
                    self.stt_model_combo.setCurrentIndex(idx)

                lang_mode = stt.get("language_mode", "en_ar_only")
                for i in range(self.lang_mode_combo.count()):
                    if self.lang_mode_combo.itemData(i) == lang_mode:
                        self.lang_mode_combo.setCurrentIndex(i)
                        break

                compute = stt.get("compute_type", "float16")
                idx_c = self.compute_combo.findText(compute)
                if idx_c >= 0:
                    self.compute_combo.setCurrentIndex(idx_c)

                dev = stt.get("device", "cuda")
                idx_d = self.device_type_combo.findText(dev)
                if idx_d >= 0:
                    self.device_type_combo.setCurrentIndex(idx_d)

                # Coach
                coach = cfg.get("coach", {})
                backend = coach.get("backend", "groq")
                idx_b = self.coach_backend_combo.findText(backend)
                if idx_b >= 0:
                    self.coach_backend_combo.setCurrentIndex(idx_b)

                self.groq_model_edit.setText(coach.get("groq_model", "qwen/qwen3.8-27b"))
                self.min_words_spin.setValue(int(coach.get("min_english_words", 3)))
                self.max_sentence_spin.setValue(int(coach.get("max_sentence_words", 18)))
                self.cooldown_spin.setValue(int(coach.get("notification_cooldown_sec", 15)))

                # UI
                ui = cfg.get("ui", {})
                self.toast_check.setChecked(bool(ui.get("enable_toasts", True)))
                self.hotkey_edit.setText(ui.get("toggle_hotkey", "ctrl+alt+m"))

            except Exception:
                pass

        # Load API key from env or .env
        groq_key = os.environ.get("GROQ_API_KEY", "")
        if not groq_key and self.env_path.exists():
            for line in self.env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("GROQ_API_KEY="):
                    groq_key = line.split("=", 1)[1].strip().strip('"').strip("'")
                    break
        self.api_key_edit.setText(groq_key)
        self.status_feedback.setText("CONFIGURATION LOADED")

    def save_settings(self) -> None:
        """Write current settings to config.yaml and .env."""
        selected_lang_mode = self.lang_mode_combo.currentData() or "en_ar_only"
        cfg: Dict[str, Any] = {
            "audio": {
                "sample_rate": 16000,
                "chunk_ms": 30,
                "vad_threshold": self.vad_slider.value() / 100.0,
                "silence_duration_ms": self.silence_spin.value(),
                "soft_cut_sec": 7.0,
                "pre_roll_ms": self.preroll_spin.value(),
                "max_segment_sec": 10,
            },
            "stt": {
                "model_size": self.stt_model_combo.currentText(),
                "device": self.device_type_combo.currentText(),
                "compute_type": self.compute_combo.currentText(),
                "language_mode": selected_lang_mode,
                "beam_size": 1,
                "temperature": 0.0,
                "repetition_penalty": 1.15,
                "no_repeat_ngram_size": 3,
                "initial_prompt": (
                    "Clear conversation in English and Egyptian Arabic."
                ),
            },
            "coach": {
                "backend": self.coach_backend_combo.currentText(),
                "ollama_model": "llama3.2:3b",
                "groq_model": self.groq_model_edit.text().strip(),
                "min_english_words": self.min_words_spin.value(),
                "max_sentence_words": self.max_sentence_spin.value(),
                "notification_cooldown_sec": self.cooldown_spin.value(),
            },
            "ui": {
                "toggle_hotkey": self.hotkey_edit.text().strip(),
                "enable_toasts": self.toast_check.isChecked(),
                "newest_first": True,
            },
        }

        try:
            with open(self.config_path, "w", encoding="utf-8") as f:
                yaml.safe_dump(cfg, f, default_flow_style=False, sort_keys=False)

            # Update .env if key changed
            new_key = self.api_key_edit.text().strip()
            if new_key:
                os.environ["GROQ_API_KEY"] = new_key
                env_lines = []
                if self.env_path.exists():
                    env_lines = [
                        line for line in self.env_path.read_text(encoding="utf-8").splitlines()
                        if not line.startswith("GROQ_API_KEY=")
                    ]
                env_lines.append(f"GROQ_API_KEY={new_key}")
                self.env_path.write_text("\n".join(env_lines) + "\n", encoding="utf-8")

            self.status_feedback.setText("CONFIGURATION SAVED SUCCESSFULLY")

            # Emit hot-reload requests to active workers
            new_model = self.stt_model_combo.currentText()
            thresh = self.vad_slider.value() / 100.0
            silence_ms = self.silence_spin.value()
            bridge.model_reload_requested.emit(new_model)
            bridge.vad_update_requested.emit(thresh, silence_ms)
        except Exception as e:
            self.status_feedback.setText(f"ERROR SAVING SETTINGS: {e}")
