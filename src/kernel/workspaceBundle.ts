import type { BrowserBookmark, BrowserHistoryItem } from '../apps/browser/browserStore';
import type { StickyNote } from './stickyNotes';
import { mergeSettingsPatch } from './theme';
import type { OsSettings } from './types';
import type { VfsSnapshot } from './vfs';

export const AKOS_BUNDLE_FORMAT = 'akos-workspace';
export const AKOS_BUNDLE_SCHEMA = 1;

export interface WorkspaceTerminalPrefs {
  fontSize?: string | null;
  fontFamily?: string | null;
  scheme?: string | null;
}

export interface WorkspaceBundleManifest {
  format: typeof AKOS_BUNDLE_FORMAT;
  schemaVersion: number;
  createdAt: number;
  name: string;
  counts: {
    files: number;
    dirs: number;
    stickyNotes: number;
    bookmarks: number;
  };
  theme: OsSettings['theme'];
  wallpaper: OsSettings['wallpaper'];
}

export interface WorkspaceBundleInput {
  name: string;
  vfs: VfsSnapshot;
  settings: OsSettings;
  stickyNotes: StickyNote[];
  bookmarks: BrowserBookmark[];
  history: BrowserHistoryItem[];
  terminalPrefs?: WorkspaceTerminalPrefs;
}

export interface ParsedWorkspaceBundle {
  manifest: WorkspaceBundleManifest;
  vfs: VfsSnapshot;
  settings: Partial<OsSettings>;
  stickyNotes: StickyNote[];
  bookmarks: BrowserBookmark[];
  history: BrowserHistoryItem[];
  terminalPrefs: WorkspaceTerminalPrefs;
}

export function sanitizeBundleFileName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const stem = cleaned || `akos-workspace-${new Date().toISOString().slice(0, 10)}`;
  return `${stem}.akos`;
}

export function buildWorkspaceManifest(input: WorkspaceBundleInput): WorkspaceBundleManifest {
  let files = 0;
  let dirs = 0;
  for (const node of input.vfs.nodes) {
    if (node.type === 'file') files += 1;
    else if (node.type === 'directory') dirs += 1;
  }
  return {
    format: AKOS_BUNDLE_FORMAT,
    schemaVersion: AKOS_BUNDLE_SCHEMA,
    createdAt: Date.now(),
    name: input.name.trim() || 'AKOS Workspace',
    counts: {
      files,
      dirs,
      stickyNotes: input.stickyNotes.length,
      bookmarks: input.bookmarks.length,
    },
    theme: input.settings.theme,
    wallpaper: input.settings.wallpaper,
  };
}

/**
 * Packages VFS files (including binary blobs), settings, sticky notes,
 * browser bookmarks/history, and Terminal preferences into a single
 * compressed `.akos` workspace archive.
 */
export async function exportWorkspaceBundle(input: WorkspaceBundleInput): Promise<Blob> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const manifest = buildWorkspaceManifest(input);

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('vfs.json', JSON.stringify(input.vfs));
  zip.file('settings.json', JSON.stringify(input.settings, null, 2));
  zip.file('sticky-notes.json', JSON.stringify(input.stickyNotes, null, 2));
  zip.file(
    'browser.json',
    JSON.stringify({ bookmarks: input.bookmarks, history: input.history }, null, 2),
  );
  zip.file('terminal-prefs.json', JSON.stringify(input.terminalPrefs ?? {}, null, 2));

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    mimeType: 'application/octet-stream',
  });
}

export async function parseWorkspaceBundle(
  source: Blob | ArrayBuffer | Uint8Array,
  fallbackSettings: OsSettings,
): Promise<ParsedWorkspaceBundle> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(source);

  const manifestEntry = zip.file('manifest.json');
  const vfsEntry = zip.file('vfs.json');
  if (!manifestEntry || !vfsEntry) {
    throw new Error('Invalid .akos file: missing manifest.json or vfs.json.');
  }

  const manifest = JSON.parse(await manifestEntry.async('string')) as WorkspaceBundleManifest;
  if (
    !manifest ||
    manifest.format !== AKOS_BUNDLE_FORMAT ||
    manifest.schemaVersion !== AKOS_BUNDLE_SCHEMA
  ) {
    throw new Error('Unsupported .akos workspace format or schema version.');
  }

  const vfs = JSON.parse(await vfsEntry.async('string')) as VfsSnapshot;
  if (!vfs || !Array.isArray(vfs.nodes) || vfs.nodes.length === 0) {
    throw new Error('Invalid .akos file: VFS snapshot is empty or corrupt.');
  }

  const settingsEntry = zip.file('settings.json');
  const rawSettings = settingsEntry
    ? (JSON.parse(await settingsEntry.async('string')) as Partial<OsSettings>)
    : {};
  const settings = mergeSettingsPatch(fallbackSettings, rawSettings);

  const stickyEntry = zip.file('sticky-notes.json');
  const rawSticky = stickyEntry ? JSON.parse(await stickyEntry.async('string')) : [];
  const stickyNotes: StickyNote[] = Array.isArray(rawSticky)
    ? rawSticky.filter(
        (n): n is StickyNote =>
          n &&
          typeof n.id === 'string' &&
          typeof n.text === 'string' &&
          typeof n.x === 'number' &&
          typeof n.y === 'number',
      )
    : [];

  const browserEntry = zip.file('browser.json');
  const rawBrowser = browserEntry
    ? (JSON.parse(await browserEntry.async('string')) as {
        bookmarks?: unknown;
        history?: unknown;
      })
    : {};
  const bookmarks: BrowserBookmark[] = Array.isArray(rawBrowser.bookmarks)
    ? rawBrowser.bookmarks.filter(
        (b): b is BrowserBookmark =>
          b && typeof b.label === 'string' && typeof b.target === 'string',
      )
    : [];
  const history: BrowserHistoryItem[] = Array.isArray(rawBrowser.history)
    ? rawBrowser.history.filter(
        (h): h is BrowserHistoryItem =>
          h && typeof h.target === 'string' && typeof h.title === 'string' && typeof h.visitedAt === 'number',
      )
    : [];

  const termEntry = zip.file('terminal-prefs.json');
  const terminalPrefs = termEntry
    ? (JSON.parse(await termEntry.async('string')) as WorkspaceTerminalPrefs)
    : {};

  return {
    manifest,
    vfs,
    settings,
    stickyNotes,
    bookmarks,
    history,
    terminalPrefs,
  };
}
