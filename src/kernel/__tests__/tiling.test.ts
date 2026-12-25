import { describe, expect, it } from 'vitest';
import { computeTiledLayout } from '../tiling';

const AREA = { left: 0, top: 38, width: 1280, height: 650 };

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

describe('computeTiledLayout', () => {
  it('returns non-overlapping bounds inside safe area for 1 to 5 windows', () => {
    expect(computeTiledLayout(0, AREA)).toEqual([]);
    for (const n of [1, 2, 3, 4, 5]) {
      const rects = computeTiledLayout(n, AREA, 8);
      expect(rects).toHaveLength(n);
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        expect(r.x).toBeGreaterThanOrEqual(8);
        expect(r.y).toBeGreaterThanOrEqual(38 + 8);
        expect(r.x + r.width).toBeLessThanOrEqual(1280 - 8);
        expect(r.y + r.height).toBeLessThanOrEqual(38 + 650 - 8);
        for (let j = i + 1; j < rects.length; j++) {
          expect(overlaps(r, rects[j])).toBe(false);
        }
      }
    }
  });
});
