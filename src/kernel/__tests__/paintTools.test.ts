import { describe, expect, it } from 'vitest';
import { floodFillImageData, getToolCursorCss, hexToRgba, rgbaToHex } from '../../apps/paint/paintTools';

describe('paintTools helpers', () => {
  it('converts hex and rgba cleanly', () => {
    expect(hexToRgba('#38bdf8')).toEqual([56, 189, 248, 255]);
    expect(hexToRgba('#fff')).toEqual([255, 255, 255, 255]);
    expect(rgbaToHex(56, 189, 248)).toBe('#38bdf8');
  });

  it('fills contiguous pixels without spilling across borders', () => {
    const w = 4;
    const h = 4;
    const data = new Uint8ClampedArray(w * h * 4);
    // Paint white everywhere
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 255;
      data[i * 4 + 1] = 255;
      data[i * 4 + 2] = 255;
      data[i * 4 + 3] = 255;
    }
    // Paint a vertical black wall at x=2
    for (let y = 0; y < h; y++) {
      const p = (y * w + 2) * 4;
      data[p] = 0;
      data[p + 1] = 0;
      data[p + 2] = 0;
    }
    const img = { width: w, height: h, data } as unknown as ImageData;
    expect(floodFillImageData(img, 0, 0, '#ff0000', 10)).toBe(true);
    // Left side (x=0,1) should be red
    expect(data[0]).toBe(255);
    expect(data[1]).toBe(0);
    // Wall (x=2) should stay black
    expect(data[2 * 4]).toBe(0);
    // Right side (x=3) should stay white
    expect(data[3 * 4]).toBe(255);
    expect(data[3 * 4 + 1]).toBe(255);
  });

  it('returns distinct custom cursors for pencil, brush, eraser, fill, and eyedropper', () => {
    expect(getToolCursorCss('pencil')).toContain('data:image/svg+xml');
    expect(getToolCursorCss('brush')).toContain('data:image/svg+xml');
    expect(getToolCursorCss('fill')).toContain('data:image/svg+xml');
    expect(getToolCursorCss('eyedropper')).toContain('data:image/svg+xml');
    expect(getToolCursorCss('eraser')).toBe('none');
    expect(getToolCursorCss('text')).toBe('text');
  });
});
