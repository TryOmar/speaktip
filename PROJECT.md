# Project: Personalized Voice Coach Speech Preview & Testing

## Architecture
The feature enhances the voice testing and preview functionality in the voice coach web application by extracting the speaker's persona name from voice names/URIs and generating dynamic, randomized, non-repeating coach test messages.

### Data Flow
1. **Persona Extraction & Generation**:
   A pure utility module `src/lib/coach/voicePersona.ts` parses raw voice metadata, voice names, or `SpeechSynthesisVoice` objects to extract recognized persona names (e.g. "Aria", "Guy", "Jenny", "Ava", "Samantha", "David") or cleanly returns `null` for generic voices (e.g. "Google US English", "English United States").
2. **Template Selection & Anti-Repetition**:
   `voicePersona.ts` maintains 8 personalized coach templates with `{name}` placeholders and 8 generic coach templates. It selects a randomized template using an anti-repetition filter: `candidates = pool.filter(msg => msg !== lastMessage)`.
3. **Integration Points**:
   - `useBrowserTTS.ts`: In `previewVoice(voice: SpeechSynthesisVoice)`, generates a dynamic preview message using `getVoicePreviewMessage(voice)` (or accepts optional custom text) and speaks it via `SpeechSynthesisUtterance`.
   - `VoiceSelectorBar.tsx`: In `handleTest()`, generates a dynamic test message using `getVoiceTestMessage(currentMeta?.voice ?? tts.selectedVoice)`. Dispatches `TEST_VOICE_EVENT` with `detail: { text: message }` (consumed by `src/app/page.tsx` for audio session pause/resume) and falls back to `tts.speak(message, 'voice-test')`.
4. **Testing Architecture**:
   - Unit tests in `tests/voicePersona.test.ts` executed via Node.js native test runner (`npm test`).
   - Verifies extraction across Edge Natural, Windows SAPI, Apple voices, Azure Neural, generic Google/system fallbacks, malformed object payloads, template cleanliness, non-repeating sequence, and integration surface.

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Microsoft Edge Natural Persona Extraction | Extracts persona name ("Aria", "Jenny", "Guy", "Ava", "Andrew") from Edge Natural voice strings | M1 | Survey (R1) |
| 2 | Windows Desktop SAPI Persona Extraction | Extracts persona name ("David", "Zira", "Mark", "Hazel") from Windows Desktop voice strings | M1 | Survey (R1) |
| 3 | Apple Voice Persona Extraction | Extracts persona name ("Samantha", "Ava", "Alex", "Allison") from Apple voice names and reverse-DNS URIs | M1 | Survey (R1) |
| 4 | Generic Voice Recognition & Fallback | Gracefully detects generic voices ("Google US English", "English United States", "Synthetic", "default", "Speaker", "Robot") and returns null to trigger fallback | M1 | Survey (R1) |
| 5 | Personalized Coach Message Pool | 8 varied coach test templates introducing the coach by persona name | M1 | Survey (R2) |
| 6 | Generic Coach Fallback Message Pool | 8 natural, non-personalized coach test templates without placeholders for generic voices | M1 | Survey (R2) |
| 7 | Non-Repeating Message Generation | Selects randomized message excluding immediate previous message ($S_{\text{new}} \neq S_{\text{prev}}$) across consecutive calls | M1 | Survey (R2) |
| 8 | useBrowserTTS Preview Integration | Updates `previewVoice` to speak dynamic personalized preview messages | M1 | Survey (R3) |
| 9 | VoiceSelectorBar Dynamic Test Integration | Updates `handleTest` to generate dynamic test message and dispatch with `TEST_VOICE_EVENT` | M1 | Survey (R3) |
| 10 | Comprehensive Unit Tests | Unit test suite in `tests/voicePersona.test.ts` covering R1, R2, R3, malformed objects, edge cases, and regression testing | M1 | Survey (Quality) |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| 1 | M1: Persona Extraction, Dynamic Messages, Integration & Tests | Implement `voicePersona.ts`, update `useBrowserTTS.ts`, update `VoiceSelectorBar.tsx`, create `tests/voicePersona.test.ts`, verify full test suite (`npm test`) | none | **DONE** (59/59 tests pass, lint clean, tsc clean, 135/135 adversarial pass, CLEAN forensic audit) |

## Key Outputs
- `src/lib/coach/voicePersona.ts` — Core persona extraction heuristics, hardened generic blacklist, defensive type guards, template pools, non-repetition selection logic
- `src/hooks/useBrowserTTS.ts` — Integration into `previewVoice` with ref-based anti-repetition memory and Chromium GC protection
- `src/components/VoiceSelectorBar.tsx` — Integration into `handleTest` with ref-based anti-repetition memory and CustomEvent dispatch
- `tests/voicePersona.test.ts` — Comprehensive unit and regression test suite (15 subtests, 59 total tests in project passing cleanly)

## Interface Contracts

### `src/lib/coach/voicePersona.ts`
```typescript
export interface VoiceLike {
  name: string;
  voiceURI?: string;
  lang?: string;
}

/**
 * Extracts the recognized persona name from a voice or voice name string.
 * Returns null if the voice is generic or has no recognized persona name.
 */
export function extractPersonaName(
  voice: VoiceLike | string | null | undefined
): string | null;

/**
 * Generates a dynamic test message for a voice, avoiding consecutive repetitions.
 */
export function getVoiceTestMessage(
  voice: VoiceLike | string | null | undefined,
  lastMessage?: string | null
): string;

/**
 * Generates a dynamic preview message for a voice, avoiding consecutive repetitions.
 */
export function getVoicePreviewMessage(
  voice: VoiceLike | string | null | undefined,
  lastMessage?: string | null
): string;

/**
 * Resets any internal state tracker (useful for testing).
 */
export function resetLastVoiceMessage(): void;

export const PERSONALIZED_COACH_TEMPLATES: readonly string[];
export const GENERIC_COACH_TEMPLATES: readonly string[];
```

### `src/hooks/useBrowserTTS.ts`
```typescript
previewVoice: (voice: SpeechSynthesisVoice, customText?: string) => void;
```

### `src/components/VoiceSelectorBar.tsx`
```typescript
// Maintains backwards compatibility
export const TEST_SENTENCE: string;
export const TEST_VOICE_EVENT: string; // 'voice-coach:test-voice'
```

## Code Layout
- `src/lib/coach/voicePersona.ts` — Core persona extraction heuristics, template pools, non-repetition selection logic
- `src/hooks/useBrowserTTS.ts` — Integration into `previewVoice`
- `src/components/VoiceSelectorBar.tsx` — Integration into `handleTest`
- `tests/voicePersona.test.ts` — Unit test suite for persona extraction, message generation, non-repetition, and integration contracts
