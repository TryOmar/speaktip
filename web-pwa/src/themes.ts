import type { ThemeMode } from './types';

export interface ThemeMeta {
  id: ThemeMode;
  name: string;
  polarity: 'light' | 'dark';
  canvas: string;
  surface: string;
  elevated: string;
  accent: string;
  accentInk: string;
}

export const THEME_LIST: ThemeMeta[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    polarity: 'dark',
    canvas: '#0B0A09',
    surface: '#121110',
    elevated: '#1B1917',
    accent: '#F06A4A',
    accentInk: '#0B0A09',
  },
  {
    id: 'paper',
    name: 'Paper',
    polarity: 'light',
    canvas: '#FAF6EF',
    surface: '#F3EDE3',
    elevated: '#FFFFFF',
    accent: '#CC4728',
    accentInk: '#FAF6EF',
  },
  {
    id: 'forest',
    name: 'Forest',
    polarity: 'dark',
    canvas: '#0D1511',
    surface: '#131F19',
    elevated: '#1A2A22',
    accent: '#6EE7A8',
    accentInk: '#0D1511',
  },
  {
    id: 'slate',
    name: 'Slate',
    polarity: 'dark',
    canvas: '#0E1319',
    surface: '#141B24',
    elevated: '#1C2531',
    accent: '#60A5FA',
    accentInk: '#0E1319',
  },
  {
    id: 'sepia',
    name: 'Sepia',
    polarity: 'light',
    canvas: '#F2E9D8',
    surface: '#EAE0CC',
    elevated: '#FAF4E8',
    accent: '#B45309',
    accentInk: '#FAF4E8',
  },
];

export const THEME_MAP: Record<ThemeMode, ThemeMeta> = Object.fromEntries(
  THEME_LIST.map((t) => [t.id, t])
) as Record<ThemeMode, ThemeMeta>;

const LAST_DARK_KEY = 'speaktip-last-dark';
const LAST_LIGHT_KEY = 'speaktip-last-light';

export function normalizeThemeId(raw: string | null | undefined): ThemeMode | null {
  if (raw === 'dark') return 'obsidian';
  if (raw === 'light') return 'paper';
  if (raw && raw in THEME_MAP) return raw as ThemeMode;
  return null;
}

export function applyThemeToDom(theme: ThemeMode): void {
  const meta = THEME_MAP[theme] || THEME_MAP.obsidian;
  document.documentElement.setAttribute('data-theme', meta.id);
  document.documentElement.style.colorScheme = meta.polarity;
  let metaTag = document.querySelector('meta[name="theme-color"]');
  if (!metaTag) {
    metaTag = document.createElement('meta');
    metaTag.setAttribute('name', 'theme-color');
    document.head.appendChild(metaTag);
  }
  metaTag.setAttribute('content', meta.canvas);
  try {
    localStorage.setItem('speaktip-theme', meta.id);
    if (meta.polarity === 'dark') localStorage.setItem(LAST_DARK_KEY, meta.id);
    else localStorage.setItem(LAST_LIGHT_KEY, meta.id);
  } catch {
    // ignore storage quota errors
  }
}

export function getToggleTargetTheme(current: ThemeMode): ThemeMode {
  const meta = THEME_MAP[current] || THEME_MAP.obsidian;
  try {
    if (meta.polarity === 'dark') {
      const last = normalizeThemeId(localStorage.getItem(LAST_LIGHT_KEY));
      if (last && THEME_MAP[last].polarity === 'light') return last;
      return 'paper';
    }
    const last = normalizeThemeId(localStorage.getItem(LAST_DARK_KEY));
    if (last && THEME_MAP[last].polarity === 'dark') return last;
    return 'obsidian';
  } catch {
    return meta.polarity === 'dark' ? 'paper' : 'obsidian';
  }
}
