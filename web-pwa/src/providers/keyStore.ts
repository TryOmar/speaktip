export type KeyScope = 'local' | 'session';

export interface StoredSecret {
  value: string;
  scope: KeyScope;
}

const KEY_PREFIX = 'speaktip.secret.v1.';

export function saveProviderKey(providerId: string, apiKey: string, scope: KeyScope): void {
  const storageKey = KEY_PREFIX + providerId;
  clearProviderKey(providerId);
  const trimmed = apiKey.trim();
  if (!trimmed) return;
  try {
    const target = scope === 'session' ? window.sessionStorage : window.localStorage;
    target.setItem(storageKey, trimmed);
  } catch {
    // ignore quota errors
  }
}

export function loadProviderKey(providerId: string): StoredSecret | null {
  const storageKey = KEY_PREFIX + providerId;
  try {
    const sessionVal = window.sessionStorage.getItem(storageKey);
    if (sessionVal) return { value: sessionVal, scope: 'session' };
    const localVal = window.localStorage.getItem(storageKey);
    if (localVal) return { value: localVal, scope: 'local' };
  } catch {
    // ignore storage access issues
  }
  return null;
}

export function clearProviderKey(providerId: string): void {
  const storageKey = KEY_PREFIX + providerId;
  try {
    window.sessionStorage.removeItem(storageKey);
    window.localStorage.removeItem(storageKey);
  } catch {
    // ignore
  }
}
