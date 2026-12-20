import { isPunctuationOnlyDiff } from '@engine/coach/diffValidator';
import type { CoachingResult, DiffSpan, RegisterMode } from './types';

interface RuleEntry {
  pattern: RegExp;
  replace: string;
  badLabel: (m: string) => string;
  category: string;
  why: string;
  native?: Partial<Record<RegisterMode, string>>;
}

const RULES: RuleEntry[] = [
  {
    pattern: /\b(am|is|are)\s+working\s+(here\s+)?since\b/gi,
    replace: 'have been working $2for',
    badLabel: (m) => m,
    category: 'Verb Tense',
    why: 'Use "have been working" with "for" for an action that started in the past and continues now.',
  },
  {
    pattern: /\bdiscuss\s+about\b/gi,
    replace: 'discuss',
    badLabel: (m) => m,
    category: 'Preposition',
    why: '"Discuss" takes a direct object without "about".',
  },
  {
    pattern: /\bexplain\s+me\b/gi,
    replace: 'explain to me',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Say "explain to me" or "walk me through" rather than "explain me".',
  },
  {
    pattern: /\bhave\s+went\b/gi,
    replace: 'went',
    badLabel: (m) => m,
    category: 'Verb Tense',
    why: 'Use simple past "went" (or "have gone" without a finished past time).',
  },
  {
    pattern: /\bdidn'?t\s+went\b/gi,
    replace: "didn't go",
    badLabel: (m) => m,
    category: 'Verb Tense',
    why: 'After "didn\'t", always use the base verb ("go", not "went").',
  },
  {
    pattern: /\b(she|he|it)\s+don'?t\b/gi,
    replace: "$1 doesn't",
    badLabel: (m) => m,
    category: 'Grammar',
    why: 'Use "doesn\'t" with he, she, or it.',
  },
  {
    pattern: /\bin\s+yesterday\b/gi,
    replace: 'yesterday',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Drop "in" before time words like "yesterday", "today", or "tomorrow".',
  },
  {
    pattern: /\bon\s+tomorrow\b/gi,
    replace: 'tomorrow',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Say "tomorrow" directly with no "on" before it.',
  },
  {
    pattern: /\bat\s+last\s+night\b/gi,
    replace: 'last night',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Drop "at" before "last night".',
  },
  {
    pattern: /\bgo\s+to\s+home\b/gi,
    replace: 'go home',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Use "go home" directly with no "to".',
  },
  {
    pattern: /\bI\s+am\s+agree\b/gi,
    replace: 'I agree',
    badLabel: (m) => m,
    category: 'Grammar',
    why: '"Agree" is a verb, so say "I agree" rather than "I am agree".',
  },
  {
    pattern: /\bmore\s+better\b/gi,
    replace: 'much better',
    badLabel: (m) => m,
    category: 'Grammar',
    why: 'Avoid double comparatives. Say "better" or "much better".',
  },
  {
    pattern: /\bmore\s+easier\b/gi,
    replace: 'easier',
    badLabel: (m) => m,
    category: 'Grammar',
    why: 'Avoid double comparatives. Say "easier" or "much easier".',
  },
  {
    pattern: /\blisten\s+(music|the\s+music|a\s+podcast|podcasts)\b/gi,
    replace: 'listen to $1',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Always follow "listen" with "to" before what you hear.',
  },
  {
    pattern: /\bdepend\s+of\b/gi,
    replace: 'depend on',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Use "depend on", not "depend of".',
  },
  {
    pattern: /\breturn\s+back\b/gi,
    replace: 'return',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: '"Return" already means go back, so "back" is redundant.',
  },
  {
    pattern: /\binformations\b/gi,
    replace: 'information',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: '"Information" is uncountable in English (say "some information" or "details").',
  },
  {
    pattern: /\badvices\b/gi,
    replace: 'advice',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: '"Advice" is uncountable (say "some advice" or "a piece of advice").',
  },
  {
    pattern: /\bfeedbacks\b/gi,
    replace: 'feedback',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: '"Feedback" is uncountable (say "some feedback" or "comments").',
  },
  {
    pattern: /\bequipments\b/gi,
    replace: 'equipment',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: '"Equipment" is uncountable in English.',
  },
  {
    pattern: /\bpeoples\b/gi,
    replace: 'people',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: '"People" is already plural.',
  },
  {
    pattern: /\bresearch(es)\b/gi,
    replace: 'research',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: '"Research" is uncountable (say "studies" for plural).',
  },
  {
    pattern: /\bsince\s+(\d+|two|three|four|five|six|many|a\s+few)\s+(year|years|month|months|week|weeks|day|days|hour|hours)\b/gi,
    replace: 'for $1 $2',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Use "for" with a length of time, and "since" with a starting point.',
  },
  {
    pattern: /\bevery\s+day\s+I\s+am\s+going\b/gi,
    replace: 'every day I go',
    badLabel: (m) => m,
    category: 'Verb Tense',
    why: 'Use simple present ("go") for habits and daily routines.',
  },
  {
    pattern: /\bmarry\s+with\b/gi,
    replace: 'marry',
    badLabel: (m) => m,
    category: 'Preposition',
    why: 'Say "marry someone" or "get married to someone".',
  },
  {
    pattern: /\bone\s+of\s+my\s+(friend|colleague|manager|teacher)\b/gi,
    replace: 'one of my $1s',
    badLabel: (m) => m,
    category: 'Grammar',
    why: 'After "one of my", use the plural noun.',
  },
  {
    pattern: /\bvery\s+much\s+good\b/gi,
    replace: 'really good',
    badLabel: (m) => m,
    category: 'Word Choice',
    why: 'Say "really good" or "very good" instead of "very much good".',
  },
];

const REGISTER_PHRASES: Array<{ match: RegExp; casual: string; workplace: string; native: string }> = [
  {
    match: /\bwe need to discuss\b/gi,
    casual: 'we should talk through',
    workplace: 'we should align on',
    native: 'let us circle back on',
  },
  {
    match: /\bI want to ask\b/gi,
    casual: 'quick question',
    workplace: 'I wanted to check on',
    native: 'could I pick your brain on',
  },
  {
    match: /\bI will send\b/gi,
    casual: "I'll send",
    workplace: "I'll share",
    native: "I'll drop over",
  },
  {
    match: /\bstopped by\b/gi,
    casual: 'went to',
    workplace: 'visited',
    native: 'swung by',
  },
];

function countFillers(text: string): number {
  const m = text.match(/\b(um|uh|er|ah|basically|literally|you know|kind of|sort of)\b/gi);
  return m ? m.length : 0;
}

function polishNative(text: string, register: RegisterMode): string {
  let out = text;
  for (const p of REGISTER_PHRASES) {
    out = out.replace(p.match, p[register]);
  }
  return out;
}

export function analyzeOffline(rawText: string, register: RegisterMode): CoachingResult {
  const t0 = performance.now();
  const trimmed = rawText.trim();
  const fillerCount = countFillers(trimmed);
  let corrected = trimmed;
  const diffs: DiffSpan[] = [];

  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    const match = rule.pattern.exec(corrected);
    if (match) {
      const bad = match[0];
      rule.pattern.lastIndex = 0;
      const next = corrected.replace(rule.pattern, rule.replace);
      const good = bad.replace(new RegExp(rule.pattern.source, 'i'), rule.replace);
      diffs.push({ bad, good, category: rule.category, why: rule.why });
      corrected = next;
    }
  }

  // Gentle capitalization and trailing period
  if (corrected.length > 0) {
    corrected = corrected[0].toUpperCase() + corrected.slice(1);
    if (!/[.!?]$/.test(corrected)) corrected += '.';
  }

  const isAccurate = diffs.length === 0 || isPunctuationOnlyDiff(trimmed, corrected);
  const nativeUpgrade = polishNative(corrected, register);
  const firstDiff = diffs[0];
  let tip = firstDiff
    ? firstDiff.why
    : 'No common pattern matched. Connect a free Groq or Gemini key for full grammar coaching.';
  if (isAccurate && fillerCount >= 2) {
    tip = `No common pattern matched, and ${fillerCount} filler words noticed. Pause briefly instead.`;
  }

  return {
    isAccurate,
    correctedText: isAccurate ? trimmed : corrected,
    nativeUpgrade: isAccurate ? (nativeUpgrade !== trimmed ? nativeUpgrade : corrected) : nativeUpgrade,
    category: firstDiff ? firstDiff.category : fillerCount >= 2 ? 'Pacing' : 'Basic Check',
    tip,
    diffs: isAccurate ? [] : diffs,
    tierUsed: 'offline',
    latencyMs: Math.max(1, Math.round(performance.now() - t0)),
    fillerCount,
  };
}
