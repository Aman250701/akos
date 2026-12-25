import { describe, expect, it } from 'vitest';
import { normalizeImportUrl } from '../urlImport';

describe('urlImport helpers', () => {
  it('converts GitHub blob URLs to raw URLs and rejects unsafe schemes', () => {
    expect(
      normalizeImportUrl('https://github.com/Aman250701/akos/blob/main/README.md'),
    ).toBe('https://raw.githubusercontent.com/Aman250701/akos/main/README.md');
    expect(
      normalizeImportUrl('https://github.com/Aman250701/akos/archive/refs/heads/main.zip'),
    ).toBe('https://github.com/Aman250701/akos/archive/refs/heads/main.zip');
    expect(() => normalizeImportUrl('javascript:alert(1)')).toThrow();
    expect(() => normalizeImportUrl('file:///etc/passwd')).toThrow();
    expect(() => normalizeImportUrl('')).toThrow();
  });
});
