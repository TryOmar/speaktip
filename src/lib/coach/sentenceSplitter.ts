/**
 * Split a paragraph or long spoken stream into individual atomic sentences/clauses.
 * 
 * 1. Splits on sentence-ending punctuation [.!?]+.
 * 2. If any resulting sentence exceeds maxWords (default 18), splits on spoken
 *    discourse markers and conjunctions (e.g. ', and ', ', but ', ' because ', ' which means ', etc.).
 */
export function splitIntoAtomicSentences(text: string, maxWords: number = 18): string[] {
  const stripped = text.trim();
  if (!stripped) {
    return [];
  }

  // 1. First pass: split on punctuation if present
  const rawSentences = stripped
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const conjunctionPattern = new RegExp(
    '\\s*(?:,\\s*(?:and|but|so|however|because|or)|\\s+\\b(?:and then|so basically|because of that|which means|however|therefore)\\b)\\s*',
    'i'
  );

  const atomicSentences: string[] = [];

  for (const sentence of rawSentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) {
      atomicSentences.push(sentence);
    } else {
      // Split by discourse markers/conjunctions
      const clauses = sentence
        .split(conjunctionPattern)
        .map((c) => c.trim())
        .filter(Boolean);

      if (clauses.length === 0) {
        atomicSentences.push(sentence);
      } else {
        for (const clause of clauses) {
          if (clause) {
            atomicSentences.push(clause);
          }
        }
      }
    }
  }

  return atomicSentences;
}
