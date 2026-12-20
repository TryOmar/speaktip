# Voice Coach Web — E2E Test Infrastructure & Specification

**Document Version:** 1.0.0  
**Status:** Authoritative Test Architecture & Specification  
**Test Runner:** Node.js Native Test Runner (`node:test` + `node:assert/strict`) via `tsx` module loader  
**Test Root:** `tests/e2e/`  

---

## 1. Test Philosophy & Architecture

Voice Coach Web employs a **Dual Track Opaque-Box Testing Architecture** designed to verify functionality independently of implementation details, ensuring extreme reliability, cross-browser robustness, and strict contract adherence.

### 1.1 Core Principles
1. **Opaque-Box Testing:** Tests interact exclusively through public APIs, HTTP route handlers, exported pure functional modules, and server-rendered component markup. Internal component state variables and private helper functions remain uncoupled.
2. **Requirement-Driven Output Derivation:** Every test assertion is derived from authoritative requirements in `ORIGINAL_REQUEST.md`, `PROJECT.md`, and technical specifications in `spec_report.md`. Expected outputs for algorithms (SuperMemo SM-2, NSDF Autocorrelation, Semitone normalization) are derived from mathematical ground truth.
3. **Progressive Testability:** The test suite supports continuous, non-breaking execution across all roadmap milestones (M0, M1, M2). Using contract probes, tests validate declared interface contracts and seamlessly bind to production implementations as each milestone lands, guaranteeing 0 false negatives while prohibiting facade or fake passes.
4. **Deterministic & Isolated Execution:** Tests avoid flaky network calls and external browser automation harnesses (e.g. headless Chrome). In-memory database sessions, synthetic Web Audio Float32 arrays, and mock HTTP requests execute in milliseconds with 100% repeatable outcomes.

---

## 2. Feature Inventory (14 Features Across Phases P0, P1, P2)

| # | ID | Feature Name | Phase | Source Requirement | Key Contract & Primary Location |
|---|----|--------------|-------|--------------------|---------------------------------|
| 1 | F01 | Fix Plaintext API Key Exposure | P0 | ORIGINAL_REQUEST R1.1 | `GET /api/settings` returns `{ hasGroqKey, maskedKey }`, omitting `apiKey` |
| 2 | F02 | Non-Chromium Mic Enablement | P0 | ORIGINAL_REQUEST R1.2 | `StudioControlBar`: recording button enabled when `!isSupported` |
| 3 | F03 | Large Audio Upload Fallback (413) | P0 | ORIGINAL_REQUEST R1.3 | `/api/recordings` returns HTTP 413 (>25MB); UI provides local WebM download |
| 4 | F04 | WakeLock Tab Visibility Re-acquisition | P0 | ORIGINAL_REQUEST R1.4 | `useWebSpeechSTT`: `visibilitychange` listener re-acquires WakeLock sentinel |
| 5 | F05 | Clickable Sentence Timeline Markers | P1 | ORIGINAL_REQUEST R2.1 | `AudioReviewPlayer`: marker pips clickable, hover tooltips, seeks to timestamp |
| 6 | F06 | Adaptive Silence Flush in FalseStartGate | P1 | ORIGINAL_REQUEST R2.2 | `FalseStartGate`: 1200ms adaptive silence flush for short prefixes |
| 7 | F07 | Journal Cursor Pagination & Session Deletion | P1 | ORIGINAL_REQUEST R2.3 | `/api/journal`: cursor pagination (`nextCursor`) and `DELETE ?sessionId=` |
| 8 | F08 | First-Time Setup Onboarding Banner | P1 | ORIGINAL_REQUEST R2.4 | `page.tsx`: unconfigured Groq/Ollama displays banner linking to `/settings` |
| 9 | F09 | Persist Shadowing Attempt Audio | P1 | ORIGINAL_REQUEST R2.5 | `format.ts`: `RECORDING_ID_PATTERN` accepts `shadow_`; `/api/shadowing` persists takes |
| 10 | F10 | Interactive Conversational Partner Mode | P2 | ORIGINAL_REQUEST R3.1 | Multi-turn partner dialogue, state machine, acoustic interlock, dual-output prompt |
| 11 | F11 | Spaced Repetition (SRS) Review Drills | P2 | ORIGINAL_REQUEST R3.2 | SuperMemo SM-2 calculation, automated speech scoring, due queue derivation |
| 12 | F12 | Pitch & Intonation Contour Visualizer | P2 | ORIGINAL_REQUEST R3.3 | NSDF $F_0$ autocorrelation ($80\text{Hz}-400\text{Hz}$), parabolic interpolation, semitone normalization |
| 13 | F13 | In-Browser Whisper-Tiny WASM Fallback | P2 | ORIGINAL_REQUEST R3.4 | Non-Chromium/offline auto-fallback, 16kHz mono VAD chunking, transcription events |
| 14 | F14 | Multi-Tenant SaaS Architecture & Adapters | P2 | ORIGINAL_REQUEST R3.5 | Hexagonal ports (`IStorageService`, `IDatabaseAdapter`, `IAuthService`) & local fallbacks |

---

## 3. Test Architecture & Directory Layout

### 3.1 Runner & Execution Commands
- **Test Runner:** Node.js native test runner (`node:test`)
- **Assertions:** `node:assert/strict`
- **Execution Script:**
  ```bash
  npm test
  ```
  *(Equivalently: `node --import tsx --test tests/**/*.test.ts`)*
- **Targeted E2E Execution:**
  ```bash
  node --import tsx --test tests/e2e/*.test.ts
  ```

### 3.2 Test Suite File Structure
```
tests/
├── e2e/
│   ├── contracts.ts                 # Authoritative schemas, probes, oracles, and test helpers
│   ├── tier1_features.test.ts       # Tier 1: Primary Feature Coverage (>=5 tests per feature = >=70 tests)
│   ├── tier2_boundaries.test.ts     # Tier 2: Boundary & Corner Cases (>=5 tests per feature = >=70 tests)
│   ├── tier3_combinations.test.ts   # Tier 3: Cross-Feature Pairwise Interactions
│   └── tier4_workflows.test.ts      # Tier 4: Real-World End-to-End User Workflows (>=7 workflows)
├── browserTTS.test.ts               # Unit test: Browser TTS heuristics
├── coachSafeguards.test.ts          # Unit test: Coach diff validation & synonym preservation
├── falseStartGate.test.ts           # Unit test: False-start buffering
├── speechRecognitionEngine.test.ts  # Unit test: Speech engine lifecycle
├── useWebSpeechSTT.test.ts          # Unit test: Speech recognition hook
├── voicePersona.test.ts             # Unit test: Persona generation
├── voiceRecorder.test.ts            # Unit test: Voice recorder stream lifecycle
└── voiceSelectorBar.test.ts         # Unit test: Voice selector bar SSR markup
```

---

## 4. 4-Tier Test Design

### 4.1 Tier 1: Feature Coverage (>=5 test cases per feature $\times$ 14 features = $\ge 70$ tests)
Verifies the nominal (happy path) functional requirements and declared contract interfaces for each of the 14 features.

- **F01 (API Key Masking):**
  1. `GET /api/settings` returns HTTP 200 and JSON with `hasGroqKey` boolean.
  2. `maskedKey` exhibits proper masking format (e.g. `gsk_...` with first 7 and last 4 characters preserved).
  3. `hasGroqKey` accurately reflects `process.env.GROQ_API_KEY` presence.
  4. Response does not leak server API key when credentials are set.
  5. Default active backend and model metadata remain accessible.
- **F02 (Non-Chromium Mic Enablement):**
  1. `StudioControlBar` renders microphone button with active interaction capability when `isSupported=false`.
  2. Non-Chromium advisory banner is displayed to guide the user.
  3. Microphone click handler (`onToggleMic`) fires regardless of browser speech recognition support.
  4. Recording duration and audio meter remain functional in non-Chromium mode.
  5. Stop recording transitions correctly when active in non-Chromium mode.
- **F03 (Large Audio Upload Fallback):**
  1. Uploads $\le 25\text{MB}$ succeed and return `recordingId` with `audioUrl`.
  2. Uploads $> 25\text{MB}$ trigger HTTP 413 "Recording too large".
  3. HTTP 413 payload includes `maxBytes: 26214400`.
  4. Client-side fallback produces local WebM blob object URL for immediate user download.
  5. Local download naming adheres to standard timestamped recording format.
- **F04 (WakeLock Tab Visibility Re-acquisition):**
  1. WakeLock is acquired upon entering active recording state (`phase === 'live'`).
  2. WakeLock is released when recording stops (`phase === 'idle'`).
  3. Returning to tab (`visibilitychange` $\to$ `visible`) while live re-triggers WakeLock request.
  4. Tab hiding does not throw unhandled exceptions.
  5. Gracefully degrades on platforms lacking `navigator.wakeLock`.
- **F05 (Clickable Sentence Timeline Markers):**
  1. Markers render at proportionate horizontal percentages matching `startMs / duration`.
  2. Marker elements lack `pointer-events-none` class, enabling user interaction.
  3. Hover tooltips provide sentence text or error classification.
  4. Clicking a marker invokes audio seek to `marker.startMs / 1000`.
  5. Distinction in styling between error markers (`bg-negative`) and clean sentences (`bg-positive`).
- **F06 (Adaptive Silence Flush in FalseStartGate):**
  1. 1-2 word hesitation prefix is buffered without premature dispatch.
  2. Ceasing speech for $>1200\text{ms}$ (adaptive silence threshold) flushes the pending prefix.
  3. Subsequent spoken words within the silence window merge with the pending prefix.
  4. Utterances with terminal punctuation flush immediately without waiting for silence timer.
  5. Explicit session stop flushes pending prefix immediately.
- **F07 (Journal Cursor Pagination & Session Deletion):**
  1. `GET /api/journal?limit=N` limits returned records to `N`.
  2. `GET /api/journal` returns cursor token for fetching subsequent pages beyond 100 items.
  3. Passing cursor token retrieves older historical records without duplication.
  4. `DELETE /api/journal?sessionId=...` successfully removes the session and associated utterances.
  5. Deleting a session purges the associated recording file from disk.
- **F08 (First-Time Setup Onboarding Banner):**
  1. Detects unconfigured environment (no Groq key and no local Ollama) and renders onboarding prompt.
  2. Onboarding banner includes direct hyperlink to `/settings`.
  3. Configured environment suppresses the onboarding prompt.
  4. Banner is non-intrusive and preserves access to studio controls.
  5. Dismissing or navigating resolves banner display state.
- **F09 (Persist Shadowing Attempt Audio):**
  1. `RECORDING_ID_PATTERN` accepts `shadow_` prefix format (`shadow_\d{10,}_[a-f0-9]{8}`).
  2. `sanitizeRecordingId` validates and normalizes `shadow_` recording IDs.
  3. `recordingIdFromUrl` parses `/api/recordings/shadow_...` URLs.
  4. `POST /api/shadowing` accepts and stores `audioUrl`.
  5. `GET /api/shadowing` returns saved `audioUrl` for direct journal playback.
- **F10 (Interactive Conversational Partner Mode):**
  1. `buildPartnerSystemPrompt` configures role-specific directives for `ielts_examiner`.
  2. `buildPartnerSystemPrompt` configures role-specific directives for `job_interviewer` (STAR method).
  3. `buildPartnerSystemPrompt` configures role-specific directives for `conversational_partner`.
  4. State machine enforces acoustic interlock: microphone muted during AI speech (`AI_SPEAKING`).
  5. Dual-output contract returns structured JSON with `ai_speech_text` and `coaching_feedback`.
- **F11 (Spaced Repetition SM-2 Review Drills):**
  1. `calculateSM2` calculates correct $EF'$ update for quality score $q=5$ ($\Delta EF = +0.10$).
  2. `calculateSM2` resets repetition count $n'=0$ and interval $I'=1$ on failure ($q < 3$).
  3. Repetition progression follows $I=1$ on $n=1$, $I=6$ on $n=2$, and $I = \operatorname{round}(I \times EF)$ on $n > 2$.
  4. Automated speech quality mapping maps Needleman-Wunsch accuracy $\ge 90\% \implies q=5$.
  5. Daily review queue query filters items where `dueDate <= endOfToday`.
- **F12 (Pitch & Intonation Contour Visualizer):**
  1. `extractPitchAutocorrelation` extracts accurate fundamental frequency for pure sine waves ($220\text{Hz} \implies 220 \pm 2\text{Hz}$).
  2. Silence or low energy ($RMS < 0.015$) outputs $F_0 = \text{null}$ with 0 confidence.
  3. Unvoiced noise ($NSDF < 0.70$) classifies as unvoiced ($F_0 = \text{null}$).
  4. Sub-sample parabolic interpolation eliminates integer lag quantization error.
  5. Semitone normalization ($S(t) = 12 \log_2(F_0 / F_{median})$) maps baseline median to 0 semitones.
- **F13 (In-Browser Whisper-Tiny WASM Fallback):**
  1. Triggers fallback when browser lacks `SpeechRecognition` and `webkitSpeechRecognition`.
  2. Triggers fallback when user toggles offline privacy mode in settings.
  3. Emits events adhering strictly to `WhisperTranscriptionEvent` interface.
  4. Audio downsampler converts 48kHz PCM into 16kHz mono Float32Array.
  5. Voice Activity Detection (VAD) segments audio into chunks on speech pauses ($>800\text{ms}$).
- **F14 (Multi-Tenant SaaS Architecture & Adapters):**
  1. `IStorageService` implementation (`LocalStorageService`) performs file uploads and byte-range reads.
  2. `IStorageService.delete` removes stored takes.
  3. `IAuthService` implementation (`LocalAuthService`) supplies default local tenant credentials.
  4. Storage keys are protected against directory traversal attacks (`../../`).
  5. Database repositories enforce tenant isolation filter (`eq(table.userId, session.userId)`).

---

### 4.2 Tier 2: Boundary & Corner Cases (>=5 test cases per feature $\times$ 14 features = $\ge 70$ tests)
Probes limits, extreme sizes, malformed payloads, zero values, special characters, and adverse runtime states.

- **F01 (API Key Masking Boundaries):**
  - Very short API key ($<11$ characters) masking behavior.
  - Empty API key string handling.
  - Whitespace-only API key handling.
  - Malformed non-string environment variable safety.
  - Repeated rapid requests with varying authorization headers.
- **F02 (Non-Chromium Mic Boundaries):**
  - Toggle mic button while already live in non-Chromium mode.
  - Hardware microphone permission rejection (`NotAllowedError`).
  - Audio stream disconnection mid-recording in non-Chromium mode.
  - Rapid double-click on microphone button.
  - Empty stream / missing audio tracks handling.
- **F03 (Large Audio Upload Boundaries):**
  - Exact boundary size: $25\text{MB} - 1\text{ byte}$ passes.
  - Exact boundary size: $25\text{MB}$ passes.
  - Exact boundary size: $25\text{MB} + 1\text{ byte}$ fails with HTTP 413.
  - Empty audio payload (0 bytes) returns HTTP 400.
  - Extremely large mock upload ($50\text{MB}$) is rejected prior to disk allocation.
- **F04 (WakeLock Tab Visibility Boundaries):**
  - Rapid tab switching (`hidden` $\leftrightarrow$ `visible` 10 times in 1 second).
  - WakeLock request rejection (battery saver mode / permissions denied).
  - Tab visibility change when recording is idle (must not request lock).
  - Browser window minimized vs background tab distinction.
  - Multiple concurrent visibility listeners without resource leak.
- **F05 (Clickable Sentence Markers Boundaries):**
  - Zero markers array rendering.
  - Extremely dense markers (10 markers in 1 second of audio).
  - Marker timestamps exceeding recording duration (clamped at 100%).
  - Marker with negative `startMs` (clamped to 0%).
  - Markers with multi-line or special character labels (`<script>`, emojis, quotes).
- **F06 (Adaptive Silence Flush Boundaries):**
  - Exactly 1200ms pause vs 1199ms pause.
  - Continuous low-level ambient room noise ($RMS \approx 0.05$) below threshold.
  - High-frequency burst of single words with 1.3s pauses between each.
  - 10-word run-on sentence without punctuation (must not flush on 1.2s).
  - Utterance containing only whitespace or filler noises.
- **F07 (Journal Pagination Boundaries):**
  - Requesting limit of 0 records (`limit=0`).
  - Requesting negative limit or non-numeric limit (`limit=-5`, `limit=abc`).
  - Non-existent cursor string (graceful empty return).
  - Deleting already deleted session (idempotent 200/404, zero crash).
  - Malformed session ID with SQL injection characters (`' OR 1=1 --`).
- **F08 (Onboarding Banner Boundaries):**
  - Groq key set but invalid format; Ollama offline.
  - Ollama configured with unreachable host (`http://10.255.255.1:11434`).
  - Rapid navigation back and forth to `/settings`.
  - Storage error reading `localStorage` settings.
  - LocalStorage contains corrupted JSON.
- **F09 (Persist Shadowing Take Boundaries):**
  - Recording ID with invalid hex hash characters (`shadow_1234567890_ghijklmn`).
  - Recording ID with directory traversal pattern (`shadow_../../etc/passwd`).
  - Zero-accuracy shadowing attempt ($0\%$) persistence.
  - $100\%$ accuracy shadowing attempt with empty missing words.
  - Shadowing take for non-existent utterance ID.
- **F10 (Conversational Partner Boundaries):**
  - Single-word user reply ("Yes", "OK") in IELTS exam mode (triggers open follow-up).
  - Silence timeout ($>10\text{s}$) triggers polite re-prompting cue.
  - User barge-in during AI speech ($RMS > 0.18$ cancels TTS and opens mic).
  - Exceeding maximum conversation turns (triggers `SESSION_SUMMARY` transition).
  - LLM returns non-JSON or truncated reply (sanitizer recovery).
- **F11 (Spaced Repetition SM-2 Boundaries):**
  - Minimum Easiness Factor clamp ($EF' \ge 1.3$) tested with 10 consecutive failures ($q=0$).
  - Quality score below valid range ($q < 0$) clamped to 0.
  - Quality score above valid range ($q > 5$) clamped to 5.
  - Overdue card by 180 days (interval calculated using scheduled $I$, avoiding exponential jump).
  - First review ($n=0$) vs second review ($n=1$) vs mature review ($n=5$).
- **F12 (Pitch Autocorrelation Boundaries):**
  - Sub-vocal frequency ($<70\text{Hz}$) vocal fry rejected as unvoiced.
  - Ultra-high falsetto ($>450\text{Hz}$) clamped or safely rejected.
  - 50Hz/60Hz AC electrical hum filtered out by 75Hz high-pass filter.
  - Parabolic interpolation with identical adjacent peak values (division by zero guard).
  - Empty Float32Array (0 samples) or short buffer ($< 512$ samples).
- **F13 (Whisper WASM Boundaries):**
  - WebAssembly memory allocation failure (OOM simulation catches error).
  - Continuous speech lasting $>30\text{s}$ chunked without memory leak.
  - Repetitive hallucination loop ("Thank you. Thank you.") handled with temperature fallback.
  - Switching network state (online $\leftrightarrow$ offline) mid-stream.
  - Corrupted or truncated audio buffer input.
- **F14 (Multi-Tenant SaaS Boundaries):**
  - Storage key containing path traversal (`/etc/passwd`, `..\..\secret.key`).
  - Cross-tenant access attempt (User A requests User B's recording ID).
  - Byte-range request beyond file length (HTTP 416 Range Not Satisfiable).
  - Auth token with expired timestamp.
  - Multi-tenant database query with null or empty `tenantId`.

---

### 4.3 Tier 3: Cross-Feature Combinations (Pairwise Feature Interactions)
Verifies that features operate synergistically without state collisions or race conditions.

1. **F01 + F08 (Settings & Onboarding):** Modifying API key in `/api/settings` immediately clears onboarding banner on `/` without requiring page reload.
2. **F02 + F13 (Non-Chromium & Whisper Fallback):** When running in Firefox (`isSupported=false`), microphone remains enabled and audio routes directly into Whisper WASM worker.
3. **F06 + F09 (Adaptive Silence & Shadowing):** Shadowing practice utilizes the 1200ms silence flush to finalize pronunciation takes cleanly before saving to `shadow_*.webm`.
4. **F05 + F12 (Timeline Markers & Pitch Contour):** Clicking a sentence marker in `AudioReviewPlayer` synchronizes the pitch visualizer scrub position to the sentence's start timestamp.
5. **F07 + F14 (Journal & Multi-Tenant Isolation):** Cursor pagination in `GET /api/journal` strictly restricts results to the authenticated user's tenant ID.
6. **F03 + F09 (Large Uploads & Shadowing Audio):** Shadowing take upload routes through audio storage and respects the 25MB boundary limits.
7. **F10 + F11 (Conversational Partner & Spaced Repetition):** Mistakes made during Conversational Partner mode can be starred and automatically added into the SM-2 daily review queue.
8. **F04 + F10 (WakeLock & Conversational Partner):** Multi-turn dialogue preserves active WakeLock across turns while user listens to examiner audio.
9. **F11 + F12 (SRS Review & Pitch Tracking):** Reviewing a starred card allows the user to re-record and compare their pitch intonation curve against the coach model.
10. **F07 + F09 (Session Purge & Shadowing Takes):** Deleting a journal session with attached shadowing takes purges both main recordings and shadowing recordings.

---

### 4.4 Tier 4: Real-World Application Scenarios (7 End-to-End User Workflows)
Simulates authentic, multi-step learner journeys from initial landing to long-term mastery.

1. **Workflow 1: First-Time User Onboarding & Setup**
   - User opens application with zero credentials.
   - Onboarding banner appears directing to `/settings`.
   - User configures Groq key; `/api/settings` masks key.
   - User returns to `/`; banner is gone; studio controls ready.
2. **Workflow 2: Non-Chromium Browser Speech Practice**
   - Non-Chromium user opens studio.
   - Mic button is enabled with informative guidance note.
   - User records a multi-sentence take; Whisper fallback transcribes.
   - User reviews waveform and feedback cards.
3. **Workflow 3: Large Speech Take Recording & Local Fallback**
   - User records an extended practice session (>25MB audio).
   - Server responds with HTTP 413.
   - Studio presents clear alert with "Download WebM Take Locally".
   - User saves take locally with zero data loss.
4. **Workflow 4: Shadowing Drill Practice & Journal Audio Replay**
   - User selects an inaccurate sentence for shadowing practice.
   - User records pronunciation attempt; accuracy score calculated.
   - Shadowing take audio saved under `shadow_*.webm`.
   - User visits `/journal` and replays their shadowing attempt audio.
5. **Workflow 5: Conversational Partner IELTS Speaking Examination**
   - User selects IELTS Examiner persona.
   - Examiner speaks Part 1 question; mic is locked (acoustic interlock).
   - 250ms echo guard passes; mic opens; user answers.
   - Real-time coaching card appears while examiner asks follow-up.
   - Session concludes with comprehensive band score report.
6. **Workflow 6: Daily Spaced Repetition (SM-2) Review Queue**
   - User has 5 starred correction cards due today.
   - User completes oral review drill; speech scored automatically.
   - Card scheduled for interval $I=6$ days on successful recall.
   - Queue decreases; completion screen congratulates user.
7. **Workflow 7: Multi-Tenant Data Isolation & Session Cleanup**
   - Multiple users record takes in isolated tenant contexts.
   - User A requests journal; User B's takes are never exposed.
   - User A deletes a session; database rows and files under `data/recordings/` are cleanly swept.

---

## 5. Verification Commands & Acceptance Gate

To verify the test infrastructure and all 4 tiers:
```bash
# Full test suite execution
npm test

# Static code quality gates
npm run lint
npx tsc --noEmit
```

All 4 test tiers must pass with **0 failures**, **0 lint violations**, and **0 TypeScript errors**.
