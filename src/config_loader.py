"""
Configuration Loader
====================
Loads config.yaml with Pydantic-validated typed access and .env overrides.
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
    silence_duration_ms: int = 1200
    pre_roll_ms: int = 450
    max_segment_sec: int = 30


class STTConfig(BaseModel):
    model_size: str = "small"
    device: str = "cuda"
    compute_type: str = "float16"
    initial_prompt: str = (
        "Transcription of an informal bilingual conversation switching "
        "between Egyptian/Spoken Arabic and English technical terms."
    )


class CoachConfig(BaseModel):
    backend: str = "groq"
    ollama_model: str = "llama3.2:3b"
    groq_model: str = "llama-3.3-70b-versatile"
    min_english_words: int = 3
    notification_cooldown_sec: int = 15


class UIConfig(BaseModel):
    toggle_hotkey: str = "ctrl+alt+m"
    enable_toasts: bool = True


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
