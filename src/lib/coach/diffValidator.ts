/**
 * Returns true if the only difference between original and corrected is punctuation or casing.
 */
export function isPunctuationOnlyDiff(original: string, corrected: string): boolean {
  const cleanOrig = original.replace(/[^a-zA-Z0-9\s]/g, '').toLowerCase().trim().split(/\s+/).join(' ');
  const cleanCorr = corrected.replace(/[^a-zA-Z0-9\s]/g, '').toLowerCase().trim().split(/\s+/).join(' ');
  return cleanOrig === cleanCorr;
}

/**
 * Extract and isolate valid JSON content from markdown code fences or conversational text.
 */
export function cleanJsonStr(raw: string): string {
  let stripped = raw.trim();
  if (stripped.startsWith('```')) {
    stripped = stripped.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    return stripped.slice(start, end + 1);
  }
  return stripped;
}
