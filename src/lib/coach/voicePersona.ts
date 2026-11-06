/**
 * Voice Persona Extraction & Dynamic Coach Test/Preview Message Generator
 *
 * Extracts recognized speaker persona names from browser speech synthesis voice metadata
 * and generates randomized, non-repeating personalized or generic coach speech templates.
 */

export interface VoiceLike {
  name: string;
  voiceURI?: string;
  lang?: string;
}

/**
 * Known human persona names found across Edge Natural, Windows Desktop SAPI, Apple, and Azure TTS voices.
 */
export const KNOWN_PERSONA_NAMES: ReadonlySet<string> = new Set([
  // Female
  'allison', 'ana', 'aria', 'ava', 'catherine', 'clara', 'emma', 'fiona',
  'hazel', 'heera', 'jenny', 'joelle', 'karen', 'kate', 'libby', 'linda',
  'maisie', 'mia', 'michelle', 'moira', 'molly', 'natasha', 'neerja',
  'noelle', 'olivia', 'samantha', 'sana', 'sara', 'serena', 'sonia',
  'susan', 'tessa', 'veena', 'victoria', 'zira', 'zoe',
  // Male
  'alex', 'andrew', 'arthur', 'brian', 'christopher', 'daniel', 'david',
  'eric', 'evan', 'fred', 'george', 'guy', 'james', 'lee', 'liam',
  'mark', 'mitchell', 'nathan', 'oliver', 'prabhat', 'ralph', 'ravi',
  'reed', 'richard', 'rishi', 'roger', 'ryan', 'sean', 'steffan',
  'thomas', 'tom', 'william',
]);

/**
 * Blacklist of generic system tokens, locales, and audio quality descriptors that must NEVER be
 * treated as a speaker persona name.
 */
export const GENERIC_VOICE_BLACKLIST: ReadonlySet<string> = new Set([
  // Locales, Countries & Languages
  'us', 'usa', 'uk', 'gb', 'au', 'ca', 'in', 'nz', 'ie', 'za',
  'united', 'states', 'kingdom', 'great', 'britain', 'america', 'american',
  'british', 'australian', 'canadian', 'indian', 'irish', 'english',
  'spanish', 'french', 'german', 'chinese', 'japanese',

  // Vendors & Platforms
  'google', 'microsoft', 'apple', 'amazon', 'android', 'samsung',
  'mozilla', 'nuance', 'espeak', 'chrome', 'chromium',

  // Descriptors, Categories & Audio Quality
  'online', 'natural', 'neural', 'desktop', 'mobile', 'enhanced',
  'premium', 'compact', 'standard', 'synthetic', 'local', 'network',
  'server', 'speech', 'text', 'voice', 'synthesizer', 'assistant',
  'sample', 'system', 'default', 'wavenet', 'sapi', 'sapi5', 'tts',
  'multilingual',

  // Generic Roles, Placeholders & Non-Persona Standalone Words
  'speaker', 'robot', 'narrator', 'reader', 'unknown', 'generic',

  // Genders
  'male', 'female', 'neutral',

  // Novelty / Non-human sound effects
  'bad', 'bells', 'boing', 'bubbles', 'cellos', 'deranged', 'good',
  'hysterical', 'news', 'organ', 'pipe', 'trinoids', 'whisper', 'zarvox',
]);

/**
 * 8 distinct personalized coach speech templates incorporating the {name} placeholder.
 */
export const PERSONALIZED_COACH_TEMPLATES: readonly string[] = [
  "Hello! I'm {name}, your personal voice coach. Let's work on your pronunciation together.",
  "Hi there, this is {name}. I'll be helping you practice and polish your spoken English.",
  "Hello! I am {name}. This is how I'll sound when reading your corrections aloud.",
  "Hi, I'm {name}! Ready to practice your spoken English and shadowing today?",
  "Greetings! I'm {name}. I'm here to guide your voice practice and boost your speaking confidence.",
  "Hello! This is {name}. Whenever you need feedback or want to shadow a sentence, I'll be right here.",
  "Hi! I'm {name}. Let's make your English sound natural, clear, and confident.",
  "Hello there, this is {name}. Ready when you are to practice your fluency and pronunciation.",
] as const;

/**
 * 8 distinct natural generic coach speech templates for voices without a recognized persona.
 */
export const GENERIC_COACH_TEMPLATES: readonly string[] = [
  "Hello! I'm your personal voice coach. Let's work on your pronunciation together.",
  "Hi there! I'll be helping you practice and polish your spoken English.",
  "Hello! This is how your coach will sound when reading your corrections aloud.",
  "Hi! Ready to practice your spoken English and shadowing today?",
  "Greetings! I'm here to guide your voice practice and boost your speaking confidence.",
  "Hello! Whenever you need feedback or want to shadow a sentence, I'll be right here.",
  "Hi! Let's make your English sound natural, clear, and confident.",
  "Hello there! Ready when you are to practice your fluency and pronunciation.",
] as const;

/**
 * Capitalizes the first letter and lowercases the remainder.
 */
function toTitleCase(word: string): string {
  if (typeof word !== 'string' || !word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * Validates whether a candidate string is an excluded generic token.
 */
function isBlacklisted(token: string): boolean {
  if (typeof token !== 'string' || !token) return true;
  const lower = token.trim().toLowerCase();
  if (lower.length <= 1) return true;
  if (GENERIC_VOICE_BLACKLIST.has(lower)) return true;
  // Match 2-letter country/language codes or locale tags like 'en-US'
  if (/^[a-z]{2}(?:-[a-z]{2,})?$/i.test(lower)) return true;
  // Reject tokens containing non-alphabetic characters (e.g. 'x-sfg-network')
  if (/[^a-zA-Z]/.test(token)) return true;
  return false;
}

/**
 * Extracts the recognized persona name from a voice object, voice metadata, or voice name string.
 * Returns null if the voice is generic or has no recognized persona name.
 */
export function extractPersonaName(
  voice: VoiceLike | string | null | undefined
): string | null {
  if (!voice) return null;

  let name = '';
  let uri = '';

  try {
    if (typeof voice === 'string') {
      name = voice.trim();
    } else if (typeof voice === 'object' && voice !== null && !Array.isArray(voice)) {
      const rawName = (voice as { name?: unknown }).name;
      const rawUri = (voice as { voiceURI?: unknown }).voiceURI;
      name = typeof rawName === 'string' ? rawName.trim() : '';
      uri = typeof rawUri === 'string' ? rawUri.trim() : '';
    }
  } catch {
    return null;
  }

  if (!name && !uri) return null;

  // 1. Apple Reverse-DNS URI (e.g. 'com.apple.speech.synthesis.voice.samantha', 'com.apple.voice.compact.en-US.Samantha')
  const appleUriRegex =
    /com\.apple\.(?:speech\.synthesis\.voice|voice\.(?:compact|premium|enhanced)\.[^.]+|eloquence\.[^.]+)\.([A-Za-z]+)/i;
  const appleUriMatch = (uri && uri.match(appleUriRegex)) || (name && name.match(appleUriRegex));
  if (appleUriMatch && appleUriMatch[1]) {
    const candidate = appleUriMatch[1];
    if (!isBlacklisted(candidate)) {
      return toTitleCase(candidate);
    }
  }

  // 2. Azure / Server Speech Neural format: (en-US, AriaNeural) or (en-US, GuyMultilingualNeural)
  const neuralMatch = name.match(/\((?:[a-zA-Z-]+,\s*)?([A-Za-z]+?)(?:Multilingual)?Neural\)/i);
  if (neuralMatch && neuralMatch[1]) {
    const candidate = neuralMatch[1];
    if (!isBlacklisted(candidate)) {
      return toTitleCase(candidate);
    }
  }

  // 3. Microsoft Edge Natural format: 'Microsoft Aria Online (Natural) - English (United States)'
  const msNaturalMatch = name.match(/^Microsoft\s+([A-Za-z]+)(?:\s+Multilingual)?\s+Online\s+\(Natural\)/i);
  if (msNaturalMatch && msNaturalMatch[1]) {
    const candidate = msNaturalMatch[1];
    if (!isBlacklisted(candidate)) {
      return toTitleCase(candidate);
    }
  }

  // 4. Windows Desktop SAPI5 format: 'Microsoft David Desktop - English (United States)'
  const msDesktopMatch = name.match(/^Microsoft\s+([A-Za-z]+)(?:\s+Desktop)?\s*-\s*English/i);
  if (msDesktopMatch && msDesktopMatch[1]) {
    const candidate = msDesktopMatch[1];
    if (!isBlacklisted(candidate)) {
      return toTitleCase(candidate);
    }
  }

  // 5. Apple Named Voices (e.g. 'Samantha', 'Ava (Enhanced)', 'Alex')
  const appleNameMatch = name.match(/^([A-Za-z]+)(?:\s*\((?:Enhanced|Premium|Compact|Natural)\))?$/i);
  if (appleNameMatch && appleNameMatch[1]) {
    const candidate = appleNameMatch[1];
    if (!isBlacklisted(candidate)) {
      if (KNOWN_PERSONA_NAMES.has(candidate.toLowerCase()) || /^[A-Z][a-z]{1,15}$/.test(candidate)) {
        return toTitleCase(candidate);
      }
    }
  }

  // 6. Generic Sanitization Heuristic
  // Strip vendor, descriptors, and locale suffixes to inspect remaining token
  const cleaned = name
    .replace(/^(?:Microsoft|Google|Apple|Android)\s+/i, '')
    .replace(/\s*(?:Online|Natural|Neural|Desktop|Mobile|Multilingual|Enhanced|Premium|Compact|Standard|Synthetic)\b/gi, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s*-\s*English(?:\s*\([^)]*\))?/gi, '')
    .replace(/\s*-\s*[A-Za-z\s]+(?:\s*\([^)]*\))?/gi, '')
    .replace(/[-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned && !isBlacklisted(cleaned)) {
    const tokens = cleaned.split(' ').filter(Boolean);
    if (tokens.length === 1) {
      const candidate = tokens[0];
      if (
        !isBlacklisted(candidate) &&
        (KNOWN_PERSONA_NAMES.has(candidate.toLowerCase()) || /^[A-Z][a-z]{1,15}$/.test(candidate))
      ) {
        return toTitleCase(candidate);
      }
    }
  }

  return null;
}

/**
 * Internal tracker for non-consecutive message randomization.
 */
let lastVoiceMessage: string | null = null;

/**
 * Resets the internal last message tracker. Useful for deterministic testing.
 */
export function resetLastVoiceMessage(): void {
  lastVoiceMessage = null;
}

/**
 * Core randomized selection engine guaranteeing non-consecutive repetitions.
 */
function selectMessage(
  voice: VoiceLike | string | null | undefined,
  callerLastMessage?: string | null
): string {
  const personaName = extractPersonaName(voice);
  const effectiveLastMessage =
    typeof callerLastMessage === 'string'
      ? callerLastMessage
      : callerLastMessage === undefined
      ? lastVoiceMessage
      : null;

  let pool: readonly string[];
  if (personaName) {
    pool = PERSONALIZED_COACH_TEMPLATES.map((tmpl) => tmpl.replace(/\{name\}/g, personaName));
  } else {
    pool = GENERIC_COACH_TEMPLATES;
  }

  const candidates = effectiveLastMessage ? pool.filter((msg) => msg !== effectiveLastMessage) : pool;
  const selectionPool = candidates.length > 0 ? candidates : pool;

  const randomIndex = Math.floor(Math.random() * selectionPool.length);
  const selected = selectionPool[randomIndex] ?? pool[0] ?? '';

  lastVoiceMessage = selected;
  return selected;
}

/**
 * Generates a dynamic test message for a voice, avoiding consecutive repetitions.
 */
export function getVoiceTestMessage(
  voice: VoiceLike | string | null | undefined,
  lastMessage?: string | null
): string {
  return selectMessage(voice, lastMessage);
}

/**
 * Generates a dynamic preview message for a voice, avoiding consecutive repetitions.
 */
export function getVoicePreviewMessage(
  voice: VoiceLike | string | null | undefined,
  lastMessage?: string | null
): string {
  return selectMessage(voice, lastMessage);
}
