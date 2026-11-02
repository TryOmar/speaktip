# 🎙️ 24/7 AI Voice Transcriber & Real-Time English Coach

A high-performance, background service for Windows that listens to your microphone 24/7, transcribes mixed Arabic/English speech in real-time on your **NVIDIA GeForce RTX 5060 (CUDA)**, analyzes your English grammar and phrasing paragraph-by-paragraph, and pops up native Windows toast notifications with corrections and native upgrades.

---

## ⚡ Features

- **24/7 Zero-Overhead Listening**: Uses **Silero VAD** (< 1% CPU) to discard room noise and fan hum, engaging GPU inference only when you speak.
- **Pre-Roll Audio Ring Buffer**: Maintains a 450 ms buffer so the opening syllables of words are never clipped.
- **RTX 5060 GPU Accelerated STT**: Runs `faster-whisper` (`small` or `large-v3-turbo`) with CTranslate2 float16 CUDA acceleration (< 250 ms latency).
- **Arabic + English Code-Switching**: Seamlessly transcribes Egyptian/Spoken Arabic mixed with English technical terms without phonetic corruption.
- **Intelligent Gatekeeper**: Automatically skips pure Arabic sentences so your English coach only evaluates utterances with $\ge 3$ English words.
- **Dual-Backend English Coach**:
  - **Groq Free Cloud API** (`llama-3.3-70b-versatile` at ~300 tokens/sec, 0 VRAM usage).
  - **Local Ollama** (`llama3.2:3b` running completely offline on your RTX 5060).
  - Automatic fallback between backends if one is offline.
- **Native Windows Toast Notifications**: Clean popups with:
  - ✅ **Say**: *"I agree with your opinion on this."*
  - ❌ **Instead of**: *"I am agree with your opinion about this."*
  - 💬 **Native Upgrade & Reason**: *"I'm on board with this." (Say 'I agree' instead of 'I am agree')*
- **Daily Markdown Learning Journal**: Automatically generates `logs/english_learning_log_YYYY-MM-DD.md` containing full chronological transcripts and a review table of recurring mistakes.
- **System Tray & Global Hotkey**:
  - Press `Ctrl + Alt + M` anytime to mute/unmute.
  - Green circle icon in system tray = Active / Listening.
  - Orange circle icon = Paused / Muted.

---

## 🚀 How to Run

### Option 1: Console Mode (Recommended for first run & debugging)
Double-click:
```bat
run_coach.bat
```
or run in PowerShell:
```powershell
cd "C:\Users\EVO TECH\.gemini\antigravity\scratch\voice-coach"
.\.venv\Scripts\python.exe main.py
```

### Option 2: Silent Background Mode (24/7 Production)
Double-click:
```text
run_background.vbs
```
This launches the app with **no console window**, living strictly in your Windows System Tray (bottom right near your clock).

---

## ⚙️ Configuration (`config.yaml`)

```yaml
audio:
  sample_rate: 16000
  chunk_ms: 30
  vad_threshold: 0.5
  silence_duration_ms: 1200
  pre_roll_ms: 450
  max_segment_sec: 30

stt:
  model_size: "small"            # Options: "base", "small", "large-v3-turbo"
  device: "cuda"
  compute_type: "float16"
  initial_prompt: >-
    Transcription of an informal bilingual conversation switching
    between Egyptian/Spoken Arabic and English technical terms.

coach:
  backend: "groq"                # Options: "groq", "ollama"
  ollama_model: "llama3.2:3b"
  groq_model: "llama-3.3-70b-versatile"
  min_english_words: 3
  notification_cooldown_sec: 15

ui:
  toggle_hotkey: "ctrl+alt+m"
  enable_toasts: true
```

---

## 🔑 Setting Up Free Cloud LLM (Groq)

1. Get a 100% free API key from [Groq Console](https://console.groq.com/keys).
2. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
3. Put your key inside `.env`:
   ```env
   GROQ_API_KEY=gsk_your_actual_key_here
   ```

If no key is provided, the coach can automatically connect to a local **Ollama** instance (`ollama run llama3.2:3b`).

---

## 🧪 Running Automated Tests

To run the complete 45-test suite:
```powershell
$env:PYTHONIOENCODING="utf-8"
.\.venv\Scripts\python.exe -m pytest tests -v
```
