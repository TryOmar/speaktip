# SpeakTip Web (Real-Time English Speech Coach)

A modern, full-stack web companion to SpeakTip Desktop built with **Next.js 16**, **React 19**, **Tailwind CSS**, and **Drizzle ORM**.

Instead of heavy local Whisper models and Python audio drivers, SpeakTip Web uses the **in-browser Web Speech API** (`webkitSpeechRecognition`) in **Microsoft Edge** and **Google Chrome** for zero-latency speech-to-text with zero CPU/VRAM overhead.

---

## 🚀 Key Features

* **High-Fidelity Voice Recording & Review**: Continuously records your spoken audio (Opus/WebM) with zero latency alongside STT, so you can review your voice, pronunciation, pacing, and intonation while reviewing coaching feedback.
* **Per-Sentence Audio Playback**: Each spoken utterance card includes a synced `Play My Voice` button to hear your exact voice saying that sentence.
* **Interactive Audio Review Player**: Features scrub timeline, playback speed controls (`0.75x`, `1x`, `1.25x`, `1.5x`), and an audio download option.
* **Practice Script Teleprompter**: Paste any text, presentation script, or speech with real-time word counting and estimated reading duration so you can read along while your voice is recorded and coached.
* **Browser Native STT**: Continuous, streaming speech-to-text using Chrome & Edge's built-in Web Speech API with real-time word-by-word interim preview.
* **Hybrid AI Coaching Engine**:
  * **Groq Cloud API** (Default): Ultra-low latency (~200ms) with `llama-3.3-70b-versatile` or `qwen/qwen3.8-27b`.
  * **Local Ollama** (Offline): Full privacy using `http://localhost:11434` (`llama3.2`).
* **Intelligent Clause Segmentation & False-Positive Filter**: Ports the Python `split_into_atomic_sentences` chunker and punctuation-diff guard to ensure you are only coached on meaningful spoken English mistakes.
* **Daily Learning Journal**: Search, bookmark (star), filter by error category, review past recorded voice segments, and export daily learning logs to Markdown (`.md`).
* **Fluency Analytics**: Track fluency accuracy rates, error distribution (Grammar, Verb Tense, Prepositions, Word Choice, Phrasing), and latency.
* **Local-First SQLite Database**: All transcripts, audio metadata, and corrections are saved to `data/voice_coach.db` with WAL mode enabled.
* **Audio Synthesizer Cues**: Real-time microphone audio visualizer and soft pleasant audio chimes on correction via Web Audio API.

---

## 🏃 Quick Start (Local Run)

### 1. Launch the App
You can simply double-click `run.bat` in this folder, or run:
```bash
npm run dev
```

### 2. Open in Chrome or Microsoft Edge
Navigate to:
```text
http://localhost:3000
```
> **Note:** Microphone speech recognition is natively supported in **Microsoft Edge** and **Google Chrome**.

---

## ⚙️ Configuration & Environment

Your `.env.local` is already configured with your Groq API key:
```env
GROQ_API_KEY=gsk_...
OLLAMA_BASE_URL=http://localhost:11434
ACTIVE_BACKEND=groq
DATABASE_URL=file:./data/voice_coach.db
```

You can also change your backend, API key, model, or accent anytime from the **Settings** tab in the web interface.

---

## 🌐 Future Cloud & Multi-User SaaS Migration Path

When you are ready to allow external users to create accounts and log in:

1. **Switch Database to PostgreSQL**:
   In `src/db/schema.ts`, swap `sqliteTable` to `pgTable` (from `drizzle-orm/pg-core`). Connect to Supabase or Neon Serverless Postgres via `DATABASE_URL`.
2. **Add Authentication**:
   Install Clerk or Supabase Auth:
   ```bash
   npm install @clerk/nextjs
   ```
   Replace the default `'local_user'` with `auth.userId`.
3. **Deploy to Vercel**:
   Push to GitHub and connect to [Vercel](https://vercel.com) with 1 click. Vercel provides automatic HTTPS (which is required by browsers for microphone permissions in production).
