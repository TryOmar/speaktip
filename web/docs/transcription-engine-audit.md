# Transcription Engine Audit — Listenify vs. Voice Coach

**Date:** 2026-11-05
**Scope:** `D:\Projects\Products\listenify-ecosystem` (reference) vs. `D:\Projects\Personal\voice-coach-web` (current)
**Status:** Investigation only. No implementation changes made.

---

## 0. Executive summary

The two projects use the **same underlying engine**: the browser Web Speech API
(`window.SpeechRecognition || window.webkitSpeechRecognition`), with
`continuous = true` and `interimResults = true`. There is no custom WebSocket,
no Whisper/Deepgram stream, no AudioWorklet, and no VAD in either project.

The reliability gap is therefore **not** the STT engine. It is the lifecycle
code around it. Listenify is stable because its lifecycle is dramatically
*simpler* than ours, and because one critical state cursor is scoped correctly.
Our transcriber has four compounding defects:

1. **A per-session word cursor (`emittedWordCountRef`) is never reset when the
   browser starts a new recognition session.** After any automatic restart, the
   hook believes it has already consumed N words of a brand-new result list and
   silently drops everything until the new session exceeds N words. This single
   bug produces both reported symptoms: the transcript appears to die, and the
   red mic stays on. It degrades monotonically over a long session.
2. **A 5-second watchdog actively calls `abort()` on a live recognizer after
   15 seconds without a result**, forcing a restart during every normal thinking
   pause. It is a self-inflicted auto-stop, and it guarantees bug #1 fires.
3. **The UI's red indicator is bound to intent (`isListening`), not liveness.**
   `scheduleRestart()` sets `isListening = true` before any start succeeds, and
   `isEngineActiveRef` — the only real engine signal — is never exposed to the
   UI. `network` and `audio-capture` errors are swallowed without changing any
   state.
4. **Words are only committed on `hasNewFinal`, and interim words are rendered
   in a single truncated status line.** The clause-flush machinery that was
   designed to fix this (`SILENCE_FLUSH_MS`, `findClauseBoundary`) is dead code.
   On top of that, `onresult` rescans the entire session on every partial event,
   while the page re-renders at 60 fps from the audio meter — so the main thread
   is saturated exactly when the user is speaking.

Listenify has **none** of the mechanisms the brief assumed: no heartbeat, no
wake lock, no VAD, no reconnection backoff, no watchdog, no instance recreation,
no `MediaRecorder`, no `AudioContext`, and no `getUserMedia` in the transcription
path. Its "magic" is subtractive: one recognition instance, one unconditional
restart on `onend`, and a transcript string that includes interim words and is
rendered immediately.

**The fix is mostly deletion and scoping, not a rewrite.** P0 is a one-line
semantic fix (reset the per-session cursor on `onstart`) plus removing the
15-second abort watchdog.

---

## 1. Architecture comparison

| Dimension | Listenify | Voice Coach (current) | Consequence |
|---|---|---|---|
| **Mic acquisition for STT** | Web Speech API only. Browser owns capture. No `getUserMedia`. | Web Speech API + `getUserMedia` → `MediaRecorder` + `AudioContext` analyser on the same stream. Two/three consumers of the device. | Device contention can cause `audio-capture`; our onerror ignores it. |
| **STT transport** | Browser-managed Web Speech service (Chrome/Edge). | Identical. | Not the differentiator. |
| **Recognition instance lifecycle** | Created **once** per mount / language change (`TranscriptPanel.tsx:250-401`), reused for the entire session. | Created lazily on first mic click; torn down on stop, on reuse failure, and recreated inside retry paths (`useWebSpeechSTT.ts:356-572`). | Instance churn + Edge rate limits. |
| **Keep-alive / recovery** | Every `onend` → `safeRestart()` after 200 ms, same instance. `isStartedRef` + 100 ms min-delay guards double-start (`TranscriptPanel.tsx:280-389`). No watchdog. No `abort()`. | Every `onend` → `scheduleRestart()` after 200 ms, but also a 5 s watchdog that `abort()`s after 15 s of silence, plus nested retries and instance recreation (`useWebSpeechSTT.ts:298-350`, `:587-628`). | We actively kill healthy sessions. |
| **Silence handling** | `onend` restart; `no-speech` / `network` / `aborted` left to `onend`. No flush logic needed because interim is already on screen. | `onend` flushes pending interim then restarts; `no-speech` / `aborted` early-return; **15 s inactivity → abort**; 8 s stuck-speech → abort. Clause-flush constants are unused. | Pauses trigger destructive restarts; partial clauses never flush mid-session. |
| **Interim results** | Merged into the single `transcript` string and rendered immediately in the main panel (`TranscriptPanel.tsx:314-362`). Loops from `event.resultIndex` (only new results). | Stored separately and shown only in a truncated one-line status strip (`StudioControlBar.tsx:225-235`). `onresult` rebuilds all results from index 0 and slices by a cumulative word index (`useWebSpeechSTT.ts:463-507`). | Users see no words while speaking; newest words are clipped by `truncate`. |
| **Finalization / commit** | Append final text to a ref and re-render. No network per utterance. Bounded by `maxWords = 100` (`useSettingsStore.ts:73`). | Every final → optimistic sentence block + `POST /api/coach` + new composite Blob URL (`page.tsx:265-299`). Unbounded history. | Burst network + growing render cost. |
| **UI state truth** | Red mic bound to `isListening` (`TranscriptPanel.tsx:687-697`), which is intent state. It is *de facto* truthful because `onend` always recovers quickly. Fatal `not-allowed` / `audio-capture` set it false (`:364-375`). | Red mic bound to `isListening` (`StudioControlBar.tsx:93-111`); set `true` optimistically in `scheduleRestart` before start succeeds (`:320`). Real engine truth (`isEngineActiveRef`) is never exposed (`:716-724`). `network` / `audio-capture` are swallowed (`:530-534`). | Guaranteed zombie UI on any unhandled engine death. |
| **Recording state** | No recorder. | `MediaRecorder` boolean set optimistically (`useVoiceRecorder.ts:176`); no `track.onended` / `onmute` / data-flow check. Separate red indicators bound to it (`StudioControlBar.tsx:131-147`, `AudioReviewPlayer.tsx:211-221`). | Recording can die silently while claiming "Capturing take". |
| **Wake lock / background** | None. | `navigator.wakeLock` requested on `onstart`; stale sentinel is never re-requested after a hide/show (`useWebSpeechSTT.ts:268-285`). Watchdog is a main-thread interval (throttled to ~1/min in background). | Wake lock silently ineffective after the first tab switch. |
| **Per-event cost** | O(new results) + one string render; bounded to 100 words. | O(total session results) + full-text split + `setInterimText`; 60 fps audio meter re-renders the whole page; non-memoized sentence cards. | Latency grows with session length; words arrive late. |

### What Listenify does *not* have (important correction to the brief)

Grep-verified in `listenify-ecosystem/src`:

- No `wakeLock` (0 matches)
- No `MediaRecorder` (0 matches)
- No `AudioContext` / `AudioWorklet` (0 matches)
- No `getUserMedia` in the transcription path (only a settings mic-permission test at `components/settings/tabs/GeneralTab.tsx:51`)
- No WebSocket / custom STT service
- No VAD
- No watchdog or abort-on-silence
- No reconnection backoff
- No instance recreation on error

The only long-lived object is the `SpeechRecognition` instance, and the only
recovery mechanism is `onend → start()`.

---

## 2. Bug #1 — Silent auto-stop / zombie recording state

### 2.1 What actually happens

The session does **not** usually stop. It restarts. But the transcript cursor
does not restart with it, so the *visible* pipeline stops while the red mic
stays on.

Deterministic timeline:

1. User clicks mic. `startListening()` resets `emittedWordCountRef = 0`
   (`useWebSpeechSTT.ts:584` → `:261-266`) and starts recognition.
2. User speaks. Finals are emitted; `emitClause()` increments
   `emittedWordCountRef` (`:237`). Suppose 12 words were emitted.
3. User pauses. After 15 s with no `onresult`, the watchdog fires:
   `recognition.abort()` (`:611-621`). Chrome/Edge also end sessions on their
   own after silence; either way, `onend` runs.
4. `onend` flushes the pending interim (`:544`) and calls
   `scheduleRestart('onend-auto-recover')` (`:553`). **`scheduleRestart` does
   not reset `emittedWordCountRef`.**
5. The new recognition session starts with a **fresh** `event.results` list
   beginning at index 0. The user says 4 words.
6. `onresult` computes `allWords = 4` and
   `pendingWords = allWords.slice(12) = []` (`:484`). `setInterimText('')` is
   called. `hasNewFinal` is true, but
   `pendingFinalWords = finalWords.slice(12) = []` (`:496`), so nothing is
   emitted.
7. The UI shows a red mic, an empty interim strip, and no new sentence blocks.
   The user is speaking and nothing appears.

This is not a transient glitch. It gets worse:

- The new session must exceed the cumulative count before any word appears.
  With `emittedWordCount = 12`, the first 12 words of the new session are
  discarded; the 13th word suddenly appears alone, with a wrong start offset
  (`speechOnsetMs` was never set because `pendingWords.length` stayed 0).
- Each session that does cross the threshold emits only the excess and pushes
  the cursor higher. The required utterance length grows monotonically.
- Eventually no normal sentence can exceed the cursor, and the transcript is
  permanently dead until the user stops and restarts the mic (which resets the
  cursor) or refreshes the page.

**This is the primary root cause of both "dies after a few seconds/minutes" and
"words are dropped."** It is a pure state-scoping bug.

Evidence:

```ts
// useWebSpeechSTT.ts:261-266 — the only reset
const resetTranscriptState = useCallback(() => {
  emittedWordCountRef.current = 0;
  speechOnsetMsRef.current = null;
  interimTextRef.current = '';
  setInterimText('');
}, []);

// :237 — the only increment
emittedWordCountRef.current += wordCount;

// :484, :496, :503 — the cursor is applied to a per-session result list
const pendingWords = allWords.slice(emittedWordCountRef.current);
const pendingFinalWords = finalWords.slice(emittedWordCountRef.current);
const remainingWords = allWords.slice(emittedWordCountRef.current);
```

`resetTranscriptState` is called only from `stopListening` (`:654`),
`startListening` (`:584`), and the stop branch of `onend` (`:548`). It is
**not** called from `scheduleRestart` (`:298-350`), `createAndStartInstance`
(`:356-401`), or the restart branch of `onend` (`:552-553`).

### 2.2 Root cause B — the watchdog is an auto-stop

```ts
// useWebSpeechSTT.ts:611-621
if (!isEngineActiveRef.current || (now - lastActivityTimestampRef.current > 15000)) {
  console.warn('[Edge-STT] Watchdog revival / periodic ping triggered ...');
  if (recognitionRef.current) {
    try { recognitionRef.current.abort(); } catch { /* ignore */ }
  }
  scheduleRestart('watchdog-periodic-revive');
  return;
}
```

- `lastActivityTimestampRef` is updated only on `onstart`, `onsoundstart`,
  `onspeechstart`, and `onresult` (`:410`, `:441`, `:459`). A normal pause in a
  quiet room produces none of these, so **any 15-second pause aborts a healthy
  session**. This is the "silent auto-stop" the user experiences.
- A second abort path fires if `onspeechstart` was seen more than 8 seconds ago
  and no result has arrived (`:601-609`). Long utterances or noisy rooms can
  trip this mid-sentence.
- The watchdog also aborts when `!isEngineActiveRef.current`, including the
  short window between `start()` and `onstart`. A 5 s tick can land inside that
  window and abort a start in flight.
- `scheduleRestart` is invoked on every abort; it sets `isListening = true`
  (`:320`) even though the engine is now stopped. That is the instant the UI
  becomes a zombie.

Listenify simply has no equivalent. It lets the browser end the session and
restarts cleanly; it never aborts a session that is still alive.

### 2.3 Root cause C — optimistic UI + swallowed errors

The red mic button is bound to `isListening` (`StudioControlBar.tsx:93-111`).
That flag is **intent**, not liveness:

- `onstart` sets it true (`:440`).
- `scheduleRestart` sets it true **before** any start succeeds (`:320`).
- `onend` does not set it false when restarting (`:546-553`) — intentional, but
  it means the flag can never distinguish "restarting" from "dead".
- `onerror` returns without changing state for `no-speech` and `aborted`
  (`:514-516`), and for `network` and `audio-capture` (`:530-534`). Only
  `not-allowed` / `service-not-allowed` flip the UI off (`:519-528`).
- The real truth, `isEngineActiveRef` (`:173`), is set/cleared but **never
  returned** (`:716-724`). No component can see it.

So if `start()` fails asynchronously with `network`, or the socket dies without
`onend`, the UI keeps a red mic forever and the user gets no error message.

The nested recovery ladder makes this worse:

```ts
// :326-349
if (recognitionRef.current) {
  try { recognitionRef.current.start(); }
  catch {
    restartTimeoutRef.current = setTimeout(() => {
      try { recognitionRef.current.start(); }
      catch { createAndStartInstanceRef.current('start-retry-failed'); }
    }, 300);
  }
}
```

`createAndStartInstance` then tries to reuse the instance (`:369-380`); if that
throws, it tears down both the local and global instances (`:384-391`) and
constructs a new one (`:403`). If the new instance's `start()` throws
synchronously, the catch calls `createAndStartInstance('start-exception')`
again (`:559-564`), which re-enters the same path. On Edge, where rapid
`SpeechRecognition` construction/start is rate-limited, this ladder can wedge
while `isListening` remains true.

Also note the dead recovery state: `consecutiveRestartFailuresRef` is never
incremented (only reset at `:449` and `:460`), `needsFreshInstanceRef` is set
at `:396` and never read, and `lastErrorRef` is written at `:372`, `:400`,
`:517` and never read. The intended backoff/error state machine was never
finished.

### 2.4 Root cause D — the recording side can die independently

The red indicators are not one signal:

- Mic button: `isListening` (STT intent).
- Timer dot: `isRecording` (MediaRecorder).
- "Capturing take" row: `isRecording` (`AudioReviewPlayer.tsx:211-221`).

`useVoiceRecorder` never subscribes to the audio track's lifecycle. There are no
`track.onended`, `onmute`, or `onunmute` handlers, and no data-flow heartbeat.
If Windows/Bluetooth/another app takes the device, the track can mute or end
while `recorder.state` stays `recording`; `ondataavailable` simply stops firing.
`isRecording` stays true, the timer keeps counting, and the UI claims a take is
being captured while the file is truncated. Listenify has no recorder, so this
failure mode does not exist there.

Two more capture-side hazards:

- **Concurrent `getUserMedia` on double-click.** `startRecording` only guards on
  `mediaRecorderRef.current` (`useVoiceRecorder.ts:92-97`). During the
  permission prompt or the `await getUserMedia` window, the ref is still null,
  so a second click starts a second stream/recorder. The first is orphaned.
- **STT and MediaRecorder compete for the mic.** Web Speech captures on its own;
  `getUserMedia` opens a second client. On devices where the driver/service
  treats this as exclusive, Web Speech emits `audio-capture`. Our code treats
  that as transient and loops silently (`:530-534`). Listenify, with a single
  consumer, does not hit this.

### 2.5 Root cause E — long-session resource growth

Two O(n²) behaviors make a multi-hour session progressively fragile:

1. **Per-utterance composite Blob + object URL.**
   `getLiveRecordingUrl()` (`useVoiceRecorder.ts:271-277`) creates a new Blob
   over **all** chunks accumulated so far. It is called for every final
   utterance (`page.tsx:280`). With 200 ms slices (`useVoiceRecorder.ts:182`),
   an hour produces ~18,000 chunks; each call walks all of them. Every returned
   URL is stored in `liveUrlsRef` and in `item.liveAudioUrl` and is never
   revoked until reset/unmount (`:52-57`, `:78`, `:280`).
2. **Full-history result rescan.** `onresult` builds an array of every result in
   the session (`Array.from({ length: event.results.length }, ...)`, `:463`) and
   concatenates/splits all text on every partial event (`:465-484`). In a
   continuous session, `event.results` grows without bound.

Combine these with the 60 fps audio meter and the transcript stops being able to
paint promptly after a few minutes — which the user also perceives as "dead."

### 2.6 How Listenify prevents and recovers

- **One instance, created once** (`TranscriptPanel.tsx:250-401`), reused for the
  lifetime of the mount.
- **Every `onend` restarts the same instance after 200 ms**
  (`:377-389`), unless the user explicitly stopped (`sessionStorage
  recognitionManualStop`) or the tab says mic is off (`localStorage
  microphoneState`).
- **Double-start guard**: `isStartedRef` + `MIN_RESTART_DELAY = 100`
  (`:280-308`). If `start()` throws, it clears the guard and lets the next
  `onend` retry — it does **not** tear down and recreate.
- **No abort.** The only `stop()` is on unmount (`:393-399`) and on an explicit
  user stop (`:652`).
- **Fatal vs. transient classification**: `not-allowed` and `audio-capture` set
  `isListening = false`, persist `microphoneState = false`, and toast
  (`:364-375`). `no-speech`, `network`, `aborted` are left to `onend`.
- **Interim is on screen**, so the user always sees liveness even while a
  restart is happening.
- **Bounded work**: `maxWords = 100` auto-clears the transcript
  (`useSettingsStore.ts:73`), keeping each render cheap over hours.

Caveat: Listenify's red indicator is still intent-based, and its
`toggleListening` even sets `isListening(true)` in the `start()` catch block
(`:668-671`). It is not *provably* truthful; it is *empirically* truthful
because the single-consumer, no-abort, always-restart loop recovers in ~200 ms.
For our app we should go one step further and bind the indicator to a real
heartbeat.

### 2.7 Reproduction recipe

1. Open the app in Edge/Chrome, click the mic, and speak ~12 words.
2. Wait 15 seconds in silence. Console shows
   `Watchdog revival / periodic ping triggered` → `abort` → `onend` →
   `safeRestart`.
3. Speak a short sentence (e.g., 4 words). No block appears; the interim strip
   stays empty; the mic stays red.
4. Speak 13+ words continuously. Only the tail appears, with a clipped start
   timestamp.
5. Stop and restart the mic. It works again for a few seconds/minutes, then
   repeats. A page refresh also temporarily fixes it.

This is deterministic and does not require a flaky network.

---

## 3. Bug #2 — Lazy / idle word emission

### 3.1 Root cause A — commit-only-on-final, with the flush machinery dead

The visible transcript is driven by sentence blocks. A block is created only
when `hasNewFinal` is true (`useWebSpeechSTT.ts:494-501`), or when the session
ends (`:544`). There is no mid-session flush.

The file defines exactly the machinery needed to flush partial clauses:

```ts
// useWebSpeechSTT.ts:70-123
const SILENCE_FLUSH_MS = 850;
const MAX_CLAUSE_WORDS = 18;
...
function findClauseBoundary(text: string): ClauseBoundary | null { ... }
```

**Neither `SILENCE_FLUSH_MS` nor `findClauseBoundary` is referenced anywhere.**
`PREROLL_MS` / `POSTROLL_MS` are used only inside `emitClause`. The design was
started and abandoned. As a result:

- Chrome/Edge decide when a result becomes final. That can be 1–3+ seconds after
  a pause and much longer mid-sentence.
- Until then, nothing enters the transcript list. The coach is not called, the
  block is not rendered, and the user sees only the status strip.
- If the user pauses for 15 s, the watchdog aborts before a final may arrive;
  the pending interim is flushed at `onend`, but with a synthetic end offset and
  no chance to be refined.

Listenify does not need clause flush because it renders the interim text in the
transcript itself. Our product commits clauses to an LLM, so we need both: a
volatile draft layer and a stable-clause commit layer.

### 3.2 Root cause B — interim is hidden in a truncated one-liner

Interim words are stored in `interimText` and rendered here:

```tsx
// StudioControlBar.tsx:225-235
{interimText ? (
  <span className="truncate text-muted">{interimText}</span>
) : ( ... )}
```

- It is a single line in the control bar, not the transcript.
- `truncate` clips the **end** of the string. As the pending buffer grows, the
  newest words — the ones the user just said — are the ones that disappear.
- `pendingText` is rebuilt as the *entire* un-emitted remainder of the session
  (`:484-492`), so the strip starts with old words and ends with new ones that
  are clipped. The user sees stale text, not live text.
- The main list only changes on final, and the `SentenceBlockCard` list is
  prepended at the top; the user's eye is at the bottom. Even a final block can
  appear off-screen.

Listenify merges final + interim into one `transcript` string and renders every
word immediately in the main panel (`TranscriptPanel.tsx:314-362`, `:466-524`).
That is the entire "real-time" difference.

### 3.3 Root cause C — per-event work grows with session length

`onresult` every ~100–300 ms:

1. Builds an array of **all** results from index 0 (`:463`).
2. Concatenates all final transcripts (`:469-480`).
3. `wordsOf(allText)` splits the entire session text on whitespace (`:483`).
4. Slices by the cumulative cursor (`:484`, `:496`).
5. Calls `setInterimText` **twice** in the final path (`:492`, `:506`).

None of this uses `event.resultIndex` to limit work to new results. Listenify
loops `for (let i = event.resultIndex; ...)` (`TranscriptPanel.tsx:318`) and
starts from an accumulated `finalTranscriptRef`, so its cost is O(new result).

On top of that, the page is a render storm:

- `useAudioMeter` calls `setRawAudioLevel` inside a
  `requestAnimationFrame` loop (`useAudioMeter.ts:82-96`), i.e. ~60 state
  updates/second.
- It is invoked at `page.tsx:315`, so the **entire practice room** re-renders at
  60 fps while listening.
- `recordingDuration` updates every 250 ms (`useVoiceRecorder.ts:200-202`),
  causing an additional 4 renders/second.
- `SentenceBlockCard` is not memoized (`SentenceBlockCard.tsx:81`), and the
  `items.map` re-renders every card on every tick.
- Every interim event also re-renders the page (`setInterimText` in the hook).

When the main thread is busy painting meter bars and dozens of cards, incoming
speech results are queued and painted late. This is the felt "laziness."

### 3.4 Root cause D — the first words are lost at activation

```tsx
// page.tsx:505-516
try {
  await startRecording();          // getUserMedia + MediaRecorder + 180 ms warm-up
  if (soundEnabled) soundCue.playMicStart();
} catch (recErr) { ... }
toggleListening();                 // STT only starts here
```

`startRecording` waits for the encoder's `start` event and then an additional
180 ms (up to 700 ms fallback) before resolving (`useVoiceRecorder.ts:182-197`).
On first use, `getUserMedia` may also wait for a permission prompt. The user
clicks and starts speaking immediately; STT is not listening yet. Listenify
starts recognition synchronously in the click handler. This is a guaranteed
first-syllable loss on every mic activation and a strong contributor to the
"words are dropped" perception.

### 3.5 Root cause E — per-utterance Blob creation blocks the commit path

`handleFinalUtterance` calls `getLiveRecordingUrl()` **before** adding the
optimistic block (`page.tsx:280`). That call constructs a Blob over every chunk
so far (`useVoiceRecorder.ts:271-277`). In a long take this is tens of
milliseconds of synchronous work on the same thread that needs to paint the new
words. It delays the very update the user is waiting for.

### 3.6 How Listenify streams

- `interimResults = true`, `continuous = true` (`TranscriptPanel.tsx:255-259`).
- On every result, it appends new finals to `finalTranscriptRef` and builds
  `combined = final + interim` (`:314-331`).
- It calls `setTranscript(allWords.join(' '))` on every event (`:359-360`).
- The main panel renders `transcript` word-by-word (`:466-524`) — interim words
  are visible within one event loop of being recognized.
- Work is bounded by `maxWords = 100` (`useSettingsStore.ts:73`).
- There is no per-utterance network call, so nothing blocks the paint path.

The lesson is not "copy the single-string model." Our app must keep per-clause
coaching. The lesson is **separate volatile display from stable commit**: render
a draft immediately, commit only when the clause is stable.

### 3.7 Reproduction recipe

1. Click the mic and speak a 20-word sentence.
2. Watch the status strip: it shows the beginning of the pending buffer and
   clips the newest words.
3. Watch the sentence list: nothing appears until Chrome emits a final; on a
   busy page with 50+ cards, the delay is visibly longer.
4. After any automatic restart (15 s pause), speak again: no interim at all,
   because of the cursor leak in §2.1.
5. Speak immediately after clicking the mic on a cold start: the first few words
   are missing because STT starts after the recorder warm-up.

---

## 4. Proposed action plan

Do this in phases. P0 is a small, high-confidence fix; do not start with a
rewrite.

### P0 — Stop the data loss (hours, low risk)

1. **Scope the word cursor to the recognition session.**
   - Introduce `sessionWordIndexRef` reset to `0` in `onstart` (every session,
     including restarts) and in `createAndStartInstance`.
   - Slice `event.results` text by `sessionWordIndexRef`, not by a cursor that
     survives restarts.
   - Keep a separate global list of committed utterances for the UI.
   - Add the regression test: session 1 emits 12 words → `onend` → session 2
     emits 4 words → assert all 4 are committed.

2. **Remove the 15-second abort watchdog.**
   - Delete the `abort()` branches at `useWebSpeechSTT.ts:601-621`.
   - Let `onend` drive recovery, exactly like Listenify.
   - If a dead-man switch is still wanted, make it observational only: a
     heartbeat older than 30–60 s sets state to `recovering`, and only aborts if
     `onend` has not fired within a grace period **and** no speech is active.
   - Never abort during `onspeechstart`…`onspeechend`.

3. **Do not set `isListening = true` until `onstart` fires.**
   - `scheduleRestart` should set a new `phase: 'recovering'`, not `isListening`.
   - Expose `isEngineActiveRef` (or a derived `engineState`) to the UI.

4. **Treat `audio-capture` as fatal (or at least visible), like Listenify.**
   - On `audio-capture`/`network`, set an error state and show it; do not
     silently return.
   - If our own MediaRecorder is the cause, stop the recorder stream and retry
     STT once before surfacing the error.

5. **Add in-flight guards.**
   - One `startRecording` promise at a time (`useVoiceRecorder.ts`).
   - One `startListening` at a time; disable the mic button while
     `phase === 'starting' | 'recovering'`.
   - Guard `handleToggleMic` against double-clicks during the recorder warm-up.

**Expected result after P0:** the transcript no longer goes permanently silent
after restarts, and the red mic reflects recovery instead of pretending.

### P1 — Restore real-time word emission (1–2 days)

6. **Add a volatile draft row to the transcript.**
   - New state: `draftText` (the uncommitted remainder of the current session).
   - Render it as the first row of the transcript list: gray/italic, no audio,
     no coach call.
   - Update it on every `onresult` (rAF-throttled).
   - On commit, replace the draft with the real optimistic block.

7. **Implement the dead clause-flush logic.**
   - Arm an 850 ms timer on every result (`SILENCE_FLUSH_MS`).
   - On fire, if the draft is non-empty, emit a provisional clause using
     `findClauseBoundary` for the split point (or the whole draft if short).
   - On `onend`, flush immediately before restart.
   - On final, reconcile by utterance id: update the provisional block in place
     instead of adding a duplicate.
   - Use `lastResultOffsetMs` for `audioEndMs`, not the timer fire time, so
     segments do not include trailing silence.

8. **Start STT before the recorder warm-up.**
   - Call `toggleListening()` (or a new `startStt()`) immediately in the click
     handler; start `MediaRecorder` in parallel.
   - If the recorder fails, STT still works and timestamps fall back to 0; show
     a warning rather than blocking the mic.

9. **Use `event.resultIndex`.**
   - Accumulate `finalWords` and `interimWords` per session; loop only
     `resultIndex…results.length`.
   - Stop building `Array.from` over the whole history.

10. **Throttle/coalesce React updates.**
    - Buffer interim text in a ref and flush to state at most once per animation
      frame (or every 100 ms).
    - Remove the duplicate `setInterimText` in the final path.

**Expected result:** every spoken word appears in the transcript within one
result event (~100–300 ms), not after Chrome's final.

### P2 — Make the UI tell the truth (1–2 days)

11. **One session state machine.**
    ```ts
    type EnginePhase = 'idle' | 'starting' | 'live' | 'recovering' | 'blocked';
    interface EngineState {
      phase: EnginePhase;
      since: number;
      lastHeartbeatAt: number;
      lastResultAt: number;
      attempt: number;
      error?: { code: string; message: string };
    }
    ```
    - Heartbeat sources: `onstart`, `onsoundstart`, `onspeechstart`, `onresult`,
      `onspeechend`, `onaudioend`.
    - Red solid only when `phase === 'live'` and the heartbeat is fresh.
    - Amber pulse for `starting`/`recovering`.
    - Red static + retry button for `blocked`.
    - This is stricter than Listenify and eliminates the zombie class entirely.

12. **Recording liveness.**
    - Subscribe to `track.onended`, `onmute`, `onunmute`.
    - Record `lastDataAt` in `ondataavailable`; a 3 s gap while
      `recorder.state === 'recording'` means the capture is degraded.
    - Derive `isRecording` from `recorder.state === 'recording' && dataFlowing`.
    - On track end, stop the take cleanly, surface "Mic disconnected", and stop
      STT too (or attempt one reacquire).

13. **Wake lock.**
    - Add `sentinel.onrelease = () => { wakeLockRef.current = null; }` and
      re-request on `visibilitychange`, or drop the lock entirely (Listenify
      has none).

### P3 — Long-session performance (2–3 days)

14. **Isolate the audio meter.**
    - Move it into a leaf component that owns its own state, or drive the bars
      with direct DOM/ref updates and **no** React state at 60 fps.
    - `React.memo` the sentence cards with stable props.
    - This alone should remove most of the "busy page" latency.

15. **Stop creating a Blob per utterance.**
    - Cache one live URL and refresh it on a timer (e.g., every 2–5 s), revoking
      the previous one.
    - Or create the live URL lazily only when the user presses play.
    - Increase `recorder.start()` timeslice from 200 ms to 1000–2000 ms.

16. **Bound the rendered history.**
    - Virtualize the transcript list, or use `content-visibility: auto`.
    - Keep the full data in SQLite; do not keep hundreds of live React cards
      with audio elements mounted.

17. **Add dev telemetry.**
    - Counters: session id, restart count, restart reasons, last heartbeat age,
      results/sec, words received vs. words committed, dropped-word detector.
    - A small dev overlay makes regressions visible in a 2-hour soak.

### P4 — Validation (before calling it done)

18. **Soak test:** 2 hours, including 30 s silences, tab hide/show, network
    offline/online, Bluetooth headset switch, and device unplug. Success
    criteria: zero uncommitted words, no `blocked` state without a visible
    error, no monotonic growth in restart count.
19. **Reducer unit tests** with synthetic result sequences:
    - restart mid-session;
    - final revisions;
    - `no-speech` without a final;
    - `aborted` mid-interim;
    - long session (10k words).
20. **Manual truth test:** simulate `onend` without a successful restart;
    assert the UI shows `recovering`/`blocked`, never a live red mic.

---

## 5. Risks and open questions

1. **Dual capture is the biggest environmental risk.** Web Speech + MediaRecorder
   on the same device is the one thing Listenify does not do. If `audio-capture`
   persists on target machines, the options are:
   - degrade gracefully (stop the recorder, keep STT; warn that audio review is
     unavailable), or
   - move to a single-capture architecture (server-streamed STT fed by the same
     recorder chunks). That is a larger change and should be a separate
     decision, not part of this port.
2. **Chrome/Edge session limits are not specified.** The restart loop is the
   accepted mitigation. Validate the actual `onend` cadence on the target
   browser builds; do not rely on undocumented limits.
3. **Interim results are volatile.** Promoting them to committed clauses can
   create revisions. Use a provisional/reconcile strategy (P1.7), or commit only
   stable interim text (unchanged for 850 ms).
4. **Per-clause LLM calls are a product requirement Listenify does not have.**
   The draft/commit split is necessary; do not collapse to a single transcript
   string.
5. **The `isListening`/`isRecording` split is a UI contract change.** Components
   currently read `isListening` for the red state (`StudioControlBar.tsx:93-111`,
   `page.tsx:661-669`). All of them must move to the new `engineState`, or the
   zombie will survive in a different component.

---

## 6. Evidence index

| Claim | Evidence |
|---|---|
| Cursor is not reset on restart | `src/hooks/useWebSpeechSTT.ts:261-266`, `:298-350`, `:537-554`, `:584`, `:654` |
| Cursor slices per-session results | `src/hooks/useWebSpeechSTT.ts:484`, `:496`, `:503` |
| 15 s abort watchdog | `src/hooks/useWebSpeechSTT.ts:587-628` (esp. `:611-621`) |
| 8 s stuck-speech abort | `src/hooks/useWebSpeechSTT.ts:601-609` |
| Optimistic red state | `src/hooks/useWebSpeechSTT.ts:320`; `src/components/StudioControlBar.tsx:93-111` |
| Engine truth not exposed | `src/hooks/useWebSpeechSTT.ts:716-724` |
| `network`/`audio-capture` swallowed | `src/hooks/useWebSpeechSTT.ts:530-534` |
| Dead flush constants/functions | `src/hooks/useWebSpeechSTT.ts:70-123` (no references) |
| Dead recovery state | `:186`, `:191`, `:449`, `:460` (counter never incremented); `:396` (never read); `:372`, `:400`, `:517` |
| Interim only in truncated strip | `src/components/StudioControlBar.tsx:225-235` |
| Full-history rescan per event | `src/hooks/useWebSpeechSTT.ts:463-507` |
| 60 fps page re-render | `src/hooks/useAudioMeter.ts:82-96`; `src/app/page.tsx:315` |
| Non-memoized cards | `src/components/SentenceBlockCard.tsx:81` |
| Composite Blob per utterance | `src/hooks/useVoiceRecorder.ts:271-277`; `src/app/page.tsx:280` |
| 200 ms timeslice | `src/hooks/useVoiceRecorder.ts:182` |
| No track-lifecycle handlers | `src/hooks/useVoiceRecorder.ts:90-217` (no `onended`/`onmute`) |
| STT starts after recorder warm-up | `src/app/page.tsx:505-516` |
| Wake-lock stale sentinel | `src/hooks/useWebSpeechSTT.ts:268-285` |
| Listenify one-instance reuse | `listenify-ecosystem/src/components/TranscriptPanel.tsx:250-401` |
| Listenify unconditional restart | `TranscriptPanel.tsx:377-389` |
| Listenify double-start guard | `TranscriptPanel.tsx:280-308` |
| Listenify interim in main panel | `TranscriptPanel.tsx:314-362`, `:466-524` |
| Listenify `resultIndex` loop | `TranscriptPanel.tsx:318` |
| Listenify fatal errors turn UI off | `TranscriptPanel.tsx:364-375` |
| Listenify no wake lock / recorder / AudioContext | grep: 0 matches in `listenify-ecosystem/src` |
| Listenify bounded transcript | `listenify-ecosystem/src/store/useSettingsStore.ts:73` |
