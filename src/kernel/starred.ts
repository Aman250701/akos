const STARRED_KEY = 'akos_starred_paths_v1';

export function getStarredPaths(): string[] {
  try {
    const raw = window.localStorage.getItem(STARRED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

export function isStarredPath(path: string): boolean {
  return getStarredPaths().includes(path);
}

export function toggleStarredPath(path: string): string[] {
  const cur = getStarredPaths();
  const next = cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path];
  try {
    window.localStorage.setItem(STARRED_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}
