# Project: Voice Coach Web — Full Roadmap Implementation (P0, P1, P2)

## Architecture
Voice Coach Web is a local-first, privacy-focused speech and pronunciation coaching application built on Next.js 16, React 19, TypeScript, Tailwind CSS, SQLite with Drizzle ORM, and Web Audio APIs.
This project implements and verifies the complete three-phase product roadmap:
- **Phase P0: Critical Fixes & Guardrails**: Securing API credentials, cross-browser microphone enablement, resilient large payload handling, and background recording WakeLock continuity.
- **Phase P1: High-Impact UX & Feature Polish**: Timeline sentence jumping, adaptive speech silence detection, cursor-paginated journal with session deletion, onboarding guidance, and persistent shadowing take replays.
- **Phase P2: Strategic Expansions & Multi-Tenant SaaS**: Multi-turn conversational partner dialogue, SuperMemo SM-2 spaced repetition drills, real-time $F_0$ pitch tracking, in-browser Whisper-tiny WASM fallback, and hexagonal multi-tenant cloud/local storage, DB, and auth adapters.
- **E2E Testing Track**: Parallel opaque-box testing track covering Tiers 1-4 across all 14 features, producing `TEST_READY.md` for final acceptance.

### System Data Flow
1. **Audio Capture & Input Gate**:
   - `MediaRecorder` captures audio streams into WebM blobs.
   - For Chromium browsers, `useWebSpeechSTT` drives `webkitSpeechRecognition` with `FalseStartGate` handling hesitation buffering and silence flushing.
   - For non-Chromium or offline environments, in-browser Whisper-tiny WASM executes transcription in a dedicated Web Worker.
2. **Analysis & Coaching Engine**:
   - Client sends text and audio to `/api/coach` (Groq LLM or Ollama fallback).
   - Diff validation and grammar analysis generate structured feedback cards.
   - Conversational Partner mode manages multi-turn dialogue with real-time feedback.
3. **Review & Practice Studio**:
   - `AudioReviewPlayer` displays interactive waveforms, clickable sentence timeline markers, and audio playback.
   - Pitch & Intonation Visualizer extracts $F_0$ via Web Audio autocorrelation (NSDF) and charts pitch contours.
   - Shadowing drills capture pronunciation takes to `data/recordings/shadow_*.webm` and compute SM-2 SRS updates.
4. **Data Persistence & Multi-Tenant SaaS**:
   - Hexagonal architecture isolates `IStorageService`, `IDatabaseAdapter`, and `IAuthService`.
   - Default adapters operate locally (SQLite + local disk storage) with zero external cloud dependencies.
   - Cloud adapters (Supabase/PostgreSQL, S3/R2, Clerk) provide multi-tenant scalability.

---

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Fix Plaintext API Key Exposure | Remove `apiKey` from `/api/settings` response; return only `hasGroqKey` and `maskedKey`. Do not store server key in client localStorage. | M0 (P0) | ORIGINAL_REQUEST R1.1 |
| 2 | Non-Chromium Mic Enablement | Decouple recording button disabling from `!isSupported` in `StudioControlBar.tsx`, allowing recording/review in Firefox/Safari. | M0 (P0) | ORIGINAL_REQUEST R1.2 |
| 3 | Large Audio Upload Fallback (413) | Inspect upload response for HTTP 413 (>25MB) in `page.tsx` and render alert with "Download WebM Take Locally" button. | M0 (P0) | ORIGINAL_REQUEST R1.3 |
| 4 | Screen WakeLock Tab Visibility Re-acquisition | Listen to `visibilitychange` in `useWebSpeechSTT.ts` to re-acquire `wakeLock` when returning to active recording tab. | M0 (P0) | ORIGINAL_REQUEST R1.4 |
| 5 | Clickable Sentence Timeline Markers | Remove `pointer-events-none` from timeline markers in `AudioReviewPlayer.tsx`, add hover tooltips, and seek to `marker.startMs / 1000` on click. | M1 (P1) | ORIGINAL_REQUEST R2.1 |
| 6 | Adaptive Silence Flush in FalseStartGate | Flush pending hesitation prefixes after >1200ms of silence using real-time voice activity instead of 4000ms delay. | M1 (P1) | ORIGINAL_REQUEST R2.2 |
| 7 | Journal Cursor Pagination & Session Deletion | Add cursor pagination ("Load More") beyond 100 records in `journal/page.tsx` and wire session deletion to `DELETE /api/journal`. | M1 (P1) | ORIGINAL_REQUEST R2.3 |
| 8 | First-Time Setup Onboarding Banner | Detect unconfigured Groq key and Ollama on `/` and display prominent setup banner linking to `/settings`. | M1 (P1) | ORIGINAL_REQUEST R2.4 |
| 9 | Persist Shadowing Attempt Audio | Save shadowing audio takes to `data/recordings/shadow_*.webm`, expand format regex to accept `shadow_*`, and persist `audio_url`. | M1 (P1) | ORIGINAL_REQUEST R2.5 |
| 10 | Interactive Conversational Partner Mode | Multi-turn dialogue mode (examiner / interviewer) with real-time feedback, state machine, acoustic interlock, and turn history. | M2 (P2) | ORIGINAL_REQUEST R3.1 |
| 11 | Spaced Repetition (SRS) Review Drills | SuperMemo SM-2 algorithm implementation for starred corrections, calculating $EF$, interval, and daily review queue. | M2 (P2) | ORIGINAL_REQUEST R3.2 |
| 12 | Pitch & Intonation Contour Visualizer | Real-time $F_0$ pitch extraction via Web Audio autocorrelation (NSDF) with semitone normalization and visual contour overlay. | M2 (P2) | ORIGINAL_REQUEST R3.3 |
| 13 | In-Browser Whisper-Tiny WASM Fallback | Client-side quantized Whisper-tiny fallback via Web Worker for offline transcription and non-Chromium browsers. | M2 (P2) | ORIGINAL_REQUEST R3.4 |
| 14 | Multi-Tenant SaaS Architecture & Adapters | Abstract storage (`IStorageService`), database (`IDatabaseAdapter`), and auth (`IAuthService`) interfaces with local SQLite/disk fallbacks. | M2 (P2) | ORIGINAL_REQUEST R3.5 |
| 15 | Comprehensive E2E Test Suite | Requirement-driven opaque-box test suite covering Tiers 1-4 across all 14 features, publishing `TEST_READY.md`. | M-E2E | Dual Track Specs |

---

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| 1 | M-E2E: E2E Testing Track | Test harness, test runners, Tiers 1-4 test cases for all 14 features, `TEST_READY.md` publication | none | **DONE** (TEST_INFRA.md, TEST_READY.md, 157 E2E tests, commit f34f422) |
| 2 | M0: Phase P0 — Critical Fixes & Guardrails | Features 1-4: API key mask, mic decoupling, 413 download fallback, WakeLock visibility | none | **DONE** (commits 6bd090c, 27bdfa8, clean audit, 228/228 tests pass) |
| 3 | M1: Phase P1 — High-Impact UX & Feature Polish | Features 5-9: Clickable markers, 1.2s adaptive flush, cursor pagination, setup banner, shadowing audio persistence | M0 | **DONE** (commits 4148e54, 3c3abf0, 339e3b8, clean audit, 261/261 tests pass) |
| 4 | M2: Phase P2 — Strategic Expansions & SaaS | Features 10-14: Partner mode, SM-2 SRS, pitch visualizer, Whisper WASM, multi-tenant adapters | M1 | **DONE** (commits 33e2cd4, d8527ba, clean audit, 330/330 tests pass) |
| 5 | M-Final: 100% E2E Pass & Adversarial Hardening | Phase 1: 100% pass on Tiers 1-4; Phase 2: Tier 5 adversarial coverage hardening | M2, M-E2E | **DONE** (commits d6f5cc4, 5d3ab4e, clean audit, 362/362 tests pass) |

---

## Interface Contracts

### 1. `/api/settings` Response Contract
```typescript
export interface SettingsGetResponse {
  hasGroqKey: boolean;
  maskedKey: string;
  hasOllama?: boolean;
}
```

### 2. Audio ID & Format Pattern Contract (`src/lib/audio/format.ts`)
```typescript
// Accepts both standard session takes (rec_) and shadowing takes (shadow_)
export const RECORDING_ID_PATTERN = /^(rec|shadow)_\d{10,}_[a-f0-9]{8}$/;
```

### 3. FalseStartGate Adaptive Silence (`src/lib/audio/falseStartGate.ts`)
```typescript
export interface FalseStartGateOptions {
  silenceTimeoutMs?: number;      // Default: 4000ms maximum safety cap
  adaptiveSilenceMs?: number;    // Default: 1200ms when speech activity ceases
}
```

### 4. Spaced Repetition SM-2 Interface (`src/lib/coach/srs.ts`)
```typescript
export interface SRSItem {
  id: string;
  userId?: string;
  utteranceId: string;
  originalText: string;
  correctedText: string;
  repetitionNumber: number; // n
  intervalDays: number;     // I
  easinessFactor: number;   // EF (min 1.3)
  dueDate: string;          // ISO date
  lastReviewedAt?: string;
}

export function calculateSM2(
  item: SRSItem,
  quality: number // 0-5
): { repetitionNumber: number; intervalDays: number; easinessFactor: number; dueDate: string };
```

### 5. Pitch Autocorrelation Contract (`src/lib/audio/pitchTracker.ts`)
```typescript
export interface PitchSample {
  timestampMs: number;
  pitchHz: number | null; // null if unvoiced/silent
  confidence: number;     // 0.0 - 1.0 (NSDF peak height)
  semitoneRelative?: number;
}

export function extractPitchAutocorrelation(
  buffer: Float32Array,
  sampleRate: number,
  minFreqHz?: number, // default 80
  maxFreqHz?: number  // default 400
): { pitchHz: number | null; confidence: number };
```

### 6. Multi-Tenant Adapters (`src/lib/saas/`)
```typescript
export interface IStorageService {
  save(filename: string, data: Buffer | Uint8Array, mimeType: string): Promise<string>;
  get(filename: string): Promise<{ stream: ReadableStream | Buffer; size: number; mimeType: string }>;
  delete(filename: string): Promise<void>;
  getUrl(filename: string): string;
}

export interface IAuthService {
  getCurrentUser(req?: Request): Promise<{ id: string; email?: string; isAnonymous: boolean }>;
}

export interface IDatabaseAdapter {
  getSessions(userId: string, limit: number, cursor?: string): Promise<any[]>;
  deleteSession(sessionId: string): Promise<void>;
  // ...
}
```

---

## Code Layout
- `src/app/api/settings/route.ts` — Settings API (P0.1, P1.4)
- `src/components/StudioControlBar.tsx` — Studio mic controls (P0.2)
- `src/app/page.tsx` — Main studio page, 413 handling, onboarding banner (P0.3, P1.4)
- `src/hooks/useWebSpeechSTT.ts` — STT hook and WakeLock re-acquisition (P0.4)
- `src/components/AudioReviewPlayer.tsx` — Audio review player with clickable markers (P1.1)
- `src/lib/audio/falseStartGate.ts` — Hesitation buffer with 1200ms adaptive silence flush (P1.2)
- `src/app/journal/page.tsx` & `src/app/api/journal/route.ts` — Cursor pagination and session deletion (P1.3)
- `src/components/ShadowingRow.tsx` & `src/app/api/shadowing/route.ts` — Shadowing take persistence (P1.5)
- `src/lib/audio/format.ts` & `src/lib/audio/storage.ts` — Audio format regex and storage helpers (P1.5)
- `src/lib/coach/partner.ts` & `src/components/ConversationalPartner.tsx` — Conversational Partner mode (P2.1)
- `src/lib/coach/srs.ts` & `src/components/SRSReviewModal.tsx` — SM-2 SRS review engine & UI (P2.2)
- `src/lib/audio/pitchTracker.ts` & `src/components/PitchVisualizer.tsx` — Real-time F0 pitch tracking & visualizer (P2.3)
- `src/lib/audio/whisperFallback.ts` & `src/workers/whisper.worker.ts` — Whisper-tiny WASM fallback (P2.4)
- `src/lib/saas/` — Hexagonal storage, DB, and auth interfaces + adapters (P2.5)
- `tests/` — Test suites for unit, integration, and E2E tiers
