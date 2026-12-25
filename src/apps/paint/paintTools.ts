export type PaintTool =
  | 'pencil'
  | 'brush'
  | 'highlighter'
  | 'eraser'
  | 'fill'
  | 'eyedropper'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'circle'
  | 'text';

export function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

export function rgbaToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Iterative scanline/stack flood fill on ImageData (never overflows call stack).
 * Returns true if at least one pixel changed.
 */
export function floodFillImageData(
  imageData: ImageData,
  startX: number,
  startY: number,
  fillHex: string,
  tolerance = 24,
): boolean {
  const { width, height, data } = imageData;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return false;

  const [fr, fg, fb, fa] = hexToRgba(fillHex);
  const startIdx = (sy * width + sx) * 4;
  const sr = data[startIdx];
  const sg = data[startIdx + 1];
  const sb = data[startIdx + 2];
  const sa = data[startIdx + 3];

  if (
    Math.abs(sr - fr) <= 1 &&
    Math.abs(sg - fg) <= 1 &&
    Math.abs(sb - fb) <= 1 &&
    Math.abs(sa - fa) <= 1
  ) {
    return false;
  }

  const visited = new Uint8Array(width * height);
  const stack: number[] = [sy * width + sx];
  let changed = false;

  const matches = (idx: number) => {
    const p = idx * 4;
    return (
      Math.abs(data[p] - sr) <= tolerance &&
      Math.abs(data[p + 1] - sg) <= tolerance &&
      Math.abs(data[p + 2] - sb) <= tolerance &&
      Math.abs(data[p + 3] - sa) <= tolerance
    );
  };

  while (stack.length > 0) {
    const idx = stack.pop()!;
    if (visited[idx]) continue;
    visited[idx] = 1;
    if (!matches(idx)) continue;

    const p = idx * 4;
    data[p] = fr;
    data[p + 1] = fg;
    data[p + 2] = fb;
    data[p + 3] = fa;
    changed = true;

    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0 && !visited[idx - 1]) stack.push(idx - 1);
    if (x + 1 < width && !visited[idx + 1]) stack.push(idx + 1);
    if (y > 0 && !visited[idx - width]) stack.push(idx - width);
    if (y + 1 < height && !visited[idx + width]) stack.push(idx + width);
  }

  return changed;
}

/** Generate crisp SVG data-URI cursors with outer white halo so tools stay sharp on dark & light canvases. */
export function getToolCursorCss(tool: PaintTool): string {
  switch (tool) {
    case 'pencil':
      return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 24 24' fill='none' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' fill='%23facc15' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='m15 5 4 4' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='M2 22l3.4-1.2-2.2-2.2Z' fill='%230f172a'/%3E%3C/svg%3E") 2 24, crosshair`;
    case 'brush':
      return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 24 24' fill='none' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08' fill='%2338bdf8' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z' fill='%23f8fafc' stroke='%230f172a' stroke-width='1.8'/%3E%3C/svg%3E") 2 22, crosshair`;
    case 'highlighter':
      return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 24 24' fill='none' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m9 11-6 6v3h9l3-3' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='m9 11-6 6v3h9l3-3' fill='%23fef08a' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4' fill='%2338bdf8' stroke='%230f172a' stroke-width='1.8'/%3E%3C/svg%3E") 3 22, crosshair`;
    case 'eraser':
      return 'none'; // Rendered via live pixel-accurate circular/square reticle matching eraser size!
    case 'fill':
      return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 24 24' fill='none' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z' stroke='%23ffffff' stroke-width='3.4'/%3E%3Cpath d='m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z' fill='%2338bdf8' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='m2 13 5 5' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z' fill='%2338bdf8' stroke='%230f172a' stroke-width='1.6'/%3E%3C/svg%3E") 22 22, crosshair`;
    case 'eyedropper':
      return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='26' height='26' viewBox='0 0 24 24' fill='none' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m2 22 1-1h3l9-9' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z' stroke='%23ffffff' stroke-width='3.8'/%3E%3Cpath d='m2 22 1-1h3l9-9' fill='%23f8fafc' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='M3 21v-3l9-9' stroke='%230f172a' stroke-width='1.8'/%3E%3Cpath d='m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z' fill='%23f43f5e' stroke='%230f172a' stroke-width='1.8'/%3E%3C/svg%3E") 2 24, crosshair`;
    case 'text':
      return 'text';
    default:
      return 'crosshair';
  }
}
