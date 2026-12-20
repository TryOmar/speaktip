import { useSyncExternalStore } from 'react';

type Listener = () => void;

export interface PreferenceStore<T> {
  readonly key: string;
  readonly fallback: T;
  readonly read: () => T;
  readonly write: (value: T) => void;
  readonly subscribe: (listener: Listener) => () => void;
  readonly getServerSnapshot: () => T;
}

/**
 * localStorage-backed store consumed through `useSyncExternalStore`.
 *
 * Reading a preference this way avoids useEffect + setState entirely: the
 * server snapshot matches the SSR default, so hydration never sees a
 * client/server mismatch, and the value stays live when another tab (or the
 * settings page) writes to the same key.
 */
function createPreferenceStore<T>(
  key: string,
  fallback: T,
  decode: (raw: string) => T,
  encode: (value: T) => string
): PreferenceStore<T> {
  const listeners = new Set<Listener>();
  // Cache the decoded value per raw string so getSnapshot stays
  // referentially stable between React's repeated reads.
  let cache: { raw: string | null; value: T } | null = null;

  const read = (): T => {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    if (!cache || cache.raw !== raw) {
      cache = { raw, value: raw === null ? fallback : decode(raw) };
    }
    return cache.value;
  };

  const write = (value: T): void => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, encode(value));
    for (const listener of listeners) listener();
  };

  const subscribe = (listener: Listener): (() => void) => {
    listeners.add(listener);
    const handleStorageEvent = (event: StorageEvent) => {
      if (event.key === key || event.key === null) listener();
    };
    window.addEventListener('storage', handleStorageEvent);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', handleStorageEvent);
    };
  };

  const getServerSnapshot = (): T => fallback;

  return { key, fallback, read, write, subscribe, getServerSnapshot };
}

export const backendStore = createPreferenceStore<string>(
  'voice_coach_backend',
  'groq',
  (raw) => raw || 'groq',
  (value) => value
);

export const modelStore = createPreferenceStore<string>(
  'voice_coach_model',
  'qwen/qwen3.8-27b',
  (raw) => raw || 'qwen/qwen3.8-27b',
  (value) => value
);

export const langStore = createPreferenceStore<string>(
  'voice_coach_lang',
  'en-US',
  (raw) => raw || 'en-US',
  (value) => value
);

export const soundStore = createPreferenceStore<boolean>(
  'voice_coach_sound',
  true,
  (raw) => raw !== 'false',
  (value) => (value ? 'true' : 'false')
);

export const coachModeStore = createPreferenceStore<string>(
  'voice_coach_mode',
  'conversational',
  (raw) => raw || 'conversational',
  (value) => value
);

export function usePreference<T>(
  store: PreferenceStore<T>
): { value: T; set: (value: T) => void } {
  const value = useSyncExternalStore(
    store.subscribe,
    store.read,
    store.getServerSnapshot
  );
  return { value, set: store.write };
}

export type AppTheme = 'dark' | 'light';

function readTheme(): AppTheme {
  return document.documentElement.dataset.theme === 'light'
    ? 'light'
    : 'dark';
}

function subscribeToTheme(listener: Listener): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return () => observer.disconnect();
}

/**
 * Tracks the theme applied by the layout boot script / navbar toggle.
 * The server snapshot renders 'dark', matching the SSR default.
 */
export function useTheme(): AppTheme {
  return useSyncExternalStore(subscribeToTheme, readTheme, () => 'dark');
}