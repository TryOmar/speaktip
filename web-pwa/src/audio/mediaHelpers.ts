export interface WordSpan {
  text: string;
  norm: string;
  start: number;
  end: number;
}

const CONTRACTION_MAP: Record<string, string> = {
  "i'm": 'im',
  "don't": 'dont',
  "didn't": 'didnt',
  "can't": 'cant',
  "won't": 'wont',
  "isn't": 'isnt',
  "aren't": 'arent',
  "wasn't": 'wasnt',
  "weren't": 'werent',
  "i've": 'ive',
  "i'll": 'ill',
  "we're": 'were',
  "they're": 'theyre',
  "you're": 'youre',
  "it's": 'its',
  "that's": 'thats',
  "there's": 'theres',
  "we've": 'weve',
  "shouldn't": 'shouldnt',
  "wouldn't": 'wouldnt',
  "couldn't": 'couldnt',
};

export function normToken(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9']+/g, '').replace(/^'+|'+$/g, '');
  return CONTRACTION_MAP[cleaned] ?? cleaned.replace(/'/g, '');
}

export function buildTargetWordSpans(sentence: string): WordSpan[] {
  const spans: WordSpan[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sentence)) !== null) {
    spans.push({
      text: m[0],
      norm: normToken(m[0]),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return spans;
}

/**
 * Bounded lookahead matcher (max 3 tokens ahead) so repeated short words
 * like "the", "a", or "to" never jump the cursor across the whole sentence.
 */
export function matchInterimBounded(
  targets: WordSpan[],
  interimText: string,
  prevCursor: number,
  lookahead = 3
): { cursor: number; matched: Set<number>; skipped: Set<number> } {
  const spoken = interimText
    .split(/\s+/)
    .map(normToken)
    .filter(Boolean);

  let cursor = 0;
  const matched = new Set<number>();
  const skipped = new Set<number>();

  for (const w of spoken) {
    if (cursor >= targets.length) break;
    const maxIdx = Math.min(targets.length - 1, cursor + lookahead);
    let found = -1;
    for (let i = cursor; i <= maxIdx; i++) {
      if (targets[i].norm && targets[i].norm === w) {
        found = i;
        break;
      }
    }
    if (found !== -1) {
      for (let k = cursor; k < found; k++) skipped.add(k);
      matched.add(found);
      cursor = found + 1;
    }
  }

  // Keep cursor from jumping backwards slightly on interim recognition flicker
  const effectiveCursor = Math.max(cursor, prevCursor);
  return { cursor: Math.min(effectiveCursor, targets.length), matched, skipped };
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // ignore unsupported query
    }
  }
  return '';
}

export function formatDurationSec(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  return `${sec.toFixed(1)}s`;
}

export function findWordIndexAtChar(spans: WordSpan[], charIndex: number): number {
  for (let i = 0; i < spans.length; i++) {
    if (charIndex >= spans[i].start && charIndex < spans[i].end) return i;
    if (i < spans.length - 1 && charIndex >= spans[i].end && charIndex < spans[i + 1].start) {
      return i;
    }
  }
  if (spans.length && charIndex >= spans[spans.length - 1].start) return spans.length - 1;
  return -1;
}
