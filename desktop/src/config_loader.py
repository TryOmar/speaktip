"""
Configuration Loader
====================
Loads config.yaml with Pydantic-validated typed access and .env overrides.
Phase 3 Ultra-Low-Latency STT & Pinpoint Coaching configuration.
Strictly zero emojis.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

import yaml
from dotenv import load_dotenv
from pydantic import BaseModel


# ---------------------------------------------------------------------------
# Nested config models
# ---------------------------------------------------------------------------

class AudioConfig(BaseModel):
    sample_rate: int = 16000
    chunk_ms: int = 30
    vad_threshold: float = 0.5
    silence_duration_ms: int = 550
    soft_cut_sec: float = 7.0
    pre_roll_ms: int = 400
    max_segment_sec: int = 10
    enable_speaker_loopback: bool = False
    enable_aec: bool = False
    aec_engine: str = "webrtc_aec3"
    aec_aggressiveness: str = "moderate"
    double_talk_sensitivity: float = 0.50
    nlp_aggressiveness: str = "moderate"
    coaching_mode: str = "coach_you_only"
    mic_device_index: Optional[int] = None
    loopback_device_index: Optional[int] = None


class STTConfig(BaseModel):
    model_size: str = "small"
    device: str = "cuda"
    compute_type: str = "float16"
    language_mode: str = "en_ar_only"
    beam_size: int = 1
    temperature: float = 0.0
    repetition_penalty: float = 1.15
    no_repeat_ngram_size: int = 3
    initial_prompt: str = (
        "Clear conversation in English and Egyptian Arabic."
    )


class CoachConfig(BaseModel):
    backend: str = "groq"
    ollama_model: str = "llama3.2:3b"
    groq_model: str = "qwen/qwen3.8-27b"
    min_english_words: int = 3
    max_sentence_words: int = 18
    notification_cooldown_sec: int = 15
    coaching_mode: str = "coach_you_only"


class UIConfig(BaseModel):
    toggle_hotkey: str = "ctrl+alt+m"
    hud_hotkey: str = "alt+h"
    theme_mode: str = "dark"
    enable_toasts: bool = True
    newest_first: bool = True


class AppConfig(BaseModel):
    audio: AudioConfig = AudioConfig()
    stt: STTConfig = STTConfig()
    coach: CoachConfig = CoachConfig()
    ui: UIConfig = UIConfig()
    groq_api_key: Optional[str] = None


# ---------------------------------------------------------------------------
# Loader
# ---------------------------------------------------------------------------

_PROJECT_ROOT = Path(__file__).resolve().parent.parent


def load_config(config_path: Path | str | None = None) -> AppConfig:
    """Load configuration from YAML + .env files.

    Priority: .env overrides > config.yaml > defaults.
    """
    # Load .env if present
    env_path = _PROJECT_ROOT / ".env"
    if env_path.exists():
        load_dotenv(env_path)

    # Load YAML
    if config_path is None:
        config_path = _PROJECT_ROOT / "config.yaml"
    config_path = Path(config_path)

    data: dict = {}
    if config_path.exists():
        with open(config_path, "r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh) or {}

    cfg = AppConfig(**data)

    # .env override for Groq key
    groq_key = os.getenv("GROQ_API_KEY")
    if groq_key:
        cfg.groq_api_key = groq_key

    return cfg
