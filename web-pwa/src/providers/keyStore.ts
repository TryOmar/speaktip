export type KeyScope = 'local' | 'session';

export interface StoredKeyPool {
  keys: string[];
  scope: KeyScope;
}

const LEGACY_PREFIX = 'speaktip.secret.v1.';
const POOL_PREFIX = 'speaktip.secret.v2.';

const RATE_LIMIT_COOLDOWN_MS = 45_000;
const AUTH_ERROR_COOLDOWN_MS = 10 * 60_000;
const TRANSIENT_COOLDOWN_MS = 15_000;

export function fingerprintKey(key: string): string {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function maskApiKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return '••••••••';
  const head = k.slice(0, 4);
  const tail = k.slice(-4);
  return `${head}••••${tail}`;
}

export function parseKeyInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function dedupeKeys(keys: string[]): string[] {
  return Array.from(new Set(keys.map((k) => k.trim()).filter(Boolean)));
}

function readPoolFromStorage(storage: Storage, providerId: string): string[] | null {
  const raw = storage.getItem(POOL_PREFIX + providerId);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return dedupeKeys(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // ignore malformed entry
  }
  return null;
}

export function loadProviderKeys(providerId: string): StoredKeyPool {
  try {
    const localPool = readPoolFromStorage(window.localStorage, providerId);
    if (localPool && localPool.length > 0) return { keys: localPool, scope: 'local' };

    const sessionPool = readPoolFromStorage(window.sessionStorage, providerId);
    if (sessionPool && sessionPool.length > 0) {
      // Promote any legacy session-only keys to localStorage so they stay saved across reloads
      saveProviderKeys(providerId, sessionPool, 'local');
      return { keys: sessionPool, scope: 'local' };
    }

    // Migrate legacy v1 single-key entry transparently
    const localLegacy = window.localStorage.getItem(LEGACY_PREFIX + providerId);
    if (localLegacy?.trim()) return { keys: [localLegacy.trim()], scope: 'local' };

    const sessionLegacy = window.sessionStorage.getItem(LEGACY_PREFIX + providerId);
    if (sessionLegacy?.trim()) {
      saveProviderKeys(providerId, [sessionLegacy.trim()], 'local');
      return { keys: [sessionLegacy.trim()], scope: 'local' };
    }
  } catch {
    // ignore storage access issues
  }
  return { keys: [], scope: 'local' };
}

export function saveProviderKeys(providerId: string, keys: string[], scope: KeyScope): string[] {
  const cleaned = dedupeKeys(keys);
  clearProviderKeys(providerId);
  if (cleaned.length === 0) return [];
  try {
    const target = scope === 'session' ? window.sessionStorage : window.localStorage;
    target.setItem(POOL_PREFIX + providerId, JSON.stringify(cleaned));
  } catch {
    // ignore quota errors
  }
  return cleaned;
}

export function clearProviderKeys(providerId: string): void {
  try {
    window.sessionStorage.removeItem(POOL_PREFIX + providerId);
    window.localStorage.removeItem(POOL_PREFIX + providerId);
    window.sessionStorage.removeItem(LEGACY_PREFIX + providerId);
    window.localStorage.removeItem(LEGACY_PREFIX + providerId);
  } catch {
    // ignore
  }
}

export type KeyFailureKind = 'rate-limit' | 'auth' | 'transient';

export class KeyBalancer {
  private cooldowns = new Map<string, number>();
  private cursors = new Map<string, number>();

  public isCoolingDown(providerId: string, apiKey: string, now = Date.now()): boolean {
    const until = this.cooldowns.get(`${providerId}:${fingerprintKey(apiKey)}`) ?? 0;
    return until > now;
  }

  public markFailure(
    providerId: string,
    apiKey: string,
    kind: KeyFailureKind,
    retryAfterMs?: number,
    now = Date.now()
  ): void {
    const mapKey = `${providerId}:${fingerprintKey(apiKey)}`;
    if (kind === 'auth') {
      this.cooldowns.set(mapKey, now + AUTH_ERROR_COOLDOWN_MS);
      return;
    }
    if (kind === 'rate-limit') {
      const wait =
        retryAfterMs && retryAfterMs > 0
          ? Math.min(Math.max(retryAfterMs, 5_000), 90_000)
          : RATE_LIMIT_COOLDOWN_MS;
      this.cooldowns.set(mapKey, now + wait);
      return;
    }
    this.cooldowns.set(mapKey, now + TRANSIENT_COOLDOWN_MS);
  }

  public markSuccess(providerId: string, apiKey: string): void {
    this.cooldowns.delete(`${providerId}:${fingerprintKey(apiKey)}`);
  }

  public getCandidateOrder(providerId: string, keys: string[], now = Date.now()): string[] {
    const cleaned = dedupeKeys(keys);
    if (cleaned.length <= 1) return cleaned;
    const cursor = this.cursors.get(providerId) ?? 0;
    const start = cursor % cleaned.length;
    this.cursors.set(providerId, (start + 1) % cleaned.length);
    const rotated = [...cleaned.slice(start), ...cleaned.slice(0, start)];
    const healthy = rotated.filter((k) => !this.isCoolingDown(providerId, k, now));
    const cooling = rotated.filter((k) => this.isCoolingDown(providerId, k, now));
    return [...healthy, ...cooling];
  }
}

export const aiKeyBalancer = new KeyBalancer();
export const ttsKeyBalancer = new KeyBalancer();

export function classifyHttpStatus(status: number): KeyFailureKind {
  if (status === 429) return 'rate-limit';
  if (status === 401 || status === 403) return 'auth';
  return 'transient';
}

export function parseRetryAfterMs(res: Response): number | undefined {
  const header = res.headers.get('retry-after');
  if (!header) return undefined;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs > 0) return secs * 1000;
  return undefined;
}
