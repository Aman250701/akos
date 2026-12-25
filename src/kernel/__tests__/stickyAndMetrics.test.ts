import { describe, expect, it } from 'vitest';
import { formatRamCompact } from '../systemInfo';
import {
  STICKY_COLORS,
  clampStickyPosition,
  createStickyNote,
} from '../stickyNotes';

describe('sticky notes and compact metrics helpers', () => {
  it('formats compact RAM strings for MB and GB values', () => {
    expect(formatRamCompact(48 * 1024 * 1024)).toBe('48M');
    expect(formatRamCompact(512 * 1024)).toBe('1M');
    expect(formatRamCompact(1.5 * 1024 * 1024 * 1024)).toBe('1.5G');
  });

  it('creates sticky notes with valid color options and clamped coordinates', () => {
    expect(STICKY_COLORS.length).toBeGreaterThanOrEqual(6);
    const note = createStickyNote(-100, -50, 'pink');
    expect(note.color).toBe('pink');
    expect(note.x).toBeGreaterThanOrEqual(8);
    expect(note.y).toBeGreaterThanOrEqual(40);
    const clamped = clampStickyPosition(99999, 99999, 228, 180);
    expect(clamped.x).toBeLessThan(1280);
    expect(clamped.y).toBeLessThan(760);
  });
});
