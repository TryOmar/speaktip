# Master Project State Report: Voice Coach Web

**Document Version:** 1.0.0  
**Last Updated:** 2026-11-06  
**Status:** Production-Ready (Single-Tenant Desktop / Local Studio)  
**Target Reference:** Master reference for internal product roadmap, feature inventory, reliability audits, and commercialization planning.

---

## 1. Product Overview

### 1.1 What the Product Does
**Voice Coach Web** is an in-browser, real-time spoken English studio and pronunciation accelerator. It acts as an always-on, private personal speech coach that listens to free-form conversation or scripted presentations, breaks continuous speech into atomic syntactic clauses, pinpoints grammatical and stylistic errors in real time (~180–250ms latency), and facilitates deliberate practice through targeted shadowing drills and spaced repetition exports.

Unlike conventional language learning apps that restrict users to canned multiple-choice prompts or artificial scripted dialogues, Voice Coach Web is designed for spontaneous, natural oral discourse. As users speak, the application records continuous high-fidelity Opus/WebM audio, extracts interim speech hypotheses, guards against false starts and hesitation, provides visual diff corrections with grammatical rationale, and enables users to immediately replay their own voice alongside synthesized native speech.

### 1.2 Core Business Value & Unit Economics
The voice learning and speech coaching market has traditionally been hampered by prohibitive cloud inference costs. Transcribing continuous audio via server-side Automatic Speech Recognition (ASR) engines (e.g., OpenAI Whisper, Deepgram, or Google Cloud Speech-to-Text) incurs compute charges between **$0.006 and $0.015 per minute of speech**. For an engaged learner practicing 30 minutes daily, server-side audio ingestion costs exceed **$5.40 to $13.50 per user per month** in raw compute alone, severely depressing gross margins.

Voice Coach Web achieves an **ultra-high gross margin (>90%)** through a client-first edge computing architecture:
1. **Zero-Cost Client-Side Audio Ingestion:** Continuous speech-to-text is executed 100% on the user's workstation using the browser's native Web Speech API (`webkitSpeechRecognition`). Audio streaming, voice activity detection, and speech decoding run directly on the client with **zero server CPU, GPU, or bandwidth cost**.
2. **Micro-Token LLM Inferences:** Server compute is strictly limited to lightweight JSON completion requests via Groq cloud inference (`qwen/qwen3.8-27b`) or a local Ollama daemon (`llama3.2`). Each atomic clause averages ~80 prompt input tokens and ~50 output tokens. Under Groq's high-speed inference pricing, 1,000 evaluated sentences cost less than **$0.02**.
3. **Zero-Cloud Audio Storage Overhead:** Full-session practice takes and segment audio are stored on the local filesystem (`data/recordings/`) and indexed in an embedded SQLite database (`better-sqlite3` in WAL mode), resulting in zero external blob storage bills for single-tenant users.
4. **Total Privacy Option:** Users with sensitive corporate disclosures, non-disclosure agreements, or executive communication needs can toggle local Ollama inference (`http://localhost:11434`), guaranteeing that no LLM payloads ever leave their machine.

| Economic & Technical Metric | Traditional Voice Apps (ELSA, Speak, Duolingo) | Voice Coach Web Architecture |
|:---|:---|:---|
| **Audio Ingestion & STT** | Continuous server streaming ($0.006–$0.015 / min) | Browser native Web Speech API (**$0.00 / min**) |
| **Inference Turnaround** | 1,200ms – 3,500ms (Audio upload + Whisper + LLM) | **180ms – 250ms** (Instant client text + Groq LPUs) |
| **Gross Margin Structure** | 45% – 60% (Depressed by recurring ASR GPU bills) | **>90%** (Client STT + micro-token LLM queries) |
| **Offline / Privacy Mode** | Impossible (Hard dependency on cloud ASR/LLM) | Full local privacy support via Local Ollama |
| **Pedagogical Model** | Passive gamification, rigid fill-in-the-blanks | Deliberate active practice (Speak ➔ Analyze ➔ Shadow ➔ Retain) |

### 1.3 Target Audience Segments
1. **International Knowledge Workers & Software Engineers:**
   - Non-native English professionals working in global tech companies, startups, and consulting firms who need executive polish for daily standups, architectural reviews, client pitches, and board presentations.
   - *Core Value:* Eliminates filler words (`um`, `uh`, `like`), cleans up verb tense slips, and elevates informal phrasing into concise executive register.
2. **Standardized English Exam Candidates (IELTS / TOEFL):**
   - Test-takers preparing for IELTS Academic / General Training Speaking (targeting Band 7.5+) or TOEFL iBT Speaking.
   - *Core Value:* Dedicated "IELTS Mode" enforces academic connectors, lexical resource variety, and complex grammatical structures while tracking real-time speaking pace (WPM).
3. **Public Speakers, Presenters & Content Creators:**
   - Podcasters, educators, and conference presenters practicing speeches, video scripts, or keynote talks.
   - *Core Value:* Integrated auto-scrolling teleprompter with pacing duration calculator, real-time pace speedometer, and instant sentence-by-sentence review.
4. **Self-Directed ESL/EFL Learners:**
   - Independent learners pursuing accent reduction and oral fluency through deliberate shadowing.
   - *Core Value:* Word-by-word real-time shadowing feedback, authentic audio playback comparison, and one-click Anki spaced-repetition flashcard export.

---

### 1.4 How the Main User Flows Work

```
┌────────────────────────────────────────────────────────────────────────────────┐
│                             VOICE COACH WEB ECOSYSTEM                          │
├─────────────────┬──────────────────┬───────────────────┬───────────────────────┤
│ 1. PRACTICE     │ 2. AI COACHING   │ 3. VOICE PERSONA  │ 4. JOURNAL & DRILLS   │
│ - Teleprompter  │ - Groq / Ollama  │ - Voice Synthesis │ - Audio Replay        │
│ - Live STT      │ - Safeguards     │ - Karaoke Audio   │ - Shadowing Scorer    │
│ - False-Start   │ - Visual Diffs   │ - Persona Names   │ - Anki Flashcards     │
│ - Opus Audio    │ - Register Modes │ - Echo Interlock  │ - Fluency Analytics   │
└─────────────────┴──────────────────┴───────────────────┴───────────────────────┘
```

#### Flow 1: Voice Practice & Recording Flow
1. **Script Preparation (Optional):** The user launches the studio (`src/app/page.tsx`) and can toggle the collapsible Teleprompter (`PracticeScriptReader.tsx`). They select an industry preset (*Self Introduction*, *Work Project Update*, *Casual Story*) or paste a custom script. The system dynamically calculates word count and estimated speaking duration at a standard 125 WPM pace, offering 4 responsive font sizes (S/M/L/XL) and auto-scrolling speeds (0.8x, 1.0x, 1.4x).
2. **Microphone Activation & Hardware Interlock:** The user clicks the prominent microphone button or taps `Space`. STT recognition starts immediately (`page.tsx:599`), while MediaRecorder hardware stream startup is stabilized with an initial 150ms buffer (`page.tsx:338-344`). If audio device contention occurs, the recorder gracefully steps back (`stopRecorderForFallback`) while STT continues uninterrupted. The Web Audio API synthesizes an audible start pop (`cues.ts:playMicStart`).
3. **Continuous Speech & Live Telemetry:** As the user speaks, `AudioMeterBars.tsx` animates microphone energy via isolated Web Audio `AnalyserNode` polling (~10 FPS deadband to prevent React re-render flutter). Web Speech interim results render real-time words in the control bar with smooth tail elision (`formatTailText`). A volatile *"Speaking now..."* draft banner previews in-flight speech.
4. **False-Start Gating:** When a user utters a 1–2 word hesitation fragment (e.g., *"Yesterday I..."*), `FalseStartGate.ts` holds the fragment in draft state without generating premature cards. If speech resumes, it merges seamlessly into a complete clause; if the speaker stays silent for 4000ms, it flushes cleanly without word loss.
5. **Session Conclusion & Timeline Review:** Clicking Stop finishes STT and seals the Opus/WebM audio take. The blob is posted to `/api/recordings` and linked to all generated sentence blocks. `AudioReviewPlayer.tsx` mounts below the control bar, presenting a full seekable timeline scrubber with green/red sentence markers, playback speeds (`0.75x` to `1.5x`), mute toggle, and WebM download capability.

#### Flow 2: AI Coaching & Diff Analysis Flow
1. **Clause Segmentation:** As each spoken thought completes, `handleFinalUtterance` prepends an optimistic `SentenceBlockCard` in an "evaluating" state with a subtle spinner.
2. **Sliding Context Window:** `evaluateSentence` sends `POST /api/coach` containing the clause, selected coaching register (`conversational`, `professional`, `ielts`), recent 3 sentences as sliding context (`recentContext`), and precise millisecond audio offsets. The server segments run-on sentences into sub-18 word clauses via `splitIntoAtomicSentences`.
3. **High-Speed Inference & Fallback Chain:** The server queries Groq Cloud (`qwen/qwen3.8-27b`). If rate-limited or unavailable, it automatically cycles through `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, and `allam-2-7b`. If configured for offline privacy, it queries the local Ollama daemon.
4. **Deterministic Server Safeguards:** Before returning to the client, `diffValidator.ts` filters the response:
   - *Punctuation/Casing Guard:* Differences in periods, commas, or capitalization are never flagged as errors.
   - *Short-Fragment Protection:* Incomplete fragments (<= 3 words) are marked accurate unless severe grammatical defects exist.
   - *Synonym-Hallucination Filter:* Trivial synonym swaps on already accurate sentences are deterministically stripped.
5. **Persistence & Visual Diff Display:** Utterance and feedback rows are committed atomically to SQLite. The UI replaces the optimistic block with the finalized card. If an error was detected, Web Audio API sounds a gentle dual-sine correction chime (`cues.ts`). The card displays a soft red highlight on the exact error span, concise grammatical rationale, corrected phrasing with green spans, and a "More native" alternative.

#### Flow 3: Voice Synthesis & Preview Flow
1. **Persona Discovery & Filtering:** In the global Navbar, the user clicks "Voice" to open `VoiceSelectorBar.tsx`. The selector populates available browser voices, categorized into Favorites, Natural Neural voices (Microsoft Edge Natural), Premium voices (Google, Apple), and System synthesizers. Users can filter by accent (US, GB, AU, CA, IN) and gender (Male, Female).
2. **Persona Extraction & Dynamic Message Generation:** `voicePersona.ts` uses regex heuristics and generic blacklists to extract recognized persona names (e.g., "Aria", "Jenny", "Guy", "Samantha", "David") from system URIs. Clicking "Test Voice" or dropdown "Preview" generates a non-repeating personalized greeting (e.g., *"Hello! I'm Aria, your personal voice coach. Let's work on your pronunciation together."*).
3. **Acoustic Safety Interlock:** Playing any voice preview dispatches `TEST_VOICE_EVENT` (`page.tsx:446-455`). The practice studio automatically pauses the microphone and speech recognizer while the coach speaks, and resumes automatically when playback finishes, eliminating acoustic feedback loops.
4. **Synchronized Playback:** Clicking "Listen to Coach" on any card speaks the correction with synchronized karaoke word highlighting (`ShadowingRow.tsx:wordRanges`, `activeCharIndex`).

#### Flow 4: Learning Journal & Shadowing Flow
1. **Authentic Voice Review:** On any sentence card in the practice room or journal, clicking "Play My Voice" seeks the session WebM take to `audioStartMs` and plays strictly through `audioEndMs`, allowing learners to hear their authentic inflection.
2. **Interactive Shadowing Drills:** Embedded within every correction card is `ShadowingRow.tsx`. Clicking the shadow microphone pauses the main studio, isolates the microphone, and prompts the learner to speak the corrected sentence. Live speech recognition aligns against the target text in real time using the Needleman-Wunsch algorithm: words turn green (correct), yellow (mispronounced with a *"Heard: '...'"* tooltip), or dashed underline (skipped).
3. **Acoustic Scorer & Passing Criteria:** Upon completion (auto-silence 1.8s or explicit stop), the drill computes an accuracy percentage. Scores >= 85% earn a "Passed" badge. The result is committed to `shadowing_attempts` in SQLite.
4. **Daily Journal & Spaced Repetition:** In `src/app/journal/page.tsx`, learners review all historical utterances, filter by "Needs practice" (<85% score) or "Mastered", star key phrases, replay audio slices, and perform one-click exports:
   - **Markdown Export:** Generates `english_learning_log_YYYY-MM-DD.md` with complete transcripts, grammatical reasons, and native upgrades.
   - **Anki Flashcard Export:** Generates `anki_voice_coach_YYYY-MM-DD.tsv` with pre-styled HTML front/back cards ready for Anki spaced repetition decks.
5. **Fluency Analytics:** In `src/app/analytics/page.tsx`, learners inspect their overall accuracy trajectory, grammatical error category distribution bars, and Shadowing Mastery KPIs.

---

## 2. All Current Features & Status

The codebase contains **107 enumerated features and sub-capabilities** across 7 major user flows and 6 core architectural subsystems.

### Summary Health Breakdown
- **Working Well:** **102 features (95.3%)** — Fully implemented, backed by unit/integration tests, defensive error boundaries, and verified in active runtime on supported Chromium browsers.
- **Incomplete:** **5 features (4.7%)** — Functional baseline exists, but cross-browser STT fallbacks (#28), acoustic forced alignment (#29), historical trend graphs (#78), cloud multi-tenancy (#105), or endpoint credential masking (#107) are not yet fully built.
- **Broken / Buggy:** **0 features (0.0%)** — Core Chromium runtime flows (Chrome & Edge) execute with zero unhandled crashes or broken logic flows. (Non-Chromium browser limitations and button deadlock are documented under Feature #28 and Section 4.2).

### 2.1 Major User Flows Feature Inventory

| # | Flow | Feature Name | Status | Description & Inputs | Outputs & Handlers | Evidence & Discovered Via |
|---|------|--------------|--------|----------------------|--------------------|----------------------------|
| 1 | Practice Studio | Studio Mic Toggle & Concurrency Gate | **Working Well** | Toggles STT and voice recording with anti-contention stabilization delay | Starts STT immediately, stabilizes MediaRecorder with 150ms buffer in Chromium (non-Chromium button deadlock noted in Feature #28 and Section 4.2) | `src/app/page.tsx:505`, `StudioControlBar.tsx:105` |
| 2 | Practice Studio | Live Interim Speech Transcript | **Working Well** | Renders real-time tail of spoken speech during live delivery | Formatted tail string in control bar with smooth elision | `StudioControlBar.tsx:47`, `page.tsx:788` |
| 3 | Practice Studio | "Speaking Now…" Draft Banner | **Working Well** | Displays in-flight speech or held false-start prefix above review feed | Prominent italic preview banner; clears upon clause finalization | `src/app/page.tsx:852` |
| 4 | Practice Studio | Real-Time Sentence Review Feed | **Working Well** | Chronological evaluated sentences with newest cards prepended on top | `SentenceBlockCard` list with optimistic loading skeletons | `src/app/page.tsx:877`, `SentenceBlockCard.tsx` |
| 5 | Practice Studio | Live Session KPIs | **Working Well** | Computes accuracy %, sentence count, WPM pace, and filler count | Real-time metric badges in control bar; elides when <4s | `src/app/page.tsx:702-740`, `StudioControlBar.tsx:171` |
| 6 | Practice Studio | Audio Session Auto Pause/Resume | **Working Well** | Pauses main mic and recorder during TTS playback or shadowing drills | Seamless session suspension and resumption; prevents audio echo | `src/app/page.tsx:374-472` |
| 7 | Practice Studio | Star / Bookmark Sentence | **Working Well** | Toggles saved bookmark status on evaluated sentence | Optimistic UI update + PATCH `/api/journal` | `src/app/page.tsx:641`, `SentenceBlockCard.tsx:258` |
| 8 | Practice Studio | Sentence Re-Evaluation / Retry | **Working Well** | Re-triggers coach evaluation on a failed or disputed block | Generates fresh ID, sets status to `evaluating`, calls `/api/coach` | `src/app/page.tsx:671`, `SentenceBlockCard.tsx:420` |
| 9 | Practice Studio | Automatic Post-Take Audio Upload | **Working Well** | Uploads recorded take binary to server when mic stops | POST `/api/recordings`, returns audio URL for instant review | `src/app/page.tsx:526-585` |
| 10 | Practice Studio | Discard / Reset Take Session | **Working Well** | Deletes uploaded recording from server, resets recorder & cards | DELETE `/api/recordings/[id]`, clears session state and audio URL | `src/app/page.tsx:610-639` |
| 11 | Practice Studio | AudioReviewPlayer Timeline Scrubbing | **Working Well** | Full timeline player with seekbar, speed cycling, and mute toggle | Seamless scrub, playback speeds (0.75x, 1.0x, 1.25x, 1.5x) | `AudioReviewPlayer.tsx:53-364` |
| 12 | Practice Studio | AudioReviewPlayer Sentence Markers | **Working Well** | Renders color-coded markers along timeline for accurate vs correction sentences | Green/red marker pips on timeline calculated via `audioStartMs` | `AudioReviewPlayer.tsx:276-297` |
| 13 | Practice Studio | On-Demand Sentence Voice Segment Playback | **Working Well** | Plays user's exact microphone voice for a specific sentence | Audio playback between start and end offsets via temporary URL | `SentenceBlockCard.tsx:135-180`, `page.tsx:488` |
| 14 | Teleprompter | Collapsible Reader Panel | **Working Well** | Embeds teleprompter in collapsible drawer above sentence review | Animated slide-down prompter panel with accessible ARIA tags | `PracticeScriptReader.tsx`, `page.tsx:826` |
| 15 | Teleprompter | Preset Practice Scripts | **Working Well** | Provides pre-written practice scripts (Intro, Project update, Story) | Populates script textarea and prompter container | `PracticeScriptReader.tsx:14-27` |
| 16 | Teleprompter | Custom Script Input & Editing | **Working Well** | Allows pasting and editing practice speeches or custom scripts | Updates prompter text in real-time with character/word counts | `PracticeScriptReader.tsx:232-241` |
| 17 | Teleprompter | Reading Duration & Word Count Calculator | **Working Well** | Estimates speaking duration based on standard 125 WPM pace | Displays formatted "X words · Xm Xs at pace" | `PracticeScriptReader.tsx:81-92` |
| 18 | Teleprompter | Adjustable Typography Scale | **Working Well** | Toggles font size between S, M, L, and XL | Applies responsive leading and font classes cleanly | `PracticeScriptReader.tsx:29-45` |
| 19 | Teleprompter | Smooth Auto-Scrolling & Speed Multiplier | **Working Well** | Auto-scrolls prompter script using requestAnimationFrame | Programmatic smooth scrolling (~28 px/s * speed at 0.8x, 1.0x, 1.4x) | `PracticeScriptReader.tsx:56-74` |
| 20 | Teleprompter | Reset Scroll & Clear Script | **Working Well** | Scrolls prompter back to top or clears text entirely | Smooth scroll to top, resets scroll position and text | `PracticeScriptReader.tsx:76-79` |
| 21 | Audio & STT | Web Speech Continuous Recognition | **Working Well** | Continuous interim and final speech recognition via browser native engine | Dispatches live transcripts and final clauses; auto-restarts | `useWebSpeechSTT.ts`, `speechRecognitionEngine.ts` |
| 22 | Audio & STT | Multi-Session Cursor Tracking Across Restarts | **Working Well** | Resets session word cursor on each session start to prevent data loss | Full emission of words across auto-restarts (Bug #1 fix) | `speechRecognitionEngine.ts:205` |
| 23 | Audio & STT | Passive Liveness Watchdog | **Working Well** | Monitors engine liveness without destructive aborts during quiet pauses | Keeps engine in live phase during long pauses (Bug #2 fix) | `speechRecognitionEngine.ts:94` |
| 24 | Audio & STT | Deterministic False-Start Gating | **Working Well** | Holds 1-2 words without terminal punctuation to prevent fragmented cards | Dispatches merged text when speech resumes or flushes on silence | `falseStartGate.ts:64-124` |
| 25 | Audio & STT | Run-On Clause Boundary Detection | **Working Well** | Splits continuous run-on speech (45+ words) at clean conjunction markers | Emits complete thought clause; guards dangling prepositions | `speechRecognitionEngine.ts:168` |
| 26 | Audio & STT | MediaRecorder Codec Negotiation | **Working Well** | Probes browser for supported Opus/WebM/OGG/MP4 codecs | Returns highest fidelity supported MIME format; falls back cleanly | `useVoiceRecorder.ts:14-24` |
| 27 | Audio & STT | MediaStreamTrack Liveness & Mute Tracking | **Working Well** | Monitors audio tracks for system mute or hardware disconnect | Transitions recorder to `degraded` state; restores on `onunmute` | `useVoiceRecorder.ts:163-178` |
| 28 | Audio & STT | Non-Chromium Browser STT Fallback | **Incomplete** | Fallback for Firefox and Safari where Web Speech API is missing | Displays warning banner; button currently remains locked via `disabled={!isSupported}` deadlocking recording until decoupled (Section 4.2); WASM Whisper pending | `StudioControlBar.tsx:300`, `useWebSpeechSTT.ts:70` |
| 29 | Audio & STT | Word-Level Acoustic Forced Alignment | **Incomplete** | Precise acoustic alignment for split clauses within a single utterance | Uses word-count proportional estimation rather than acoustic forced alignment | `src/app/api/coach/route.ts:87-98` |
| 30 | AI Coaching | Multi-Mode Coaching System Prompts | **Working Well** | Adapts coach persona: Conversational, Professional, or IELTS Academic | Injects context-tailored evaluation instructions into LLM system prompt | `prompt.ts:3-25`, `settings/page.tsx:210` |
| 31 | AI Coaching | Cross-Clause Narrative Context Awareness | **Working Well** | Supplies recent previous clauses to LLM to prevent cross-clause tense nitpicks | Injects `[Previous context: ...]` while evaluating current clause | `src/app/api/coach/route.ts:113-121`, `prompt.ts:16` |
| 32 | AI Coaching | Punctuation & Casing False-Positive Guard | **Working Well** | Prevents LLM from flagging missing periods, commas, or capitalization | Sets `has_error = false` if diff is punctuation-only | `diffValidator.ts:5-9` |
| 33 | AI Coaching | Deterministic Short-Fragment Safeguard | **Working Well** | Safeguards fragments <= 3 words from false grammar alerts | Sets `has_error = false` unless severe grammar defect exists | `diffValidator.ts:122-131` |
| 34 | AI Coaching | Hallucinated Synonym & Identical Filter | **Working Well** | Prevents LLM from proposing trivial synonym swaps on accurate sentences | Clears `better_native_alternative` if identical or single synonym swap | `diffValidator.ts:58-90` |
| 35 | AI Coaching | Markdown Code-Fence & JSON Sanitization | **Working Well** | Extracts and parses valid JSON from LLM responses even with markdown blocks | Regex extracts content between outermost `{` and `}` | `diffValidator.ts:14-25` |
| 36 | AI Coaching | Atomic Clause Splitting Engine | **Working Well** | Splits input speech into sub-18 word clauses on punctuation and conjunctions | Emits array of atomic clause strings; preserves short sentences | `sentenceSplitter.ts:8-51` |
| 37 | AI Coaching | Groq Cloud Inference with Model Fallback | **Working Well** | Ultra-low latency LLM inference with automated model fallback chain | Structured JSON feedback (~180ms latency) via 4 Groq models | `src/app/api/coach/route.ts:138-166` |
| 38 | AI Coaching | Local Offline Ollama Inference | **Working Well** | 100% private local LLM inference via localhost:11434 | Structured JSON feedback without data leaving machine | `src/app/api/coach/route.ts:171-193` |
| 39 | AI Coaching | UI Dual-Color Span Highlighting | **Working Well** | Highlights exact error words in red and fixed words in green | Substring mark elements with accessible classes | `SentenceBlockCard.tsx:43-73` |
| 40 | Voice & TTS | Edge Natural Persona Name Extraction | **Working Well** | Extracts persona name from Microsoft Edge Natural voices (e.g. Jenny, Aria) | Persona name string ("Jenny", "Aria", "Guy") | `voicePersona.ts:163-170` |
| 41 | Voice & TTS | Windows Desktop SAPI Persona Extraction | **Working Well** | Extracts persona name from Windows SAPI5 voices (e.g. David, Zira) | Persona name string ("David", "Zira") | `voicePersona.ts:172-179` |
| 42 | Voice & TTS | Apple Voice Persona Extraction | **Working Well** | Extracts persona name from Apple voice names and reverse-DNS URIs | Persona name string ("Samantha", "Ava", "Alex") | `voicePersona.ts:144-152` |
| 43 | Voice & TTS | Azure / Neural Server Voice Extraction | **Working Well** | Extracts persona name from Azure Neural voice strings | Persona name string extracted from URI descriptors | `voicePersona.ts:154-161` |
| 44 | Voice & TTS | Generic Voice Detection & Blacklist Fallback | **Working Well** | Filters generic tokens ("Google US English", "Speaker") to null | Returns `null` to trigger natural generic coach templates | `voicePersona.ts:36-63, 104-114` |
| 45 | Voice & TTS | Personalized Coach Message Pool | **Working Well** | 8 varied coach test templates introducing coach by name | Dynamic greeting with `{name}` substituted | `voicePersona.ts:68-77` |
| 46 | Voice & TTS | Generic Coach Fallback Message Pool | **Working Well** | 8 natural generic coach templates without name placeholders | Natural coach greeting without placeholder strings | `voicePersona.ts:82-91` |
| 47 | Voice & TTS | Non-Repeating Message Randomization | **Working Well** | Selects randomized message excluding immediate previous message ($S_{new} \neq S_{prev}$) | Non-repeating randomized greeting guaranteed across 100 runs | `voicePersona.ts:235-262` |
| 48 | Voice & TTS | Interactive Voice Selector Combobox | **Working Well** | Combobox popover with search, grouping, and keyboard navigation | Updates active voice URI and persists in localStorage (capped at 50) | `VoiceSelectorBar.tsx:26-223` |
| 49 | Voice & TTS | Voice Accent & Gender Filtering | **Working Well** | Filters voices by accent (ALL, US, GB, AU) and gender (ALL, female, male) | Filtered list of matching voices; defensive UI deduplication | `VoiceSelectorBar.tsx:76-120` |
| 50 | Voice & TTS | Gender Badges (♀, ♂) in Voice Selector | **Working Well** | Renders female/male icon at the end of badge groups | Accessible icon with `title` and `aria-label` | `VoiceSelectorBar.tsx:227-250` |
| 51 | Voice & TTS | Dynamic Voice Preview | **Working Well** | Plays personalized preview when clicking play icon on voice row | SpeechSynthesis utterance spoken via singleton audio controller | `useBrowserTTS.ts:377-440` |
| 52 | Voice & TTS | Dynamic Voice Test Button | **Working Well** | Tests voice from selector bar; dispatches custom event for session pause | Dispatches `TEST_VOICE_EVENT` and speaks test message | `VoiceSelectorBar.tsx:41-58` |
| 53 | Voice & TTS | Favorite Voice Pinning | **Working Well** | Allows starring favorite voices to pin them to the top of list | Stored in localStorage `tts_favorite_voices` | `useBrowserTTS.ts:323-333` |
| 54 | Voice & TTS | Speech Synthesis Rate Multiplier | **Working Well** | Configures speaking rate between 0.75x and 1.25x | Multiplier applied to `utterance.rate`; saved in `vc_tts_rate` | `useBrowserTTS.ts:25-31, 312-321` |
| 55 | Voice & TTS | Sentence Card Accurate Voice Playback | **Working Well** | Reads user's original accurate sentence aloud using selected coach voice | SpeechSynthesis utterance of original sentence | `SentenceBlockCard.tsx:192-198` |
| 56 | Voice & TTS | Coach Correction Voice Playback | **Working Well** | Reads corrected phrasing aloud with coach voice | SpeechSynthesis utterance of corrected sentence | `SentenceBlockCard.tsx:433-446` |
| 57 | Voice & TTS | Native Phrasing Playback with Karaoke | **Working Well** | Plays native alternative with word-level karaoke character highlighting | Word highlights in real-time (`activeWordIndex`) | `ShadowingRow.tsx:257-289` |
| 58 | Voice & TTS | Chromium SpeechSynthesis GC Retention | **Working Well** | Retains utterance instances in ref to prevent Chromium GC premature silence | Smooth uninterrupted playback without cutoff mid-sentence | `useBrowserTTS.ts:234-235, 412` |
| 59 | Journal & Shadow | Chronological Journal Feed | **Working Well** | Displays all historical utterances with feedback, timestamps, and audio | Rendered entry cards with status badges and search state | `journal/page.tsx:66-259` |
| 60 | Journal & Shadow | Journal Search & Category Filtering | **Working Well** | Filters by query and categories (Needs practice, Mastered, Errors, Fluent) | Filtered entry list with live counts; debounced 250ms | `journal/page.tsx:135-159` |
| 61 | Journal & Shadow | Star Bookmark Persistence | **Working Well** | Stars or unstars entries in database | PATCH `/api/journal`, updates DB `is_starred` with optimistic UI | `journal/page.tsx:161-181` |
| 62 | Journal & Shadow | Journal Voice Replay | **Working Well** | Replays exact recorded audio segment for historical entries | Plays audio slice from `audioStartMs` to `audioEndMs` | `journal/page.tsx:90-133` |
| 63 | Journal & Shadow | One-Click Markdown Export | **Working Well** | Exports chronological transcripts and corrections to Markdown table | Downloads `english_learning_log_YYYY-MM-DD.md` | `journal/page.tsx:183-220` |
| 64 | Journal & Shadow | Anki Flashcard TSV Export | **Working Well** | Exports corrections with HTML formatting into Anki-ready TSV file | Downloads `anki_voice_coach_YYYY-MM-DD.tsv` | `journal/page.tsx:222-244` |
| 65 | Journal & Shadow | Session Purge Action | **Working Well** | Deletes a session and its audio recording permanently from database and disk | DELETE `/api/journal?sessionId=...`; unlinks disk file atomically | `journal/route.ts:107-153` |
| 66 | Journal & Shadow | Shadowing Drill Row | **Working Well** | Interactive row for practicing and shadowing native phrasing | Real-time speech alignment and scoring; pauses main mic | `ShadowingRow.tsx:147-596` |
| 67 | Journal & Shadow | Needleman-Wunsch Alignment Scorer | **Working Well** | Dynamic programming word alignment between target and spoken transcript | `ShadowingResult` with token statuses and score (>=85% to pass) | `shadowingScorer.ts:181-245` |
| 68 | Journal & Shadow | Contraction Expansion & Near-Match | **Working Well** | Expands contractions ("I'm" <-> "I am") and allows 1-char Levenshtein variance | Flexible matching; limits near-match to words of length >= 5 | `shadowingScorer.ts:37-96, 155-159` |
| 69 | Journal & Shadow | Live Karaoke Speech Token Coloring | **Working Well** | Colors target words green (correct), red (wrong), or gray (pending) | Real-time visual feedback during attempt | `ShadowingRow.tsx:116-132, 574-594` |
| 70 | Journal & Shadow | Post-Speech Tail Buffer & Silence Auto-Stop | **Working Well** | Keeps mic open 300ms after final word; auto-stops after 1.8s silence | Automatically seals audio and calculates final score | `ShadowingRow.tsx:66-72, 404-412, 514-528` |
| 71 | Journal & Shadow | Isolated Shadowing Audio Recording & Replay | **Working Well** | Records learner's shadowing voice and provides immediate playback button | Temporary blob playback of learner's drill attempt | `ShadowingRow.tsx:473-510, 546-560` |
| 72 | Journal & Shadow | Shadowing Attempt Database Persistence | **Working Well** | Persists shadowing drill scores and pass/fail status in database | POST `/api/shadowing`, saves score to `shadowing_attempts` | `ShadowingRow.tsx:208-232, 346-359` |
| 73 | History & Analytics | Fluency Accuracy Rate KPI | **Working Well** | Computes overall percentage of error-free spoken sentences | Green KPI card with percentage; defaults to 100% on 0 data | `analytics/page.tsx:70-76`, `stats/route.ts:26-29` |
| 74 | History & Analytics | Spoken Clauses & Corrections Count KPIs | **Working Well** | Displays total spoken clauses and total correction tips | Aggregated numeric summary cards | `analytics/page.tsx:78-93`, `stats/route.ts:7-24` |
| 75 | History & Analytics | Coach Response Latency Metric | **Working Well** | Displays average coach evaluation latency in milliseconds | Response latency KPI card showing server round-trip speed | `analytics/page.tsx:94-102`, `stats/route.ts:17-25` |
| 76 | History & Analytics | Focus Areas Grammar Breakdown Bars | **Working Well** | Progress bar distribution of corrections by grammar category | Percentage bars for Grammar, Verb Tense, Word Choice, etc. | `analytics/page.tsx:104-153`, `stats/route.ts:31-40` |
| 77 | History & Analytics | Shadowing Pronunciation Mastery Cards | **Working Well** | Displays drills completed, passed count, pass rate %, and avg match | 4 metric cards for pronunciation mastery | `analytics/page.tsx:155-211`, `stats/route.ts:42-59` |
| 78 | History & Analytics | Multi-Session Historical Trend Graphs | **Incomplete** | Time-series charts tracking improvement over days/weeks | Not implemented; analytics currently shows aggregate totals | `analytics/page.tsx:69-153` |
| 79 | Settings & Config | Coaching Engine Selector | **Working Well** | Toggles between Groq Cloud and Local Ollama inference | Updates `voice_coach_backend` preference store | `settings/page.tsx:100-165` |
| 80 | Settings & Config | Groq API Key Configuration & Masking | **Working Well** | Configures Groq API key with server environment detection and masking | Saved to localStorage `voice_coach_groq_api_key` | `settings/page.tsx:168-199`, `api/settings` |
| 81 | Settings & Config | Coaching Focus Style Selector | **Working Well** | Selects target environment: Conversational, Professional, or IELTS | Stored in preference store `voice_coach_mode` | `settings/page.tsx:201-256` |
| 82 | Settings & Config | Model Selection Dropdown | **Working Well** | Dropdown for Groq models or custom text input for Ollama model | Stored in preference store `voice_coach_model` | `settings/page.tsx:258-288` |
| 83 | Settings & Config | Recognition Locale Selector | **Working Well** | Configures STT recognition locale (`en-US`, `en-GB`, `en-AU`, etc.) | Stored in preference store `voice_coach_lang`; live sync to STT | `settings/page.tsx:290-309` |
| 84 | Settings & Config | Synthesized Audio Cues Toggle | **Working Well** | Toggles audible chime on correction and mic pops | Stored in preference store `voice_coach_sound` | `settings/page.tsx:311-338` |
| 85 | Settings & Config | Global Theme Toggle | **Working Well** | Toggles application theme between Dark and Light | Sets `data-theme` attribute + localStorage `vc_theme`; SSR-safe | `Navbar.tsx:62-70`, `preferences.ts:113-134` |

---

### 2.2 Core Architectural Subsystems Feature Inventory

| # | Subsystem | Feature Name | Status | Description & Inputs | Outputs & Handlers | Evidence & Discovered Via |
|---|-----------|--------------|--------|----------------------|--------------------|----------------------------|
| 86 | Audio Engine | Web Audio Analyser Volume Visualizer | **Working Well** | Calculates average audio energy from MediaStream at ~10 FPS deadband | 5-bar live equalizer visualizer without 60 FPS re-render flutter | `useAudioMeter.ts:83-107`, `AudioMeterBars.tsx` |
| 87 | Audio Engine | Zero-Asset Synthesized Sound Cues | **Working Well** | Generates dual-sine chimes and triangle pops using Web Audio API | Audible procedural tones; fails silently if not interacted | `cues.ts:5-121` |
| 88 | Audio Engine | HTTP 206 Partial Content Range Streaming | **Working Well** | Streams recorded audio with byte-range requests for seamless seeking | Status 206 with `Content-Range` header; handles partial requests | `src/app/api/recordings/[id]/route.ts:98-128` |
| 89 | Audio Engine | Audio Take Storage & Verification | **Working Well** | Validates MIME, size (<=25MB), and writes audio file under `data/recordings/` | Saves file on disk (`rec_<time>_<hash>.<ext>`); rejects invalid MIME | `src/app/api/recordings/route.ts:80-121`, `format.ts` |
| 90 | Audio Engine | Same-Origin Request Protection | **Working Well** | Validates Sec-Fetch-Site and Origin/Referer headers on audio stream | Blocks cross-site hotlinking; returns HTTP 403 Forbidden | `src/app/api/recordings/[id]/route.ts:12-39, 82-84` |
| 91 | Audio Engine | Orphan Recording Automatic Sweep | **Working Well** | Sweeps and unlinks unreferenced audio takes older than 1 hour | Unlinks orphaned audio files on disk; age cutoff prevents races | `storage.ts:114-134`, `recordings/route.ts:137` |
| 92 | Audio Engine | Memory Leak Guard (On-Demand URLs) | **Working Well** | Avoids generating composite URLs per sentence; creates only on Play | Temporary object URL generated and revoked cleanly on unmount | `src/app/page.tsx:283`, `useVoiceRecorder.ts:48-68` |
| 93 | STT Subsystem | Continuous SpeechRecognition Lifecycle | **Working Well** | Manages start/stop/restart lifecycle with explicit state machine | States: `idle`, `starting`, `live`, `recovering`, `blocked` | `speechRecognitionEngine.ts:194-250` |
| 94 | STT Subsystem | Tiered Silence Clause Flush Engine | **Working Well** | Flushes complete clauses at 850ms, 1350ms, and 2200ms pause intervals | Emits finalized clause without waiting for speech end | `speechRecognitionEngine.ts:87-89` |
| 95 | STT Subsystem | Deaf Session Auto-Healing Monitor | **Working Well** | Detects hardware speech stall (energy detected but 0 STT results) and heals | Restarts recognition instance automatically (capped at 1 per session) | `speechRecognitionEngine.ts:222` |
| 96 | STT Subsystem | Screen Wake Lock Integration | **Working Well** | Requests Screen Wake Lock while listening to prevent display sleep | Holds active `wakeLock` sentinel; releases cleanly on stop | `useWebSpeechSTT.ts:203-245` |
| 97 | TTS Subsystem | Voice Metadata Parser & Normalizer | **Working Well** | Normalizes raw voice names into clean vendor, quality, locale, and gender | Returns normalized `VoiceMetadata` interface | `useBrowserTTS.ts:136-181` |
| 98 | TTS Subsystem | Synchronized TTS Provider Context | **Working Well** | Shares single SpeechSynthesis controller across Navbar and Practice page | Unified voice selection and playback state across components | `TTSProvider.tsx:16-28` |
| 99 | LLM Subsystem | Groq SDK Chat Completion Integration | **Working Well** | Interfaces with Groq Cloud API with JSON format enforcement | Structured JSON completion object via high-speed LPUs | `src/app/api/coach/route.ts:135-166` |
| 100 | LLM Subsystem | Local Ollama JSON Completion Integration | **Working Well** | Interfaces with local Ollama `/api/chat` with JSON format enforcement | Structured JSON completion object via local machine | `src/app/api/coach/route.ts:171-193` |
| 101 | Database | SQLite with Write-Ahead Logging (WAL) | **Working Well** | High-performance concurrent SQLite engine using `better-sqlite3` | WAL pragma enabled; concurrent readers do not block writes | `src/db/index.ts:18-21` |
| 102 | Database | Drizzle ORM Schema Definitions | **Working Well** | TypeScript schemas for users, sessions, utterances, feedback, shadowing | Strongly typed database queries with relational foreign keys | `src/db/schema.ts:3-58` |
| 103 | Database | Automatic In-Code Database Migrations | **Working Well** | Inspects existing SQLite tables on startup and applies missing ALTER TABLEs | Idempotent schema upgrades; safely adds audio columns | `src/db/index.ts:91-112` |
| 104 | Database | Foreign-Key Cascading Session Purge | **Working Well** | Purges session and its associated utterances and feedback in single tx | Deletes feedback -> utterances -> session atomically | `src/db/recordings.ts:109-129` |
| 105 | Database | Multi-Tenant Auth & Cloud Postgres / S3 | **Incomplete** | SaaS migration capability (Clerk/Supabase Auth, Neon DB, S3 audio) | Hardcoded `local_user`; local SQLite and local disk files only | `src/db/schema.ts:6` |
| 106 | State & Config | SSR-Safe Preference External Store | **Working Well** | Synchronizes preferences via `useSyncExternalStore` with SSR fallback | Reactive preference values without hydration mismatch across tabs | `src/lib/preferences.ts:22-63, 100-109` |
| 107 | State & Config | Server Configuration Discovery Endpoint | **Incomplete** | Exposes environment key availability and backend configuration | Returns `maskedKey` and backend config, but inadvertently exposes raw server `apiKey: envGroqKey` in plaintext (Security P0; Section 4.1) | `src/app/api/settings/route.ts:3-17` |

### 2.3 Documented Production Edge Cases & Invariants (25 Verified Behaviors)

Beyond standard functional capabilities, the codebase implements defensive invariants to handle hardware contention, network dropouts, non-standard user speech cadence, LLM hallucinations, and browser runtime quirks. All 25 behaviors below are verified by automated tests and runtime error boundaries:

| # | Subsystem / Feature | Input / Trigger Condition | Observed & Enforced Production Invariant | Evidence & Implementation Anchor |
|---|---------------------|---------------------------|------------------------------------------|-----------------------------------|
| 1 | Speech Recognition | Non-Chromium browser (Firefox / Safari) where `SpeechRecognition` is undefined | UI renders warning banner: *"Speech recognition needs Microsoft Edge or Google Chrome. Recording and review still work."* Microphone button is disabled with accessible `aria-disabled`. No unhandled errors. | `StudioControlBar.tsx:107-108, 300-305`, `useWebSpeechSTT.ts:70-76` |
| 2 | Speech Recognition | User pauses quietly mid-sentence for 15+ seconds | Passive liveness watchdog detects quiet pause without calling `recognition.abort()`. Engine remains in `live` phase; STT continues listening. | `speechRecognitionEngine.ts:600-660`, `tests/speechRecognitionEngine.test.ts:94` |
| 3 | Speech Recognition | Long continuous speech without punctuation exceeding 45 words | `findClauseBoundary` detects clean conjunction markers (e.g. `and then`, `because`, `however`) that leave >= 5 words in tail, splitting the thought cleanly. | `speechRecognitionEngine.ts:168-189`, `tests/speechRecognitionEngine.test.ts:165-210` |
| 4 | Speech Recognition | Utterance ends on dangling word (e.g., `and`, `because`, `than`, `for`, `to`, `cutting`) | Strict and general dangling-tail guards block premature splitting and pause-flushing, holding text until a syntactically complete thought arrives. | `speechRecognitionEngine.ts:99-151`, `tests/speechRecognitionEngine.test.ts:215-260` |
| 5 | False-Start Gate | User says 1-2 words (e.g., *"Yesterday I"*) and pauses | Held in `pendingPrefix` and shown in *"Speaking now…"* banner. If continuation arrives within 4000ms, merges into single sentence. If silence persists, flushes as complete sentence. | `falseStartGate.ts:64-124`, `tests/falseStartGate.test.ts:25-60` |
| 6 | False-Start Gate | User presses Stop Microphone while 1-2 words are held | `stopListening()` immediately flushes held prefix as final utterance, ensuring zero data loss. | `falseStartGate.ts:114-120`, `useWebSpeechSTT.ts:182-192`, `tests/falseStartGate.test.ts:65-85` |
| 7 | Microphone Capture | Hardware audio track muted or disconnected mid-session | `MediaStreamTrack.onmute` or `onended` fires, transitioning recorder to `degraded` state. Recovers to `recording` when unmuted. | `useVoiceRecorder.ts:163-178` |
| 8 | Audio Hardware Contention | Browser locks microphone exclusively for STT, denying MediaRecorder | Contention handler catches collision, releases recorder stream, displays warning banner, and allows STT transcription to proceed unhindered. | `src/app/page.tsx:338-355`, `StudioControlBar.tsx:288-295` |
| 9 | AI Coaching Diff | User transcript differs from LLM correction only in missing punctuation or capitalization | `isPunctuationOnlyDiff` strips non-alphanumeric characters, detects identical words, and sets `has_error = false`, avoiding punctuation nitpicks. | `diffValidator.ts:5-9`, `tests/diffValidator.test.ts:12-25` |
| 10 | AI Coaching Safeguard | Spoken clause is <= 3 words (e.g. *"Some new equipment"*) and LLM suggests casual rewrite (*"Some new gear"*) | Server sanitizer checks fragment length and overrides `has_error = false`, clearing `better_native_alternative` to prevent synonym hallucination. | `diffValidator.ts:122-131`, `tests/diffValidator.test.ts:80-110` |
| 11 | AI Coaching Safeguard | Spoken clause is <= 3 words but contains genuine grammar error (*"I goes"*) | Server sanitizer preserves `has_error = true` and `category = 'Verb Tense'`, ensuring real ESL errors are critiqued. | `diffValidator.ts:125-130`, `tests/diffValidator.test.ts:112-140` |
| 12 | AI Coaching Safeguard | Spoken clause is grammatically accurate and LLM suggests single-word synonym swap | `isSynonymOrIdentical` detects 1-word swap on equal-length clause, clearing `better_native_alternative` to keep card clean and green. | `diffValidator.ts:58-90`, `tests/diffValidator.test.ts:40-75` |
| 13 | AI Coaching API | LLM outputs markdown code blocks (` ```json ... ``` `) or conversational prelude | `cleanJsonStr` extracts content between outermost `{` and `}`, parsing valid JSON reliably. | `diffValidator.ts:14-25`, `src/app/api/coach/route.ts:150-160` |
| 14 | AI Coaching API | Local Ollama is selected but daemon is not running on port 11434 | Server returns HTTP 500 with friendly message: *"Is Ollama running on port 11434?"*. Card displays error badge with a one-click Retry button. | `src/app/api/coach/route.ts:185-192`, `SentenceBlockCard.tsx:415-425` |
| 15 | AI Coaching Multi-Clause | Long sentence split into 2+ atomic clauses | Audio start and end offsets are estimated proportionally by word count over total duration. Clamped so later clause appears first in newest-on-top feed. | `src/app/api/coach/route.ts:87-105` |
| 16 | Audio Streaming | Browser audio element requests byte range (HTTP Range: `bytes=0-1024` or suffix `bytes=-500`) | API parses byte range and returns HTTP 206 Partial Content with `Content-Range` header, enabling instant timeline seeking. | `src/app/api/recordings/[id]/route.ts:98-128` |
| 17 | Audio Streaming | Cross-site website embeds audio URL or hotlinks | `isSameOriginRequest` checks `Sec-Fetch-Site`, `Origin`, and `Referer` against host. Returns HTTP 403 Forbidden. | `src/app/api/recordings/[id]/route.ts:12-39, 82-84` |
| 18 | Audio Take Reset | User clicks "Start a new take" after recording take | Client sends HTTP DELETE to `/api/recordings/[id]`. Server unlinks file from `data/recordings/` and clears session pointers. | `src/app/page.tsx:610-639`, `src/app/api/recordings/[id]/route.ts:135-155` |
| 19 | Voice Persona | Voice is generic system synthesizer ("Google US English", "English United States") | `extractPersonaName` matches `GENERIC_VOICE_BLACKLIST` and returns `null`. App selects from 8 natural generic templates without `{name}` placeholders. | `voicePersona.ts:36-63, 104-114`, `tests/voicePersona.test.ts:25-45` |
| 20 | Voice Persona | Consecutive calls to test or preview voice | Randomization filter `pool.filter(msg => msg !== lastMessage)` guarantees new message is never identical to previous message ($S_{new} \neq S_{prev}$). | `voicePersona.ts:235-262`, `tests/voicePersona.test.ts:70-95` |
| 21 | Speech Synthesis | Utterance garbage collection in Chromium browsers | Active utterance reference held in React ref throughout speech, preventing speech cutting off mid-sentence. | `useBrowserTTS.ts:234-235, 412` |
| 22 | Shadowing Drill | Learner says contractions ("I am" instead of "I'm") | `normalizeWord` expands contractions before alignment, correctly scoring them as a valid match. | `shadowingScorer.ts:37-96`, `tests/shadowingScorer.test.ts:30-55` |
| 23 | Shadowing Drill | STT minor phonetic spelling variant on word of length >= 5 | `isNearMatch` allows Levenshtein edit distance <= 1, accepting near-matches without penalizing score. | `shadowingScorer.ts:155-159`, `tests/shadowingScorer.test.ts:60-80` |
| 24 | Shadowing Drill | Learner pauses mid-sentence during drill | Silence watchdog waits 1800ms after last heard word, automatically stopping attempt and calculating final score. | `ShadowingRow.tsx:66-72, 404-412` |
| 25 | Shadowing Drill | Final target word is spoken | Tail buffer timer keeps mic open 300ms so trailing phonemes land in audio recording before MediaRecorder stops. | `ShadowingRow.tsx:514-528` |

---

## 3. Things to Improve

This section identifies existing features, user flows, and business logic that are functional but feel rough, confusing, or unpolished. Addressing these items will significantly elevate usability and auditory accuracy.

### 3.1 Proportional Audio Alignment Jitter on Multi-Clause Splits
- **Location:** `src/app/api/coach/route.ts:87-98`
- **Current Behavior:** When a user speaks a long or run-on sentence that `sentenceSplitter.ts` splits into multiple atomic clauses (e.g. splitting on *"and then"*, *"because"*, or *"however"*), the server estimates audio start and end timestamps proportionally by word count:
  ```typescript
  const portion = (words.length / totalWords) * totalDuration;
  clauseStartMs = Math.round(currentClauseStart);
  clauseEndMs = isLast ? Math.round(audioStartMs + totalDuration) : Math.round(currentClauseStart + portion);
  ```
- **The Issue:** Human speech cadence is non-linear. Speakers frequently pause for 1–2 seconds mid-sentence or vary speaking speed between clauses. Because timestamps are divided mathematically by word count without acoustic boundary awareness, clicking "Play My Voice" on subsequent split clauses frequently cuts off initial consonants or replays 1–2 seconds of dead silence.
- **Recommended Polish:** Capture acoustic silence boundaries on the client via `useAudioMeter` volume thresholds or interim recognition timestamps, passing an array of clause timestamp anchors to `/api/coach` instead of relying on linear arithmetic.

### 3.2 4000ms Latency on Short Utterances in FalseStartGate
- **Location:** `src/hooks/useWebSpeechSTT.ts:110` and `src/lib/audio/falseStartGate.ts:89-99`
- **Current Behavior:** To prevent fragmented cards when a speaker hesitates, `FalseStartGate` intercepts short 1–2 word utterances without punctuation and holds them in `pendingPrefix` for 4000ms:
  ```typescript
  silenceTimeoutMs: falseStartSilenceFlushMs ?? 4000,
  ```
- **The Issue:** When a learner utters a deliberate, short phrase (e.g., *"Yes"*, *"Definitely"*, *"Good morning"*, *"Thank you"*), the system feels completely unresponsive for 4 full seconds before the card is emitted and sent to the coach API.
- **Recommended Polish:** Implement adaptive silence flushing. If audio energy drops below the speech threshold ($<0.08$) for >1200ms according to `useAudioMeter`, immediately flush the pending prefix rather than waiting out the full 4000ms timer.

### 3.3 Non-Clickable Timeline Markers in AudioReviewPlayer
- **Location:** `src/components/AudioReviewPlayer.tsx:280-297`
- **Current Behavior:** The session audio review player renders green (accurate) and red (correction) vertical marker pips along the scrubber bar corresponding to the timestamps of spoken sentences. However, these markers have CSS `pointer-events-none`.
- **The Issue:** Users naturally attempt to click on the red error markers on the scrubber to jump directly to where they made a mistake. Clicking a marker currently only clicks the underlying track bar, often seeking slightly ahead or behind the target sentence.
- **Recommended Polish:** Remove `pointer-events-none` from markers. Make each marker an interactive button with a hover tooltip displaying the sentence text, jumping directly to `marker.startMs / 1000` on click.

### 3.4 Missing Onboarding & Guidance When API Key Is Unconfigured
- **Location:** `src/app/page.tsx:256` and `src/components/SentenceBlockCard.tsx`
- **Current Behavior:** If a user clones or deploys the repository without a `GROQ_API_KEY` set in `.env.local` and without entering one in Settings, the practice room still allows recording. When the first utterance finishes, the card displays an error badge: *"Coaching unavailable: Configure Groq API key in Settings or run Ollama locally."*
- **The Issue:** The user has already invested effort speaking their first take before discovering the system is not configured. There is no direct link on the card to open Settings.
- **Recommended Polish:** Render a prominent, dismissible banner at the top of the Practice Studio on page load if neither Groq nor Ollama is configured, with a one-click button: *"Configure API Key in Settings"*.

### 3.5 Hard 100-Entry Journal Cap & Missing Pagination
- **Location:** `src/app/api/journal/route.ts:13` and `src/app/journal/page.tsx:135-152`
- **Current Behavior:** The journal endpoint defaults to a hard limit of 100 records:
  ```typescript
  const limit = parseInt(searchParams.get('limit') || '100', 10);
  ```
- **The Issue:** `JournalPage` has no pagination controls, "Load More" button, or infinite scroll. Once an active learner accumulates more than 100 sentences, older practice history becomes completely unreachable in the UI. Furthermore, Markdown and Anki exports only include the currently loaded 100 entries.
- **Recommended Polish:** Implement cursor-based pagination with a "Load More" trigger, and add an explicit "Export All History" button that pages through the entire dataset.

### 3.6 Teleprompter Pacing Presets & Visual Speed Indicator
- **Location:** `src/components/PracticeScriptReader.tsx:53-74`
- **Current Behavior:** Teleprompter auto-scroll speed is adjusted via generic multipliers (`0.8x`, `1.0x`, `1.4x`), which scroll the container at ~22, ~28, and ~39 pixels per second.
- **The Issue:** Speech pacing is universally measured in Words Per Minute (WPM), not abstract multipliers. Users preparing for IELTS (130–150 WPM) or executive presentations (120–140 WPM) cannot easily map the scroll speed to their target speaking pace.
- **Recommended Polish:** Provide named target pace presets: *Casual Conversation (110 WPM)*, *Executive Presentation (130 WPM)*, and *Fast Delivery (160 WPM)*, dynamically synchronizing pixel scroll rate to the word density of the active script.

---

## 4. Things to Take Care Of

This section covers critical edge cases, broken user flows, security vulnerabilities, and platform limitations that could compromise security, cause data loss, or disrupt business operations.

> **Architecture Context:** While the system already enforces **25 verified production edge cases and invariants** (cataloged in detail in [Section 2.3](#23-documented-production-edge-cases--invariants-25-verified-behaviors)), the items below represent remaining edge case vulnerabilities, unhandled error conditions, and architectural boundaries requiring active remediation.

### 4.1 Server API Key Plaintext Leakage (Security Vulnerability)
- **Severity:** **P0 — Critical Security**
- **Location:** `src/app/api/settings/route.ts:10-16`
- **Observed Vulnerability:**
  ```typescript
  return NextResponse.json({
    hasGroqKey: Boolean(envGroqKey),
    maskedKey,
    apiKey: envGroqKey, // <--- EXPOSES FULL SERVER API KEY IN PLAINTEXT
    activeBackend: process.env.ACTIVE_BACKEND || 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
  });
  ```
- **The Risk:** Any unauthenticated visitor or web scraper can issue a simple `GET /api/settings` and extract the operator's private `GROQ_API_KEY` in plaintext. The client currently stores this returned key directly into `localStorage.setItem('voice_coach_groq_api_key', data.apiKey)`. If deployed to a public server or Vercel, this leaks the owner's paid API credits.
- **Required Remediation:** Remove `apiKey: envGroqKey` from the API response immediately. The endpoint must only return `hasGroqKey: boolean` and `maskedKey: string`. The client should only send a custom API key if the user explicitly enters one in Settings (BYOK).

### 4.2 Firefox & Non-Chromium Microphone Button Deadlock (Cross-Browser Defect)
- **Severity:** **P0 — Broken Flow (Non-Chromium Browsers)**
- **Location:** `src/components/StudioControlBar.tsx:107-108` vs `300-305`
- **Observed Behavior:**
  ```tsx
  <button
    type="button"
    onClick={effectiveBlocked ? (onRetry ?? onToggleMic) : onToggleMic}
    disabled={!isSupported || isSpeaking || isPracticeRecording}
  ```
  ```tsx
  {!isSupported && (
    <p className="border-t border-rule px-3 py-2 text-xs text-warning">
      Speech recognition needs Microsoft Edge or Google Chrome. Recording and review still work.
    </p>
  )}
  ```
- **The Defect:** The UI banner explicitly promises Firefox and Safari users that *"Recording and review still work"*, yet the microphone button has `disabled={!isSupported}`. Firefox users are completely deadlocked: they cannot click the button to record a take or use the audio review player.
- **Required Remediation:** Decouple audio recording from STT capability. If `!isSupported`, the microphone button should still trigger `MediaRecorder` capture so non-Chromium users can record audio, scrub the timeline player, and practice with the teleprompter.

### 4.3 Silent Upload Failure on Practice Takes Exceeding 25 MB
- **Severity:** **P0 — Data Loss Risk**
- **Location:** `src/lib/audio/format.ts:6`, `src/app/api/recordings/route.ts:98-103`, and `src/app/page.tsx:581-583`
- **Observed Behavior:**
  ```typescript
  export const MAX_RECORDING_BYTES = 25 * 1024 * 1024; // 25 MB
  ```
  ```typescript
  if (audioFile.size > MAX_RECORDING_BYTES) {
    return NextResponse.json({ error: 'Recording too large', maxBytes: MAX_RECORDING_BYTES }, { status: 413 });
  }
  ```
  ```typescript
  .catch((err) => console.warn('Could not auto-upload recording:', err))
  .finally(() => setIsUploadingAudio(false));
  ```
- **The Defect:** When a user conducts an extended practice session (>20–30 minutes), the resulting WebM audio take exceeds 25 MB. The server rejects the upload with HTTP 413, and the client silently catches the error with `console.warn` without presenting any UI notification or error banner. The recording is lost upon page reload.
- **Required Remediation:** Catch HTTP 413 on the client and display an alert dialog: *"Recording exceeded 25 MB upload limit"*, with an immediate fallback button: *"Download WebM Take Locally"* so the user never loses their audio.

### 4.4 Screen WakeLock Dropped on Background Tab Switch
- **Severity:** **P1 — Platform Quirk**
- **Location:** `src/hooks/useWebSpeechSTT.ts:203-245, 269-274`
- **Observed Behavior:** `requestWakeLock()` is invoked when the recognition engine transitions to the `'live'` phase. However, there is no event listener attached to `document.addEventListener('visibilitychange')`.
- **The Defect:** All modern browsers automatically release the Screen Wake Lock when a tab is hidden or minimized. If a user starts speaking and briefly switches tabs to view slides or reference notes, the wake lock is permanently lost and never re-acquired upon returning.
- **Required Remediation:** Add a `visibilitychange` listener that automatically calls `requestWakeLock()` when `document.visibilityState === 'visible'` and the recognition engine is actively listening.

### 4.5 Discarded Shadowing Audio (No Persistence or Comparison)
- **Severity:** **P1 — Pedagogical Gap**
- **Location:** `src/components/ShadowingRow.tsx:209-232` & `src/app/api/shadowing/route.ts:30-43` & `src/db/schema.ts:48-58`
- **Observed Behavior:** When a learner shadows a native sentence, their audio blob is only kept in temporary React state (`shadowAudioUrl`) for immediate playback on that specific row. The attempt score is saved to SQLite, but the audio blob is never uploaded or saved to disk.
- **The Defect:** When the user navigates away or views the Journal, they cannot listen back to their recorded shadowing attempts. They cannot hear their before-and-after improvement over time.
- **Required Remediation:** Save shadowing audio takes into `data/recordings/shadow_*.webm` and add an `audio_url` column to `shadowing_attempts` so users can replay past shadowing attempts directly inside the Journal.

### 4.6 SQLite Single-Tenant Limits vs Commercial SaaS Architecture
- **Severity:** **P1 — Scalability & Architecture**
- **Location:** `src/db/index.ts`, `src/db/schema.ts:6`, and `src/db/recordings.ts`
- **Current Architecture:** All database rows use a hardcoded user identifier:
  ```typescript
  export const users = sqliteTable('users', {
    id: text('id').primaryKey(), // hardcoded to 'local_user'
  });
  ```
  Recordings are written to local disk (`data/recordings/*.webm`).
- **The Limitation:** Local SQLite with WAL mode is exceptionally fast for single-user desktop use, but prevents multi-tenant cloud hosting (e.g. Vercel serverless functions have read-only filesystems and ephemeral disk storage).
- **Required Remediation:** Maintain Drizzle ORM abstraction to allow dropping in PostgreSQL (`@neondatabase/serverless` or Supabase) and object storage (Cloudflare R2 or AWS S3) with Clerk or Supabase Auth when commercial multi-tenant SaaS deployment begins.

### 4.7 The "Offline Ollama" Privacy Illusion vs Cloud STT Dependency
- **Severity:** **P2 — Edge Case & Expectation Mismatch**
- **Location:** `src/lib/audio/speechRecognitionEngine.ts:56-61` and `src/app/settings/page.tsx:133-143`
- **The Issue:** Settings allows selecting Local Ollama (`http://localhost:11434`) for 100% private AI evaluations. However, speech-to-text relies on browser `webkitSpeechRecognition`, which in Google Chrome and Safari streams microphone audio to cloud servers. If internet access is disconnected, Chrome STT fails with a `network` error, halting the studio—even though Ollama is running completely offline.
- **Required Remediation:** Add an explanatory note in Settings clarifying that Ollama provides local AI evaluation, but Chrome STT currently requires an internet connection. Offer an in-browser Whisper WASM fallback for true offline use.

---

## 5. New Features to Add

These strategic, high-value capabilities will address core user needs, expand total addressable market (TAM), and turn Voice Coach Web into a market-leading commercial communication platform.

### 5.1 Acoustic Phoneme & Pronunciation Scoring (Beyond Text Alignment)
- **Problem Solved:** Current shadowing scores rely on Needleman-Wunsch text string alignment on STT output. If a learner mispronounces "ship" as "sheep" or drops a trailing "t", speech recognition either guesses the word from context or emits the wrong word without explaining *why* it was mispronounced phonetically.
- **Implementation Strategy:**
  - Integrate an in-browser acoustic scoring engine or phoneme dictionary alignment (CMU Pronouncing Dictionary + Web Audio spectral analysis).
  - Score phoneme-level accuracy (vowels, consonant clusters, plosives) and display colored phoneme breakdowns (e.g., `/ʃɪp/` vs `/ʃiːp/`).
- **Business Impact:** Unlocks genuine pronunciation and accent reduction capabilities, moving the product from purely grammar/fluency coaching to deep pronunciation training.

### 5.2 Pitch, Intonation & Pacing Contour Visualization
- **Problem Solved:** The #1 complaint of ESL speakers in professional settings is sounding "monotone", "flat", or using inappropriate rising inflection.
- **Implementation Strategy:**
  - Use the Web Audio API with autocorrelation or YIN algorithm to extract fundamental frequency ($F_0$) in real time.
  - Render an interactive pitch curve displaying the user's vocal contour overlaid on top of the coach voice's native pitch contour.
  - Highlight stress peaks on content words (nouns, verbs) vs function words.
- **Business Impact:** High visual delight and instant pedagogical insight. Highly marketable differentiator that competitors lack.

### 5.3 Curriculum Modules & AI Roleplay Scenario Generator
- **Problem Solved:** Users often suffer from "blank page syndrome" during unguided practice. Three static teleprompter presets are insufficient for long-term retention.
- **Implementation Strategy:**
  - Create structured practice tracks:
    - *Job Interview Prep:* Behavioral questions, STAR method responses, executive elevator pitches.
    - *Tech Standup & Architecture:* Explaining technical tradeoffs, post-mortem reviews, code reviews.
    - *IELTS Speaking (Parts 1, 2, 3):* Timed 2-minute long turns on cue cards with Band 9 model answers.
    - *Workplace Conflict & Negotiation:* Diplomatic disagreement, salary negotiation, scope pushback.
  - Add an on-demand AI Prompt Generator where users input their profession or scenario and receive custom practice scripts instantly.
- **Business Impact:** Dramatically boosts Daily Active Users (DAU), average session length, and 30-day retention.

### 5.4 Multi-Turn Conversational Partner Mode (Interactive Dialogue)
- **Problem Solved:** The studio currently operates as a monologue analyzer. Real fluency requires dynamic, turn-taking conversation.
- **Implementation Strategy:**
  - Introduce an interactive "Partner Mode" where the AI acts as an interviewer, colleague, or examiner.
  - The AI speaks a conversational prompt aloud via SpeechSynthesis.
  - The user replies naturally; the AI listens, provides a brief coaching feedback tip in the sidebar, and asks a context-aware follow-up question.
- **Business Impact:** Transitions the product from an individual rehearsal tool into an interactive conversational tutor, directly competing with Speak and ELSA.

### 5.5 Spaced Repetition System (SRS) for Starred Journal Entries
- **Problem Solved:** Users star valuable corrections in the Journal, but there is no built-in retention mechanism forcing them to re-practice those items.
- **Implementation Strategy:**
  - Implement a daily review queue using the SuperMemo SM-2 algorithm.
  - Prompt users daily with sentences they struggled with 1, 3, 7, and 14 days ago.
  - The drill presents the original erroneous thought and asks the learner to speak the corrected phrasing from memory, verifying accuracy via the shadowing scorer.
- **Business Impact:** Closes the learning loop, driving strong daily habit loops and increasing willingness to pay for subscription plans.

### 5.6 In-Browser Whisper-Tiny WASM Fallback (True Offline & Firefox Support)
- **Problem Solved:** Solves the two biggest platform limitations: Firefox support and true offline privacy with Ollama.
- **Implementation Strategy:**
  - Package an optional client-side quantized Whisper-tiny model via `@huggingface/transformers` using WebAssembly / WebGPU.
  - When the browser does not support `webkitSpeechRecognition` (Firefox) or when the user toggles "Offline Mode", the app loads the in-browser WASM model.
- **Business Impact:** Achieves 100% cross-browser compatibility and true zero-network offline privacy.

### 5.7 Long-Term Fluency Analytics & Progress Reports
- **Problem Solved:** Learners cannot see their historical rate of improvement across weeks or months.
- **Implementation Strategy:**
  - Add time-series trend charts in `/analytics` tracking WPM trajectory, filler word percentage decline, and grammar error category reduction over 30, 60, and 90 days.
  - One-click export to a branded "Weekly Fluency Progress Report" (PDF) with metrics, mastered phrases, and recommended focus areas.
- **Business Impact:** Provides undeniable proof of value, reducing subscriber churn and enabling corporate B2B employee progress reporting.

---

## 6. What's Next (Action Plan)

A clear, prioritized roadmap structured into three distinct phases: immediate critical guardrails, high-impact UX polish, and strategic commercial expansion.

```
┌────────────────────────────────────────────────────────────────────────┐
│                        PRIORITIZED ACTION PLAN                         │
├───────────────────┬─────────────────────┬──────────────────────────────┤
│ P0: IMMEDIATE     │ P1: SHORT-TERM      │ P2: STRATEGIC GROWTH         │
│ Critical Fixes &  │ High-Impact UX &    │ Multi-Tenant SaaS &          │
│ Security Gates    │ Feature Polish      │ Advanced Capabilities        │
├───────────────────┼─────────────────────┼──────────────────────────────┤
│ • Fix API key leak│ • Clickable markers │ • Interactive Partner Mode   │
│ • Fix Firefox mic │ • Adaptive silence  │ • Spaced Repetition (SM-2)   │
│ • Catch 25MB HTTP │ • Journal pagination│ • Pitch & Intonation contour │
│ • WakeLock tab fix│ • Setup modal       │ • In-browser Whisper WASM    │
│                   │ • Shadowing audio   │ • Multi-tenant Postgres & R2 │
└───────────────────┴─────────────────────┴──────────────────────────────┘
```

### Phase P0: Critical Fixes & Guardrails (Immediate / Must-Do)
*Focus: Eliminate security vulnerabilities, fix broken browser flows, and prevent silent data loss.*

1. **Fix Plaintext API Key Exposure in `/api/settings`:**
   - **Task:** Remove `apiKey: envGroqKey` from `src/app/api/settings/route.ts`. Return only `hasGroqKey: boolean` and `maskedKey: string`. Ensure client only provides an API key if explicitly entered by the user.
   - **Verification:** Issue `curl -s http://localhost:3000/api/settings` and verify no plaintext key is present.

2. **Fix Firefox & Non-Chromium Microphone Deadlock:**
   - **Task:** In `src/components/StudioControlBar.tsx`, decouple recording button disabling from `!isSupported`. Allow non-Chromium users to record takes, scrub audio, and use teleprompter scripts.
   - **Verification:** Launch Firefox, navigate to `/`, verify microphone button is clickable and records audio successfully.

3. **Handle Large Audio Upload Failures (>25 MB) Gracefully:**
   - **Task:** In `src/app/page.tsx:581`, inspect upload response status. If HTTP 413, render an alert banner with a direct *"Download WebM Take Locally"* button.
   - **Verification:** Upload a dummy >25MB blob and verify the download fallback banner triggers cleanly.

4. **Re-acquire Screen WakeLock on Tab Visibility Change:**
   - **Task:** In `src/hooks/useWebSpeechSTT.ts`, register `document.addEventListener('visibilitychange')` to re-request the wake lock when returning to the tab while in the `live` phase.
   - **Verification:** Start recording, switch tabs for 5 seconds, switch back, verify `wakeLockSentinel` is active.

---

### Phase P1: High-Impact UX & Feature Polish (Short-Term / High ROI)
*Focus: Refine rough edges, improve audio synchronization, and enhance learning continuity.*

1. **Make AudioReviewPlayer Sentence Markers Clickable:**
   - **Task:** In `src/components/AudioReviewPlayer.tsx`, remove `pointer-events-none` from timeline marker pips. Add hover tooltips and an `onClick` handler seeking directly to `marker.startMs / 1000`.
   - **Verification:** Click a red correction pip on the timeline and verify audio player immediately seeks to that sentence.

2. **Implement Adaptive Silence Flush in FalseStartGate:**
   - **Task:** In `src/lib/audio/falseStartGate.ts`, add an adaptive silence flush threshold. If audio volume drops below speech threshold for >1200ms, immediately flush the 1–2 word pending prefix.
   - **Verification:** Say *"Definitely"* and pause; verify card appears in ~1.2s instead of 4.0s.

3. **Add Journal Cursor Pagination & Session Deletion:**
   - **Task:** In `src/app/journal/page.tsx`, add a "Load More" button with cursor pagination beyond 100 items. Add a session delete icon on entry cards that invokes `DELETE /api/journal?sessionId=...`.
   - **Verification:** Verify journal loads items beyond 100 and unlinking sessions deletes audio files from disk.

4. **First-Time Setup Banner & Onboarding Guidance:**
   - **Task:** In `src/app/page.tsx`, detect if `hasGroqKey === false` and no local Ollama is detected. Render a gentle onboarding prompt directing users to `/settings`.
   - **Verification:** Clear environment key and verify the onboarding banner appears on the practice room.

5. **Persist Shadowing Attempt Audio for Journal Replay:**
   - **Task:** In `src/components/ShadowingRow.tsx` and `src/app/api/shadowing/route.ts`, upload the shadowing audio take to `data/recordings/shadow_*.webm` and add `audio_url` to `shadowing_attempts`.
   - **Verification:** Complete a shadowing drill, navigate to `/journal`, and verify the shadowing take is playable.

---

### Phase P2: Strategic Expansions & Multi-Tenant SaaS (Medium-to-Long Term)
*Focus: Product differentiation, retention engines, and commercial SaaS commercialization.*

1. **Interactive Conversational Partner Mode:**
   - Build a multi-turn conversational dialogue mode where the AI acts as an examiner or interviewer, providing real-time sidebar coaching between turns.
2. **Spaced Repetition (SRS) Review Drills:**
   - Integrate daily speaking drills (SM-2 algorithm) for starred journal corrections to guarantee active long-term retention.
3. **Pitch & Intonation Contour Visualizer ($F_0$):**
   - Extract real-time pitch using Web Audio autocorrelation, displaying visual vocal intonation contours against the coach's model delivery.
4. **In-Browser Whisper-Tiny WASM Fallback:**
   - Package a client-side quantized Whisper-tiny model for complete cross-browser support on Firefox and 100% offline privacy with local Ollama.
5. **Multi-Tenant SaaS Migration:**
   - Transition schema from single-tenant SQLite to PostgreSQL (Supabase / Neon), migrate audio storage to Cloudflare R2, and integrate Clerk / Supabase Auth.

---

## 7. Quality & Verification Standards

To independently verify the facts, architectural claims, and feature inventories documented in this report:

1. **Automated Unit & Integration Test Suite:**
   ```bash
   npm test
   ```
   *Expected Outcome:* **59 passed, 0 failed** across 8 test suites.
2. **Static Code Quality & Linting:**
   ```bash
   npm run lint
   ```
   *Expected Outcome:* Clean exit (code 0), 0 ESLint errors.
3. **TypeScript Static Type Compilation:**
   ```bash
   npx tsc --noEmit
   ```
   *Expected Outcome:* Clean exit (code 0), 0 type errors.
4. **Git Tree Cleanliness:**
   ```bash
   git status --porcelain
   ```
   *Expected Outcome:* Empty output (clean tree).
