export interface BrowserBookmark {
  label: string;
  target: string;
}

export interface BrowserHistoryItem {
  target: string;
  title: string;
  visitedAt: number;
}

export const NEWTAB_URL = 'akos://newtab';
export const BROWSER_BOOKMARKS_KEY = 'akos_browser_bookmarks_v1';
export const BROWSER_HISTORY_KEY = 'akos_browser_history_v1';

export const DEFAULT_BOOKMARKS: BrowserBookmark[] = [
  { label: 'Welcome.md', target: 'vfs:///home/user/Desktop/Welcome.md' },
  { label: 'Architecture', target: 'vfs:///home/user/Documents/AKOS Architecture.md' },
  { label: 'Wikipedia', target: 'https://en.m.wikipedia.org/wiki/Alpine_Linux' },
  { label: 'v86 Project', target: 'https://copy.sh/v86/' },
  { label: 'MDN Docs', target: 'https://developer.mozilla.org/' },
  { label: 'Alpine Wiki', target: 'https://wiki.alpinelinux.org/' },
];

export type NormalizedAddress =
  | { kind: 'navigate'; target: string }
  | { kind: 'search'; query: string; searchUrl: string };

export function normalizeAddressInput(raw: string): NormalizedAddress {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'about:newtab' || trimmed === 'newtab' || trimmed === NEWTAB_URL) {
    return { kind: 'navigate', target: NEWTAB_URL };
  }
  if (trimmed.startsWith('/')) {
    return { kind: 'navigate', target: `vfs://${trimmed}` };
  }
  if (/^(vfs|https?):\/\//i.test(trimmed)) {
    return { kind: 'navigate', target: trimmed };
  }
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return { kind: 'navigate', target: `http://${trimmed}` };
  }
  // Treat strings without dots or containing whitespace as web searches
  if (/\s/.test(trimmed) || !trimmed.includes('.')) {
    return {
      kind: 'search',
      query: trimmed,
      searchUrl: `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`,
    };
  }
  return { kind: 'navigate', target: `https://${trimmed}` };
}

export function deriveTabTitle(target: string): string {
  if (!target || target === NEWTAB_URL) return 'New Tab';
  if (target.startsWith('vfs://')) {
    const p = target.slice('vfs://'.length);
    const parts = p.split('/').filter(Boolean);
    return parts[parts.length - 1] || p || 'Local File';
  }
  try {
    const u = new URL(target);
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return target;
  }
}

export function loadBookmarks(): BrowserBookmark[] {
  try {
    const raw = localStorage.getItem(BROWSER_BOOKMARKS_KEY);
    if (!raw) return DEFAULT_BOOKMARKS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_BOOKMARKS;
    const clean = parsed.filter(
      (b): b is BrowserBookmark =>
        b && typeof b.label === 'string' && typeof b.target === 'string' && b.target.trim().length > 0,
    );
    return clean.length > 0 ? clean : DEFAULT_BOOKMARKS;
  } catch {
    return DEFAULT_BOOKMARKS;
  }
}

export function saveBookmarks(list: BrowserBookmark[]): void {
  try {
    localStorage.setItem(BROWSER_BOOKMARKS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}

export function loadHistory(): BrowserHistoryItem[] {
  try {
    const raw = localStorage.getItem(BROWSER_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (h): h is BrowserHistoryItem =>
          h && typeof h.target === 'string' && typeof h.title === 'string' && typeof h.visitedAt === 'number',
      )
      .slice(0, 30);
  } catch {
    return [];
  }
}

export function saveHistory(items: BrowserHistoryItem[]): void {
  try {
    localStorage.setItem(BROWSER_HISTORY_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // Ignore storage errors
  }
}
