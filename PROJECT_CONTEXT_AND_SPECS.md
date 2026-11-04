# Project Dossier & System Specification: Voice Coach Web

> **Purpose of this Document:**  
> This file contains a complete, exhaustive analysis of the **Voice Coach Web** application, its code architecture, database schemas, audio processing pipelines, AI inference mechanisms, current runtime state, and the developer's exact hardware and software specifications. It is designed to be fed into any external AI (e.g., Claude 3.7 Sonnet, GPT-4o/o1/o3-mini, DeepSeek-R1, Gemini 2.0 Pro) to ask for architectural critiques, performance optimizations, feature enhancements, production deployment strategies, or code refactorings.

---

## 1. Host Machine & Runtime Environment Specifications

These specifications reflect the developer's local development and testing environment:

| Category | Specification | Details |
| :--- | :--- | :--- |
| **Operating System** | Microsoft Windows 11 Pro (64-bit) | Build: `10.0.26300` |
| **Processor (CPU)** | Intel® Core™ i5-14400F | 10 Physical Cores (6 P-cores + 4 E-cores), 16 Logical Processors, 2.50 GHz base up to 4.70 GHz boost |
| **System Memory (RAM)** | 32 GB DDR5/DDR4 visible | `33,338,800 KB` visible (~19.3 GB currently free physical RAM) |
| **Graphics (GPU)** | NVIDIA® GeForce RTX™ 5060 | VRAM: ~4 GB/8 GB reporting (`4,293,918,720 bytes`), Driver Version: `32.0.16.1088` |
| **Node.js Runtime** | Node.js `v22.20.0` | Active LTS / Modern Node engine |
| **Package Manager** | npm `11.6.4` | |
| **Version Control** | Git `2.55.0.windows.4` | Branch: `master` |
| **Primary Browser Target** | Google Chrome & Microsoft Edge | Required for native in-browser `webkitSpeechRecognition` (Web Speech API) |
| **Local AI Capability** | Ollama local instance | Capable of hosting local models (e.g. `llama3.2`, `mistral`, `qwen2.5`) directly on the RTX 5060 GPU at `http://localhost:11434` |

---

## 2. Project Overview & Core Philosophy

**Voice Coach Web** is a full-stack, real-time spoken English coach and fluency analytics platform.

### Core Problems it Solves:
1. **Zero-Overhead, Zero-Lag Speech Recognition:**  
   Traditional voice coaching setups often rely on heavy local Python processes running OpenAI Whisper or PyTorch models, consuming high CPU/VRAM and introducing 2–5 second delays. Voice Coach Web uses the client browser's native **Web Speech API** (`webkitSpeechRecognition`) for immediate, streaming, zero-overhead speech-to-text with interim word-by-word previews.
2. **Real-Time Natural Audio Recording & Segment Playback:**  
   Alongside STT, the application records the user's actual microphone audio in real time (`MediaRecorder` with Opus/WebM). Each spoken clause is timestamped with `audioStartMs` and `audioEndMs`, allowing the learner to click any transcribed sentence or correction to listen back to their exact voice.
3. **Punctuation & Filler-Resilient Grammar Coaching:**  
   Spoken language transcripts lack natural punctuation and contain fillers (*um, uh, like*). The coaching engine uses specialized sentence splitting (`splitIntoAtomicSentences`) and diff-validation (`isPunctuationOnlyDiff`) so users are only critiqued on genuine grammar, tense, preposition, or phrasing errors, rather than missing commas or periods.
4. **Hybrid AI Engine:**  
   Supports ultra-low-latency cloud inference via Groq (`~180ms - 250ms` using `qwen/qwen3.8-27b` or `llama-3.3-70b-versatile`) and 100% private offline local inference via Ollama (`http://localhost:11434`).
5. **Local-First Data Persistence:**  
   All session history, utterances, audio timestamps, and structured feedback are persisted in a local SQLite database (`data/voice_coach.db`) with Write-Ahead Logging (WAL) enabled, ready to be migrated to cloud PostgreSQL (Supabase / Neon) for multi-tenant SaaS.

---

## 3. Technology Stack & Dependencies

```json
{
  "framework": "Next.js 16.4.4 (App Router, Turbopack)",
  "react_version": "React 19.3.0 & React-DOM 19.3.0",
  "styling": "Tailwind CSS v4 (@tailwindcss/turbopack)",
  "orm": "Drizzle ORM v0.45.4 (drizzle-kit v0.31.11)",
  "database_driver": "better-sqlite3 v13.0.3 (WAL mode enabled)",
  "cloud_ai_sdk": "groq-sdk v1.6.0",
  "icons": "lucide-react v1.66.0",
  "utilities": "clsx, tailwind-merge"
}
```

### Key Configuration Details:
- **`next.config.ts`**: Enables experimental `cacheComponents: true`, `partialPrefetching: true`, and Turbopack CSS loaders.
- **`run.bat`**: One-click startup script that launches the dev server at `http://localhost:3000` and automatically opens the browser.
- **`tsconfig.json`**: TypeScript 5, path aliases configured to `@/*` -> `./src/*`.

---

## 4. Complete Project Directory Tree

```
voice-coach-web/
│
├── .env.example                     # Environment template
├── .env.local                       # Local environment variables (GROQ_API_KEY, OLLAMA_BASE_URL)
├── .gitignore                       # Git ignore file (ignores data/ — SQLite DB + recordings —, node_modules/, .next/)
├── AGENTS.md                        # Agent rules regarding Next.js 16 breaking conventions
├── eslint.config.mjs                # ESLint configuration
├── next-env.d.ts                    # Next.js TypeScript definitions
├── next.config.ts                   # Next.js configuration (Turbopack, cacheComponents, partialPrefetching)
├── package.json                     # Dependencies & scripts
├── package-lock.json                # Locked dependency tree
├── README.md                        # Documentation & SaaS migration instructions
├── run.bat                          # One-click Windows batch launcher
├── tsconfig.json                    # TypeScript compiler configuration
│
├── data/                            # Local storage folder (created automatically, gitignored)
│   ├── voice_coach.db               # SQLite database file (64KB+, WAL mode enabled)
│   ├── voice_coach.db-shm           # SQLite shared-memory file
│   ├── voice_coach.db-wal           # SQLite write-ahead log file
│   └── recordings/                  # Stored audio takes (.webm files)
│       └── rec_*.webm               # User voice session recordings
│
└── src/
    ├── app/
    │   ├── favicon.ico              # App favicon
    │   ├── globals.css              # Global styles, scrollbar styling, pulse-ring animation
    │   ├── layout.tsx               # Root HTML layout, font setup, persistent Navbar
    │   ├── page.tsx                 # [Page 1] Main Live Practice & Real-Time Coaching Dashboard
    │   │
    │   ├── analytics/
    │   │   └── page.tsx             # [Page 2] Fluency analytics, KPIs, category breakdown bar charts
    │   │
    │   ├── journal/
    │   │   └── page.tsx             # [Page 3] Daily learning journal, audio replay, search, bookmarking, MD export
    │   │
    │   ├── settings/
    │   │   └── page.tsx             # [Page 4] Backend selection (Groq vs Ollama), API key, model, locale, audio cues
    │   │
    │   └── api/
    │       ├── coach/
    │       │   └── route.ts         # POST: Segments speech, calls Groq/Ollama, saves utterances & feedback to SQLite
    │       ├── journal/
    │       │   └── route.ts         # GET (search/filter/starred), PATCH (toggle star bookmark)
    │       ├── recordings/
    │       │   ├── route.ts         # POST: Saves uploaded .webm voice recording, updates session and utterances
    │       │   └── [id]/
    │       │       └── route.ts     # GET: Streams recorded .webm audio with HTTP 206 Partial Content (range requests)
    │       ├── settings/
    │       │   └── route.ts         # GET: Returns server configuration, masked Groq API key, active backend
    │       └── stats/
    │           └── route.ts         # GET: Aggregates total utterances, error count, accuracy %, avg latency, categories
    │
    ├── components/
    │   ├── AudioReviewPlayer.tsx    # Audio review player: play/pause, seek, speed (0.75x-1.5x), segment jump
    │   ├── Navbar.tsx               # Persistent top navigation bar, active link indicator, backend pill
    │   └── PracticeScriptReader.tsx # Teleprompter & reading mode: presets (intro, project update), font scaling, reading speed
    │
    ├── db/
    │   ├── index.ts                 # SQLite connection initialization, automatic directory/table creation, WAL pragma
    │   └── schema.ts                # Drizzle schema definitions (users, sessions, utterances, feedback)
    │
    ├── hooks/
    │   ├── useAudioMeter.ts         # Web Audio API AnalyserNode volume meter (0.0 to 1.0) for live visualizer
    │   ├── useVoiceRecorder.ts      # MediaRecorder audio capture, Opus/WebM chunking, elapsed timing, blob export
    │   └── useWebSpeechSTT.ts       # Continuous Web Speech API wrapper with auto-restart, interim/final handlers
    │
    └── lib/
        ├── coach/
        │   ├── diffValidator.ts     # Punctuation/casing false-positive diff guard + cleanJsonStr parser
        │   ├── prompt.ts            # System prompt for LLM coach + CoachFeedback TypeScript interface
        │   └── sentenceSplitter.ts  # Discourse marker & punctuation clause splitter (sub-18 word chunks)
        └── sound/
            └── cues.ts              # Web Audio API synthesized tones (mic start tone, dual-sine correction chime)
```

---

## 5. Subsystems & Architecture Deep Dive

### 5.1. Speech-to-Text (STT) Engine: `useWebSpeechSTT`
- **Mechanism:** Integrates `window.SpeechRecognition || window.webkitSpeechRecognition`.
- **Modes:** Sets `continuous = true` and `interimResults = true`.
- **Auto-Recovery:** If the browser stops recognition due to silence (`onend`), the hook automatically restarts listening unless the user clicked the stop button (`isExplicitStopRef`).
- **Timestamp Tracking:** Tracks start and end times relative to the session audio recording offset (`getRecordingOffsetMs`).

### 5.2. Audio Recording & Streaming Pipeline: `useVoiceRecorder` & `/api/recordings`
- **Recording:** Captures microphone streams via `MediaRecorder` with 500ms time slicing. Automatically checks codec support in this order: `audio/webm;codecs=opus`, `audio/webm`, `audio/ogg;codecs=opus`, `audio/mp4`.
- **Saving:** When stopped, sends multipart FormData to `/api/recordings/route.ts`. Writes the binary `.webm` file into `data/recordings/rec_<timestamp>_<hash>.webm`.
- **Audio Streaming with Range Requests:** `/api/recordings/[id]/route.ts` implements HTTP 206 Partial Content support (`Content-Range: bytes start-end/total`). This ensures browsers can seek seamlessly within recorded voice files.
- **Segment Playback:** `AudioReviewPlayer.tsx` exposes an imperative handle `playSegment(startMs, endMs, utteranceId)`. When a user clicks any feedback card, the player jumps to that exact voice segment and pauses when the clause ends.

### 5.3. Clause Splitting & False-Positive Prevention
- **Atomic Splitting (`sentenceSplitter.ts`):** Spoken English runs continuously without clear periods. The engine splits on sentence punctuation (`[.!?]`), and if any chunk exceeds 18 words, it splits on spoken conjunctions and discourse markers:
  `/(?:,\s*(?:and|but|so|however|because|or)|\s+\b(?:and then|so basically|because of that|which means|however|therefore)\b)/i`.
- **Diff Validator (`diffValidator.ts`):** LLMs frequently try to "correct" spoken transcripts by adding missing capital letters or commas. `isPunctuationOnlyDiff` strips all punctuation and normalizes whitespace; if the words are identical, `has_error` is overridden to `false`.

### 5.4. AI Coaching Prompt & Inference: `/api/coach`
- **System Prompt:**
  ```text
  You are an elite, concise Real-Time English Coach. You receive a single short spoken sentence or clause.
  1. Ignore STT punctuation quirks, capitalization, Arabic words, and harmless spoken fillers ('um', 'uh', 'like', 'you know'). NEVER flag missing periods, commas, run-on punctuation, or capitalization—the input comes from a microphone and has no spoken punctuation.
  2. Set has_error to true ONLY if there is a clear grammar, tense, preposition, article, or awkward phrasing error.
  3. Keep original and corrected focused strictly on the short clause (under 15 words).
  4. Populate error_span with the exact 1-5 wrong words from original, and corrected_span with the exact 1-5 fixed words in corrected.
  5. Set category to one of: 'Grammar', 'Verb Tense', 'Preposition', 'Word Choice', 'Phrasing'.
  6. Keep reason under 15 words. Output strictly valid JSON matching this schema:
  {"has_error": bool, "original": str, "corrected": str, "error_span": str, "corrected_span": str, "category": str, "reason": str, "better_native_alternative": str}
  ```
- **Fallback Chain:**
  Requests default to `qwen/qwen3.8-27b` on Groq (ultra-low latency ~180ms), with automatic fallbacks to `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, and `allam-2-7b`.
- **Local Ollama Support:**
  If offline or local privacy is desired, switches to `http://localhost:11434/api/chat` with `llama3.2` or any installed Ollama model.

### 5.5. Database Schema & Data Layer: `better-sqlite3` + Drizzle
Located in `src/db/schema.ts` and `src/db/index.ts`:

```sql
-- Users Table
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT,
  name TEXT DEFAULT 'Local User',
  created_at INTEGER NOT NULL
);

-- Sessions Table
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT DEFAULT 'local_user' REFERENCES users(id),
  title TEXT NOT NULL,
  audio_url TEXT,
  duration_seconds INTEGER,
  created_at INTEGER NOT NULL
);

-- Utterances Table
CREATE TABLE utterances (
  id TEXT PRIMARY KEY,            -- 10-char hex
  session_id TEXT REFERENCES sessions(id),
  user_id TEXT DEFAULT 'local_user' REFERENCES users(id),
  text TEXT NOT NULL,
  language TEXT DEFAULT 'en-US',
  is_starred INTEGER DEFAULT 0,   -- Boolean flag for bookmarks
  audio_url TEXT,                 -- Path to recorded webm
  audio_start_ms INTEGER,         -- Offset in audio file
  audio_end_ms INTEGER,           -- End offset in audio file
  created_at INTEGER NOT NULL
);

-- Feedback Table
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  utterance_id TEXT NOT NULL REFERENCES utterances(id),
  has_error INTEGER NOT NULL,     -- 0 or 1
  original TEXT NOT NULL,
  corrected TEXT NOT NULL,
  error_span TEXT DEFAULT '',
  corrected_span TEXT DEFAULT '',
  category TEXT DEFAULT 'Grammar', -- Grammar, Verb Tense, Preposition, Word Choice, Phrasing
  reason TEXT NOT NULL,
  better_native_alternative TEXT NOT NULL,
  latency_ms INTEGER DEFAULT 0,
  backend_used TEXT DEFAULT 'groq',
  created_at INTEGER NOT NULL
);
```

### 5.6. Synthesized Audio Cues: `SoundCueManager` (`cues.ts`)
Zero-asset sound synthesis using Web Audio API:
- **`playCorrectionChime()`**: Ascending dual-sine wave chime (D5 `587.33 Hz` -> A5 `880.0 Hz` -> D6 `1174.66 Hz`) played when a grammar correction is returned.
- **`playMicStart()`**: Soft triangle wave pop (`440 Hz` -> `660 Hz`) confirming microphone activation.

### 5.7. Practice Script Reader / Teleprompter (`PracticeScriptReader.tsx`)
- Allows users to paste practice scripts or load sample presets (*Self Introduction*, *Work Project Update*, *Casual Story*).
- Calculates real-time word count and estimated speaking time at a standard 125 words/minute pace.
- Provides an adjustable teleprompter display (Small, Medium, Large, Extra-Large font) so users can read aloud while the speech coach evaluates their delivery.

### 5.8. Learning Journal & Markdown Export (`journal/page.tsx`)
- Lists chronological utterances with search queries and category filters.
- Supports starring/bookmarking difficult sentences.
- Features one-click **Markdown Export** generating an `english_learning_log_YYYY-MM-DD.md` table summarizing chronological speech, corrections, reasons, and native phrasing upgrades.

---

## 6. Current Database Metrics & Operational State

An audit of the local SQLite database (`data/voice_coach.db`) shows:
- **Registered Users:** 1 (`local_user`)
- **Total Recorded Utterances:** 83
- **Total Evaluated Feedback Items:** 83
- **Active AI Backend:** `groq (qwen/qwen3.8-27b)` (77 items), legacy `groq` (6 items)
- **Error Distribution in DB:**
  - `Grammar`: 62 occurrences
  - `Phrasing`: 10 occurrences
  - `Word Choice`: 5 occurrences
  - `Error / Unhandled`: 6 occurrences
- **Average Groq Inference Latency:** `~180ms – 260ms`

---

## 7. Strategic Questions & Consultation Topics for External AI

When presenting this dossier to an external AI, consider asking for guidance on the following topics:

1. **Browser Compatibility & Speech-to-Text Fallbacks:**
   - The Web Speech API is natively supported in Chrome and Edge, but not in Firefox or older Safari versions.
   - *Question for AI:* What is the cleanest, lowest-latency fallback for unsupported browsers? Should we integrate an in-browser WebAssembly model (e.g., `@xenova/transformers` with Whisper-tiny) or stream audio over WebSockets to a server-side Whisper/Deepgram instance?
2. **Audio Streaming & Alignment Precision:**
   - Currently, clause audio offsets (`audioStartMs` and `audioEndMs`) are estimated proportionally based on word counts over the total recording duration.
   - *Question for AI:* How can we achieve exact word-level timestamp alignment without heavy server computation? Would Web Speech API word-level event timestamps or forced alignment tools (e.g. CTC segmentation) be feasible in this architecture?
3. **Database & Multi-User SaaS Scalability:**
   - Current persistence uses local `better-sqlite3` with WAL mode.
   - *Question for AI:* What is the optimal architecture to transition this codebase to a multi-tenant SaaS? (e.g., Drizzle with Neon/Supabase PostgreSQL, Clerk or Supabase Auth, storing voice WebM files on Cloudflare R2 / AWS S3 with presigned URLs).
4. **Real-Time Pronunciation & Phoneme Analysis:**
   - The current engine coaches grammar, word choice, and phrasing via LLMs.
   - *Question for AI:* How could we introduce pronunciation/accent coaching (detecting phoneme mispronunciations) while maintaining the sub-300ms responsive feel?
5. **Prompt Engineering & Evaluation Quality:**
   - *Question for AI:* How can we optimize `SYSTEM_PROMPT` to further reduce hallucinated corrections or stylistic nitpicks while catching subtle ESL mistakes (e.g., tense inconsistency across clauses)?

---
*Generated automatically by Antigravity on November 3, 2026.*
