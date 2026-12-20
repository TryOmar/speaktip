export interface DiffToken {
  text: string;
  changed: boolean;
}

function normWord(w: string): string {
  return w.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, '');
}

/**
 * Lightweight word-level LCS diff so feedback cards show clean
 * typographic differences without heavy colored boxes.
 */
export function buildWordDiff(original: string, corrected: string): {
  origTokens: DiffToken[];
  corrTokens: DiffToken[];
} {
  const a = original.trim().split(/\s+/).filter(Boolean);
  const b = corrected.trim().split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (normWord(a[i]) === normWord(b[j])) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const keepA = new Array<boolean>(m).fill(false);
  const keepB = new Array<boolean>(n).fill(false);
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (normWord(a[i]) === normWord(b[j])) {
      keepA[i] = true;
      keepB[j] = true;
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }

  return {
    origTokens: a.map((text, idx) => ({ text, changed: !keepA[idx] })),
    corrTokens: b.map((text, idx) => ({ text, changed: !keepB[idx] })),
  };
}
