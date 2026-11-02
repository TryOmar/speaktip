"""
Settings View — Hardware & AI Pipeline Configuration
=====================================================
Live configuration interface for Audio devices, Silero VAD,
faster-whisper STT, Groq/Ollama Coach, and system notifications.
Clean 2-column layout wrapped in a smooth vertical scroll area.
Strictly zero emojis.
"""

from __future__ import annotations

import os
from pathlib import Path
import time
from typing import Any, Dict

from PySide6.QtCore import Qt, QThread, Signal
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDoubleSpinBox,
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
    STATUS_ACTIVE,
    STATUS_ERROR,
    STATUS_PAUSED,
    TEXT_MUTED,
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
        self.setObjectName("SettingsView")

        base_dir = Path(__file__).resolve().parent.parent.parent.parent
        self.config_path = Path(config_path) if config_path else base_dir / "config.yaml"
        self.env_path = Path(env_path) if env_path else base_dir / ".env"

        self._init_ui()
        self.load_settings()

    def _init_ui(self) -> None:
        main_layout = QVBoxLayout(self)
        main_layout.setContentsMargins(28, 20, 28, 20)
        main_layout.setSpacing(14)

        # ── Scroll Area for Settings Form ──
        self.scroll_area = QScrollArea(self)
        self.scroll_area.setWidgetResizable(True)
        self.scroll_area.setFrameShape(QFrame.Shape.NoFrame)
        self.scroll_area.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.scroll_area.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)

        container = QWidget()
        container.setObjectName("ScrollViewport")
        container_layout = QVBoxLayout(container)
        container_layout.setContentsMargins(0, 0, 8, 0)
        container_layout.setSpacing(16)

        # ── Section 1: Audio & Microphone ──
        sec_audio, l_audio = self._create_card("AUDIO INPUT & MICROPHONE")

        dev_widget = QWidget()
        dev_row = QHBoxLayout(dev_widget)
        dev_row.setContentsMargins(0, 0, 0, 0)
        dev_row.setSpacing(6)
        self.device_combo = QComboBox()
        self.device_combo.setFixedHeight(34)
        self._populate_audio_devices()
        dev_row.addWidget(self.device_combo, stretch=1)

        self.refresh_dev_btn = QPushButton("REFRESH")
        self.refresh_dev_btn.setObjectName("SecondaryButton")
        self.refresh_dev_btn.setFixedHeight(34)
        self.refresh_dev_btn.clicked.connect(self._populate_audio_devices)
        dev_row.addWidget(self.refresh_dev_btn)
        dev_widget.setFixedWidth(280)
        l_audio.addWidget(self._create_setting_row("Input Device", "Select your physical recording microphone", dev_widget))

        self.sample_rate_lbl = QLabel("16,000 Hz (Fixed 16 kHz)")
        self.sample_rate_lbl.setObjectName("SecondaryText")
        self.sample_rate_lbl.setFixedWidth(280)
        l_audio.addWidget(self._create_setting_row("Sample Rate", "Whisper and Silero VAD standard acoustic rate", self.sample_rate_lbl))

        self.db_meter = QProgressBar()
        self.db_meter.setRange(0, 100)
        self.db_meter.setValue(0)
        self.db_meter.setTextVisible(True)
        self.db_meter.setFormat("LEVEL: %v%")
        self.db_meter.setFixedHeight(24)
        self.db_meter.setFixedWidth(280)
        l_audio.addWidget(self._create_setting_row("Live Audio Level", "Real-time acoustic microphone input confidence", self.db_meter))

        container_layout.addWidget(sec_audio)

        # ── Section 2: Voice Activity Detection (Silero VAD) ──
        sec_vad, l_vad = self._create_card("VOICE ACTIVITY DETECTION (SILERO VAD)")

        slider_widget = QWidget()
        slider_layout = QHBoxLayout(slider_widget)
        slider_layout.setContentsMargins(0, 0, 0, 0)
        slider_layout.setSpacing(8)
        self.vad_slider = QSlider(Qt.Orientation.Horizontal)
        self.vad_slider.setRange(10, 90)
        self.vad_slider.setValue(50)
        self.vad_slider.valueChanged.connect(self._on_vad_slider_changed)
        slider_layout.addWidget(self.vad_slider)
        self.vad_val_lbl = QLabel("0.50")
        self.vad_val_lbl.setObjectName("MutedText")
        self.vad_val_lbl.setFixedWidth(36)
        slider_layout.addWidget(self.vad_val_lbl)
        slider_widget.setFixedWidth(280)
        l_vad.addWidget(self._create_setting_row("Speech Threshold", "Neural speech confidence cutoff (0.10 to 0.90)", slider_widget))

        self.silence_spin = QSpinBox()
        self.silence_spin.setRange(300, 3000)
        self.silence_spin.setSingleStep(50)
        self.silence_spin.setSuffix(" ms")
        self.silence_spin.setValue(550)
        self.silence_spin.setFixedHeight(34)
        self.silence_spin.setFixedWidth(280)
        l_vad.addWidget(self._create_setting_row("End-of-Thought Pause", "Silence duration before triggering inference", self.silence_spin))

        self.preroll_spin = QSpinBox()
        self.preroll_spin.setRange(100, 1500)
        self.preroll_spin.setSingleStep(50)
        self.preroll_spin.setSuffix(" ms")
        self.preroll_spin.setValue(400)
        self.preroll_spin.setFixedHeight(34)
        self.preroll_spin.setFixedWidth(280)
        l_vad.addWidget(self._create_setting_row("Pre-roll Buffer", "Audio retained prior to voice start to prevent word clipping", self.preroll_spin))

        container_layout.addWidget(sec_vad)

        # ── Section 3: Speech-to-Text (faster-whisper CUDA) ──
        sec_stt, l_stt = self._create_card("SPEECH-TO-TEXT ENGINE (WHISPER GPU)")

        self.stt_model_combo = QComboBox()
        self.stt_model_combo.addItems(["small", "large-v3-turbo", "base", "medium", "tiny"])
        self.stt_model_combo.setFixedHeight(34)
        self.stt_model_combo.setFixedWidth(280)
        l_stt.addWidget(self._create_setting_row("Whisper Model", "Inference model size ('small' recommended for balance)", self.stt_model_combo))

        self.lang_mode_combo = QComboBox()
        self.lang_mode_combo.addItem("English + Arabic (Bilingual Lock)", userData="en_ar_only")
        self.lang_mode_combo.addItem("English Only (Strict)", userData="en_only")
        self.lang_mode_combo.setFixedHeight(34)
        self.lang_mode_combo.setFixedWidth(280)
        l_stt.addWidget(self._create_setting_row("Language Filter", "Prevent accidental foreign language hallucination", self.lang_mode_combo))

        self.compute_combo = QComboBox()
        self.compute_combo.addItems(["float16", "int8_float16", "float32"])
        self.compute_combo.setFixedHeight(34)
        self.compute_combo.setFixedWidth(280)
        l_stt.addWidget(self._create_setting_row("Compute Type", "Precision mode on your NVIDIA GeForce GPU", self.compute_combo))

        self.device_type_combo = QComboBox()
        self.device_type_combo.addItems(["cuda", "cpu"])
        self.device_type_combo.setFixedHeight(34)
        self.device_type_combo.setFixedWidth(280)
        l_stt.addWidget(self._create_setting_row("Acceleration Device", "Primary execution hardware", self.device_type_combo))

        container_layout.addWidget(sec_stt)

        # ── Section 4: AI English Coach ──
        sec_coach, l_coach = self._create_card("AI ENGLISH COACH & GRAMMAR ENGINE")

        self.coach_backend_combo = QComboBox()
        self.coach_backend_combo.addItems(["groq", "ollama"])
        self.coach_backend_combo.setFixedHeight(34)
        self.coach_backend_combo.setFixedWidth(280)
        l_coach.addWidget(self._create_setting_row("Coach Backend", "Select cloud Groq API or local Ollama LLM", self.coach_backend_combo))

        self.groq_model_edit = QLineEdit("qwen/qwen3.8-27b")
        self.groq_model_edit.setObjectName("SearchInput")
        self.groq_model_edit.setFixedHeight(34)
        self.groq_model_edit.setFixedWidth(280)
        l_coach.addWidget(self._create_setting_row("Groq Model", "Target language model identifier on Groq", self.groq_model_edit))

        # Groq API Key
        key_widget = QWidget()
        key_layout = QHBoxLayout(key_widget)
        key_layout.setContentsMargins(0, 0, 0, 0)
        key_layout.setSpacing(6)
        self.api_key_edit = QLineEdit()
        self.api_key_edit.setObjectName("SearchInput")
        self.api_key_edit.setEchoMode(QLineEdit.EchoMode.Password)
        self.api_key_edit.setFixedHeight(34)
        key_layout.addWidget(self.api_key_edit)
        self.toggle_key_btn = QPushButton()
        self.toggle_key_btn.setObjectName("SecondaryButton")
        self.toggle_key_btn.setIcon(get_icon("fa5s.eye", TEXT_SECONDARY))
        self.toggle_key_btn.setFixedSize(36, 34)
        self.toggle_key_btn.clicked.connect(self._toggle_api_key_visibility)
        key_layout.addWidget(self.toggle_key_btn)
        key_widget.setFixedWidth(280)
        l_coach.addWidget(self._create_setting_row("Groq API Key", "API key stored securely in local .env", key_widget))

        # Connection Test Row
        test_widget = QWidget()
        test_layout = QHBoxLayout(test_widget)
        test_layout.setContentsMargins(0, 0, 0, 0)
        test_layout.setSpacing(10)
        self.test_conn_btn = QPushButton("TEST CONNECTION")
        self.test_conn_btn.setObjectName("SecondaryButton")
        self.test_conn_btn.setFixedHeight(34)
        self.test_conn_btn.clicked.connect(self._start_connection_test)
        test_layout.addWidget(self.test_conn_btn)
        self.test_conn_status = QLabel("READY")
        self.test_conn_status.setObjectName("MutedText")
        test_layout.addWidget(self.test_conn_status)
        test_widget.setFixedWidth(280)
        l_coach.addWidget(self._create_setting_row("API Connectivity", "Validate LLM provider responsiveness and credentials", test_widget))

        self.min_words_spin = QSpinBox()
        self.min_words_spin.setRange(1, 10)
        self.min_words_spin.setValue(3)
        self.min_words_spin.setSuffix(" words")
        self.min_words_spin.setFixedHeight(34)
        self.min_words_spin.setFixedWidth(280)
        l_coach.addWidget(self._create_setting_row("Min English Words", "Minimum clause length evaluated for grammar", self.min_words_spin))

        self.max_sentence_spin = QSpinBox()
        self.max_sentence_spin.setRange(5, 50)
        self.max_sentence_spin.setValue(18)
        self.max_sentence_spin.setSuffix(" words")
        self.max_sentence_spin.setFixedHeight(34)
        self.max_sentence_spin.setFixedWidth(280)
        l_coach.addWidget(self._create_setting_row("Max Sentence Length", "Long speech segments are split before coach evaluation", self.max_sentence_spin))

        self.cooldown_spin = QSpinBox()
        self.cooldown_spin.setRange(3, 120)
        self.cooldown_spin.setValue(15)
        self.cooldown_spin.setSuffix(" sec")
        self.cooldown_spin.setFixedHeight(34)
        self.cooldown_spin.setFixedWidth(280)
        l_coach.addWidget(self._create_setting_row("Notification Cooldown", "Minimum spacing between desktop toast alerts", self.cooldown_spin))

        container_layout.addWidget(sec_coach)

        # ── Section 5: UI & Shortcuts ──
        sec_ui, l_ui = self._create_card("DESKTOP INTERFACE & HOTKEYS")

        self.toast_check = QCheckBox("Enable Windows Desktop Toast Notifications")
        self.toast_check.setChecked(True)
        self.toast_check.setFixedHeight(34)
        self.toast_check.setFixedWidth(280)
        l_ui.addWidget(self._create_setting_row("Pop-up Alerts", "Show native Windows tips on detected errors", self.toast_check))

        self.hotkey_edit = QLineEdit("ctrl+alt+m")
        self.hotkey_edit.setObjectName("SearchInput")
        self.hotkey_edit.setFixedHeight(34)
        self.hotkey_edit.setFixedWidth(280)
        l_ui.addWidget(self._create_setting_row("Global Mute Hotkey", "Key combination to pause / resume microphone", self.hotkey_edit))

        container_layout.addWidget(sec_ui)

        self.scroll_area.setWidget(container)
        main_layout.addWidget(self.scroll_area, stretch=1)

        # ── Fixed Bottom Action Bar ──
        action_bar = QFrame()
        action_bar.setObjectName("TimelineRowCard")
        action_bar.setFixedHeight(54)
        action_layout = QHBoxLayout(action_bar)
        action_layout.setContentsMargins(18, 8, 18, 8)
        action_layout.setSpacing(14)

        self.status_feedback = QLabel("")
        self.status_feedback.setObjectName("SecondaryText")
        action_layout.addWidget(self.status_feedback)
        action_layout.addStretch()

        self.reset_btn = QPushButton("RELOAD DEFAULTS")
        self.reset_btn.setObjectName("SecondaryButton")
        self.reset_btn.setFixedHeight(36)
        self.reset_btn.clicked.connect(self.load_settings)
        action_layout.addWidget(self.reset_btn)

        self.save_btn = QPushButton("SAVE & APPLY")
        self.save_btn.setObjectName("PrimaryButton")
        self.save_btn.setFixedHeight(36)
        self.save_btn.setIcon(get_icon("fa5s.save", "#FFFFFF"))
        self.save_btn.clicked.connect(self.save_settings)
        action_layout.addWidget(self.save_btn)

        main_layout.addWidget(action_bar)

        bridge.audio_level_updated.connect(self._on_audio_level_sample)

    def _create_card(self, title: str) -> tuple[QFrame, QVBoxLayout]:
        card = QFrame()
        card.setObjectName("TimelineRowCard")
        layout = QVBoxLayout(card)
        layout.setContentsMargins(18, 14, 18, 14)
        layout.setSpacing(10)

        header = QLabel(title)
        header.setObjectName("SectionHeader")
        layout.addWidget(header)
        return card, layout

    def _create_setting_row(self, title: str, desc: str, control: QWidget) -> QWidget:
        row = QWidget()
        h_layout = QHBoxLayout(row)
        h_layout.setContentsMargins(0, 4, 0, 4)
        h_layout.setSpacing(16)

        v_text = QVBoxLayout()
        v_text.setContentsMargins(0, 0, 0, 0)
        v_text.setSpacing(2)

        lbl_t = QLabel(title)
        lbl_t.setStyleSheet("font-size: 13px; font-weight: 700;")
        v_text.addWidget(lbl_t)

        lbl_d = QLabel(desc)
        lbl_d.setObjectName("SecondaryText")
        lbl_d.setStyleSheet("font-size: 11px;")
        lbl_d.setWordWrap(True)
        v_text.addWidget(lbl_d)

        h_layout.addLayout(v_text, stretch=1)
        h_layout.addWidget(control)
        return row

    def _populate_audio_devices(self) -> None:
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
            self.toggle_key_btn.setIcon(get_icon("fa5s.eye-slash", TEXT_SECONDARY))
        else:
            self.api_key_edit.setEchoMode(QLineEdit.EchoMode.Password)
            self.toggle_key_btn.setIcon(get_icon("fa5s.eye", TEXT_SECONDARY))

    def _on_audio_level_sample(self, rms: float, vad_prob: float) -> None:
        pct = min(100, int(vad_prob * 100))
        self.db_meter.setValue(pct)

    def _start_connection_test(self) -> None:
        backend = self.coach_backend_combo.currentText()
        model = self.groq_model_edit.text().strip()
        api_key = self.api_key_edit.text().strip()
        self.test_conn_btn.setEnabled(False)
        self.test_conn_status.setText("TESTING...")
        self._test_worker = ConnectionTestWorker(backend, model, api_key, self)
        self._test_worker.finished_test.connect(self._on_connection_test_finished)
        self._test_worker.start()

    def _on_connection_test_finished(self, success: bool, err_msg: str, lat_ms: int) -> None:
        self.test_conn_btn.setEnabled(True)
        if success:
            self.test_conn_status.setText(f"CONNECTED ({lat_ms}ms)")
        else:
            self.test_conn_status.setText(f"FAILED ({err_msg})")

    def load_settings(self) -> None:
        """Load values from config.yaml and .env."""
        if self.config_path.exists():
            try:
                with open(self.config_path, "r", encoding="utf-8") as f:
                    cfg = yaml.safe_load(f) or {}

                audio = cfg.get("audio", {})
                thresh = audio.get("vad_threshold", 0.5)
                self.vad_slider.setValue(int(thresh * 100))
                self.silence_spin.setValue(int(audio.get("silence_duration_ms", 550)))
                self.preroll_spin.setValue(int(audio.get("pre_roll_ms", 400)))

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

                coach = cfg.get("coach", {})
                backend = coach.get("backend", "groq")
                idx_b = self.coach_backend_combo.findText(backend)
                if idx_b >= 0:
                    self.coach_backend_combo.setCurrentIndex(idx_b)

                self.groq_model_edit.setText(coach.get("groq_model", "qwen/qwen3.8-27b"))
                self.min_words_spin.setValue(int(coach.get("min_english_words", 3)))
                self.max_sentence_spin.setValue(int(coach.get("max_sentence_words", 18)))
                self.cooldown_spin.setValue(int(coach.get("notification_cooldown_sec", 15)))

                ui = cfg.get("ui", {})
                self.toast_check.setChecked(bool(ui.get("enable_toasts", True)))
                self.hotkey_edit.setText(ui.get("toggle_hotkey", "ctrl+alt+m"))

            except Exception:
                pass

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

            new_model = self.stt_model_combo.currentText()
            thresh = self.vad_slider.value() / 100.0
            silence_ms = self.silence_spin.value()
            bridge.model_reload_requested.emit(new_model)
            bridge.vad_update_requested.emit(thresh, silence_ms)
        except Exception as e:
            self.status_feedback.setText(f"ERROR SAVING SETTINGS: {e}")
