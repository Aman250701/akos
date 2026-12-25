import { getDockSafeBottom, getTopBarHeight } from './layout';

export type StickyColorId = 'yellow' | 'pink' | 'blue' | 'green' | 'lavender' | 'slate';

export interface StickyNote {
  id: string;
  text: string;
  color: StickyColorId;
  x: number;
  y: number;
  width: number;
  height: number;
  updatedAt: number;
}

export const STICKY_NOTES_KEY = 'akos_sticky_notes_v1';
export const STICKY_RESET_EVENT = 'akos:sticky-notes-reset';

export const STICKY_COLORS: Array<{
  id: StickyColorId;
  label: string;
  swatch: string;
}> = [
  { id: 'yellow', label: 'Butter', swatch: '#fef08a' },
  { id: 'pink', label: 'Blush', swatch: '#fbcfe8' },
  { id: 'blue', label: 'Sky', swatch: '#bae6fd' },
  { id: 'green', label: 'Mint', swatch: '#bbf7d0' },
  { id: 'lavender', label: 'Lavender', swatch: '#ddd6fe' },
  { id: 'slate', label: 'Charcoal', swatch: '#1e293b' },
];

export const STICKY_DEFAULT_W = 228;
export const STICKY_DEFAULT_H = 180;
export const STICKY_MIN_W = 172;
export const STICKY_MIN_H = 128;
export const STICKY_MAX_W = 420;
export const STICKY_MAX_H = 380;

export function clampStickyPosition(
  x: number,
  y: number,
  width = STICKY_DEFAULT_W,
  height = STICKY_DEFAULT_H,
): { x: number; y: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 760;
  const minY = getTopBarHeight() + 8;
  const maxX = Math.max(8, vw - width - 8);
  const maxY = Math.max(minY, vh - getDockSafeBottom() - height - 8);
  return {
    x: Math.round(Math.max(8, Math.min(maxX, x))),
    y: Math.round(Math.max(minY, Math.min(maxY, y))),
  };
}

export function loadStickyNotes(): StickyNote[] {
  try {
    const raw = localStorage.getItem(STICKY_NOTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (n): n is StickyNote =>
        n &&
        typeof n.id === 'string' &&
        typeof n.text === 'string' &&
        typeof n.x === 'number' &&
        typeof n.y === 'number',
    );
  } catch {
    return [];
  }
}

export function saveStickyNotes(notes: StickyNote[]): void {
  try {
    localStorage.setItem(STICKY_NOTES_KEY, JSON.stringify(notes));
  } catch {
    // Ignore quota errors
  }
}

export function createStickyNote(x: number, y: number, color: StickyColorId = 'yellow'): StickyNote {
  const pos = clampStickyPosition(x, y, STICKY_DEFAULT_W, STICKY_DEFAULT_H);
  return {
    id: `sticky-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    text: '',
    color,
    x: pos.x,
    y: pos.y,
    width: STICKY_DEFAULT_W,
    height: STICKY_DEFAULT_H,
    updatedAt: Date.now(),
  };
}
