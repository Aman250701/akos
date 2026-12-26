import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../theme';
import {
  AKOS_BUNDLE_FORMAT,
  exportWorkspaceBundle,
  parseWorkspaceBundle,
  sanitizeBundleFileName,
} from '../workspaceBundle';

describe('workspaceBundle (.akos)', () => {
  it('sanitizes workspace bundle filenames cleanly', () => {
    expect(sanitizeBundleFileName('My Cool Setup!')).toBe('my-cool-setup.akos');
    expect(sanitizeBundleFileName('   ')).toMatch(/^akos-workspace-\d{4}-\d{2}-\d{2}\.akos$/);
  });

  it('round-trips VFS, settings, sticky notes, bookmarks, and terminal prefs cleanly', async () => {
    const blob = await exportWorkspaceBundle({
      name: 'Dev Rig',
      vfs: {
        version: 2,
        exportedAt: 100,
        nodes: [
          {
            path: '/home/user',
            parentPath: '/home',
            name: 'user',
            type: 'directory',
            mimeType: 'inode/directory',
            mode: 'drwxr-xr-x',
            size: 0,
            createdAt: 1,
            updatedAt: 1,
          },
          {
            path: '/home/user/hello.txt',
            parentPath: '/home/user',
            name: 'hello.txt',
            type: 'file',
            content: 'hi',
            mimeType: 'text/plain',
            mode: '-rw-r--r--',
            size: 2,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
      settings: { ...DEFAULT_SETTINGS, theme: 'light', wallpaper: 'daylight' },
      stickyNotes: [
        { id: 's1', text: 'Ship it', color: 'pink', x: 100, y: 120, width: 220, height: 180, updatedAt: 5 },
      ],
      bookmarks: [{ label: 'Docs', target: 'https://developer.mozilla.org/' }],
      history: [{ title: 'Docs', target: 'https://developer.mozilla.org/', visitedAt: 9 }],
      terminalPrefs: { fontSize: '14', fontFamily: 'jetbrains', scheme: 'tokyo-night' },
    });

    const parsed = await parseWorkspaceBundle(await blob.arrayBuffer(), DEFAULT_SETTINGS);
    expect(parsed.manifest.format).toBe(AKOS_BUNDLE_FORMAT);
    expect(parsed.manifest.name).toBe('Dev Rig');
    expect(parsed.manifest.counts).toEqual({
      files: 1,
      dirs: 1,
      stickyNotes: 1,
      bookmarks: 1,
    });
    expect(parsed.settings.theme).toBe('light');
    expect(parsed.stickyNotes[0].text).toBe('Ship it');
    expect(parsed.bookmarks[0].label).toBe('Docs');
    expect(parsed.terminalPrefs.scheme).toBe('tokyo-night');
  });

  it('rejects invalid archives without manifest.json', async () => {
    const { default: JSZip } = await import('jszip');
    const bad = new JSZip();
    bad.file('random.txt', 'nope');
    const buf = await bad.generateAsync({ type: 'uint8array' });
    await expect(parseWorkspaceBundle(buf, DEFAULT_SETTINGS)).rejects.toThrow(/manifest\.json/i);
  });
});
