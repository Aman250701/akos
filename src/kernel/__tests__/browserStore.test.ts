import { describe, expect, it } from 'vitest';
import {
  NEWTAB_URL,
  deriveTabTitle,
  normalizeAddressInput,
} from '../../apps/browser/browserStore';

describe('browserStore helpers', () => {
  it('normalizes local paths, domains, localhost, and web searches cleanly', () => {
    expect(normalizeAddressInput('')).toEqual({ kind: 'navigate', target: NEWTAB_URL });
    expect(normalizeAddressInput('/home/user/Desktop/Welcome.md')).toEqual({
      kind: 'navigate',
      target: 'vfs:///home/user/Desktop/Welcome.md',
    });
    expect(normalizeAddressInput('localhost:5173')).toEqual({
      kind: 'navigate',
      target: 'http://localhost:5173',
    });
    expect(normalizeAddressInput('copy.sh/v86')).toEqual({
      kind: 'navigate',
      target: 'https://copy.sh/v86',
    });
    expect(normalizeAddressInput('alpine linux packages')).toEqual({
      kind: 'search',
      query: 'alpine linux packages',
      searchUrl: 'https://duckduckgo.com/?q=alpine%20linux%20packages',
    });
  });

  it('derives readable tab titles for new tab, local files, and external URLs', () => {
    expect(deriveTabTitle(NEWTAB_URL)).toBe('New Tab');
    expect(deriveTabTitle('vfs:///home/user/Desktop/Welcome.md')).toBe('Welcome.md');
    expect(deriveTabTitle('https://www.wikipedia.org/wiki/Linux')).toBe('wikipedia.org');
  });
});
