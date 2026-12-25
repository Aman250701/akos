import type { WindowBounds } from './types';

/**
 * Computes non-overlapping master-stack / grid tile rectangles inside `area`.
 * - 1 window: full area
 * - 2 windows: 50/50 split
 * - 3 windows: master left (52%), 2 stacked right
 * - 4 windows: 2x2 grid
 * - 5+: master left (50%), vertical stack right
 */
export function computeTiledLayout(
  count: number,
  area: { left: number; top: number; width: number; height: number },
  gap = 8,
): WindowBounds[] {
  if (count <= 0) return [];
  const x0 = area.left + gap;
  const y0 = area.top + gap;
  const w = Math.max(200, area.width - gap * 2);
  const h = Math.max(200, area.height - gap * 2);

  if (count === 1) {
    return [{ x: Math.round(x0), y: Math.round(y0), width: Math.round(w), height: Math.round(h) }];
  }

  if (count === 2) {
    const colW = Math.floor((w - gap) / 2);
    return [
      { x: Math.round(x0), y: Math.round(y0), width: colW, height: Math.round(h) },
      { x: Math.round(x0 + colW + gap), y: Math.round(y0), width: Math.round(w - colW - gap), height: Math.round(h) },
    ];
  }

  if (count === 4) {
    const colW = Math.floor((w - gap) / 2);
    const colW2 = Math.round(w - colW - gap);
    const rowH = Math.floor((h - gap) / 2);
    const rowH2 = Math.round(h - rowH - gap);
    return [
      { x: Math.round(x0), y: Math.round(y0), width: colW, height: rowH },
      { x: Math.round(x0 + colW + gap), y: Math.round(y0), width: colW2, height: rowH },
      { x: Math.round(x0), y: Math.round(y0 + rowH + gap), width: colW, height: rowH2 },
      { x: Math.round(x0 + colW + gap), y: Math.round(y0 + rowH + gap), width: colW2, height: rowH2 },
    ];
  }

  // 3 or 5+: master left, vertical stack right
  const masterRatio = count === 3 ? 0.52 : 0.5;
  const masterW = Math.floor((w - gap) * masterRatio);
  const stackX = Math.round(x0 + masterW + gap);
  const stackW = Math.round(w - masterW - gap);
  const stackCount = count - 1;
  const cellH = Math.floor((h - gap * (stackCount - 1)) / stackCount);

  const rects: WindowBounds[] = [
    { x: Math.round(x0), y: Math.round(y0), width: masterW, height: Math.round(h) },
  ];
  for (let i = 0; i < stackCount; i++) {
    const top = Math.round(y0 + i * (cellH + gap));
    const height = i === stackCount - 1 ? Math.round(y0 + h - top) : cellH;
    rects.push({ x: stackX, y: top, width: stackW, height });
  }
  return rects;
}
