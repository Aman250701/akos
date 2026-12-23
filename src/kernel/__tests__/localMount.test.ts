import { describe, expect, it } from 'vitest';
import {
  LOCAL_ROOT_PATH,
  basenameLocalPath,
  dirnameLocalPath,
  isLocalPath,
  joinLocalPath,
} from '../localMount';

describe('localMount path helpers', () => {
  it('detects synthetic local paths accurately', () => {
    expect(isLocalPath('local:/')).toBe(true);
    expect(isLocalPath('local:/src/app.ts')).toBe(true);
    expect(isLocalPath('/home/user/Desktop')).toBe(false);
    expect(isLocalPath(null)).toBe(false);
    expect(isLocalPath(undefined)).toBe(false);
  });

  it('joins, extracts basename, and computes dirname cleanly', () => {
    expect(joinLocalPath(LOCAL_ROOT_PATH, 'notes.md')).toBe('local:/notes.md');
    expect(joinLocalPath('local:/docs', 'spec.pdf')).toBe('local:/docs/spec.pdf');
    expect(joinLocalPath('local:/docs/', 'a.txt')).toBe('local:/docs/a.txt');

    expect(dirnameLocalPath('local:/docs/spec.pdf')).toBe('local:/docs');
    expect(dirnameLocalPath('local:/notes.md')).toBe('local:/');
    expect(basenameLocalPath('local:/docs/spec.pdf')).toBe('spec.pdf');
    expect(basenameLocalPath('local:/notes.md')).toBe('notes.md');
  });
});
