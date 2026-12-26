import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Cpu,
  Download,
  HardDrive,
  Keyboard,
  Monitor,
  Package,
  Palette,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { DiagnosticsModal } from '../components/DiagnosticsModal';
import { WallpaperThumb } from '../components/WallpaperThumb';
import { isImageFile } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import { analyzeVfsStorage } from '../kernel/storageAnalyzer';
import { readStorageStats } from '../kernel/systemInfo';
import { ACCENTS, THEME_PACKS, WALLPAPERS } from '../kernel/theme';
import type { AccentId, OsSettings, WallpaperId } from '../kernel/types';
import { downloadBlob, formatBytes, importHostFilesToVfs, joinPath, type VfsSnapshot } from '../kernel/vfs';
import {
  clearCachedSnapshot,
  getSnapshotCacheInfo,
  type SnapshotCacheInfo,
} from '../kernel/vmSnapshot';
import { loadBookmarks, loadHistory, saveBookmarks, saveHistory } from '../apps/browser/browserStore';
import { loadStickyNotes, saveStickyNotes } from '../kernel/stickyNotes';
import { getOpfsVmStateInfo, type OpfsVmStateInfo } from '../kernel/vmOpfs';
import {
  exportWorkspaceBundle,
  parseWorkspaceBundle,
  sanitizeBundleFileName,
  type ParsedWorkspaceBundle,
} from '../kernel/workspaceBundle';

interface SettingsProps {
  settings: OsSettings;
  vfsVersion: number;
  initialSection?: string;
}

type Section = 'appearance' | 'desktop' | 'shortcuts' | 'storage' | 'system';

export function Settings({ settings, vfsVersion, initialSection }: SettingsProps) {
  const [section, setSection] = useState<Section>(
    initialSection === 'system' ||
      initialSection === 'storage' ||
      initialSection === 'desktop' ||
      initialSection === 'shortcuts'
      ? initialSection
      : 'appearance',
  );
  const [userDraft, setUserDraft] = useState(settings.username);
  const [hostDraft, setHostDraft] = useState(settings.hostname);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showDiag, setShowDiag] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{
    usage: number | null;
    quota: number | null;
    persisted: boolean | null;
  }>({ usage: null, quota: null, persisted: null });
  const [vmCache, setVmCache] = useState<SnapshotCacheInfo | null>(null);
  const [opfsInfo, setOpfsInfo] = useState<OpfsVmStateInfo | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [pendingBundle, setPendingBundle] = useState<ParsedWorkspaceBundle | null>(null);
  const [importingBundle, setImportingBundle] = useState(false);
  const bundleImportRef = useRef<HTMLInputElement>(null);
  const vmSnap = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );
  const importRef = useRef<HTMLInputElement>(null);
  const wpInputRef = useRef<HTMLInputElement>(null);

  const pictureImages = (() => {
    void vfsVersion;
    try {
      return kernel.vfs
        .readdir('/home/user/Pictures')
        .filter((n) => n.type === 'file' && isImageFile(n.path));
    } catch {
      return [];
    }
  })();

  useEffect(() => {
    if (section !== 'storage') return;
    let cancelled = false;
    void readStorageStats().then((stats) => {
      if (!cancelled) {
        setStorageInfo({ usage: stats.usage, quota: stats.quota, persisted: stats.persisted });
      }
    });
    void getSnapshotCacheInfo().then((info) => {
      if (!cancelled) setVmCache(info);
    });
    void getOpfsVmStateInfo().then((info) => {
      if (!cancelled) setOpfsInfo(info);
    });
    return () => {
      cancelled = true;
    };
  }, [section, vfsVersion, vmSnap.opfsSavedAt]);

  const handleClearVmCache = async () => {
    setClearingCache(true);
    try {
      await clearCachedSnapshot();
      const updated = await getSnapshotCacheInfo();
      setVmCache(updated);
      kernel.notify(
        'VM snapshot cache cleared',
        'Next Alpine Linux boot will re-download the snapshot cleanly.',
        'info',
        'settings',
      );
    } finally {
      setClearingCache(false);
    }
  };

  const requestPersistence = async () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
      kernel.notify('Not supported', 'Browser does not expose StorageManager.persist().', 'warning', 'settings');
      return;
    }
    try {
      const granted = await navigator.storage.persist();
      setStorageInfo((prev) => ({ ...prev, persisted: granted }));
      kernel.notify(
        granted ? 'Persistent storage granted' : 'Persistence not granted',
        granted
          ? 'Browser will protect AKOS IndexedDB data from automatic eviction.'
          : 'Browser kept storage as best-effort (common in incognito/new profiles).',
        granted ? 'success' : 'info',
        'settings',
      );
    } catch (err) {
      kernel.notify('Request failed', err instanceof Error ? err.message : String(err), 'error', 'settings');
    }
  };

  void vfsVersion;
  const usage = kernel.vfs.getUsage();
  const pct = Math.min(100, Math.max(1, Math.round((usage.totalBytes / usage.quotaBytes) * 100)));

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as VfsSnapshot;
      await kernel.vfs.importSnapshot(parsed);
      kernel.notify('Backup restored', `Imported ${parsed.nodes.length} VFS nodes.`, 'success', 'settings');
    } catch (err) {
      kernel.notify('Import failed', err instanceof Error ? err.message : String(err), 'error', 'settings');
    }
  };

  const handleExportWorkspace = async () => {
    setExportingBundle(true);
    try {
      const vfsSnap = await kernel.vfs.exportSnapshotAsync();
      const stickyNotes = loadStickyNotes();
      const bookmarks = loadBookmarks();
      const history = loadHistory();
      const terminalPrefs = {
        fontSize: localStorage.getItem('akos_term_font_size'),
        fontFamily: localStorage.getItem('akos_term_font_family'),
        scheme: localStorage.getItem('akos_term_scheme'),
      };
      const name = `${settings.hostname || 'akos'}-${new Date().toISOString().slice(0, 10)}`;
      const blob = await exportWorkspaceBundle({
        name,
        vfs: vfsSnap,
        settings,
        stickyNotes,
        bookmarks,
        history,
        terminalPrefs,
      });
      const fileName = sanitizeBundleFileName(name);
      downloadBlob(blob, fileName);
      kernel.notify(
        'Workspace exported',
        `Downloaded ${fileName} (${formatBytes(blob.size)}) with files, notes, bookmarks, and theme.`,
        'success',
        'settings',
      );
    } catch (err) {
      kernel.notify(
        'Export failed',
        err instanceof Error ? err.message : String(err),
        'error',
        'settings',
      );
    } finally {
      setExportingBundle(false);
    }
  };

  const handleSelectWorkspaceFile = async (file: File) => {
    try {
      const parsed = await parseWorkspaceBundle(file, settings);
      setPendingBundle(parsed);
    } catch (err) {
      kernel.notify(
        'Invalid .akos file',
        err instanceof Error ? err.message : String(err),
        'error',
        'settings',
      );
    }
  };

  const confirmImportWorkspace = async () => {
    if (!pendingBundle) return;
    setImportingBundle(true);
    try {
      await kernel.vfs.importSnapshot(pendingBundle.vfs);
      await kernel.updateSettings(pendingBundle.settings);
      saveStickyNotes(pendingBundle.stickyNotes);
      window.dispatchEvent(new CustomEvent('akos:sticky-notes-sync'));
      saveBookmarks(pendingBundle.bookmarks);
      saveHistory(pendingBundle.history);
      if (pendingBundle.terminalPrefs.fontSize) {
        localStorage.setItem('akos_term_font_size', pendingBundle.terminalPrefs.fontSize);
      }
      if (pendingBundle.terminalPrefs.fontFamily) {
        localStorage.setItem('akos_term_font_family', pendingBundle.terminalPrefs.fontFamily);
      }
      if (pendingBundle.terminalPrefs.scheme) {
        localStorage.setItem('akos_term_scheme', pendingBundle.terminalPrefs.scheme);
        window.dispatchEvent(
          new CustomEvent('akos:terminal-scheme', { detail: pendingBundle.terminalPrefs.scheme }),
        );
      }
      kernel.notify(
        'Workspace imported',
        `Restored "${pendingBundle.manifest.name}" (${pendingBundle.manifest.counts.files} files, ${pendingBundle.manifest.counts.stickyNotes} notes, ${pendingBundle.manifest.counts.bookmarks} bookmarks).`,
        'success',
        'settings',
      );
      setPendingBundle(null);
    } catch (err) {
      kernel.notify(
        'Import failed',
        err instanceof Error ? err.message : String(err),
        'error',
        'settings',
      );
    } finally {
      setImportingBundle(false);
    }
  };

  return (
    <div className="settings">
      <aside className="settings__nav">
        {(
          [
            ['appearance', 'Appearance', Palette],
            ['desktop', 'Desktop', Monitor],
            ['shortcuts', 'Shortcuts', Keyboard],
            ['storage', 'Storage', HardDrive],
            ['system', 'Kernel & Linux', Cpu],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className={`explorer__place ${section === id ? 'explorer__place--active' : ''}`}
            onClick={() => setSection(id)}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </aside>

      <div className="settings__content">
        {section === 'appearance' && (
          <div className="settings__section">
            <h2>Appearance</h2>

            <div className="setting-block">
              <div className="setting-row__title">Theme Packs</div>
              <div className="setting-row__desc" style={{ marginBottom: 6 }}>
                Apply wallpaper, accent color, color mode, and Terminal theme in one click.
              </div>
              <div className="wallpaper-grid">
                {THEME_PACKS.map((pack) => {
                  const active =
                    settings.theme === pack.theme &&
                    settings.accent === pack.accent &&
                    settings.wallpaper === pack.wallpaper &&
                    !settings.customWallpaperPath;
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      className={`wp-card ${active ? 'active' : ''}`}
                      onClick={() => {
                        try {
                          window.localStorage.setItem('akos_term_scheme', pack.terminalScheme);
                        } catch {
                          // Ignore storage errors
                        }
                        window.dispatchEvent(
                          new CustomEvent('akos:terminal-scheme', { detail: pack.terminalScheme }),
                        );
                        void kernel.updateSettings({
                          theme: pack.theme,
                          accent: pack.accent,
                          wallpaper: pack.wallpaper,
                          customWallpaperPath: null,
                        });
                        kernel.notify(
                          `${pack.label} theme applied`,
                          pack.subtitle,
                          'info',
                          'settings',
                        );
                      }}
                      title={pack.subtitle}
                    >
                      <div className="wp-card__preview" style={{ background: pack.swatch }} />
                      <div className="wp-card__label">{pack.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Color Mode</div>
                <div className="setting-row__desc">Switch between dark obsidian and daylight glass.</div>
              </div>
              <div className="seg-toggle">
                <button
                  type="button"
                  className={settings.theme === 'dark' ? 'active' : ''}
                  onClick={() => void kernel.updateSettings({ theme: 'dark' })}
                >
                  Dark
                </button>
                <button
                  type="button"
                  className={settings.theme === 'light' ? 'active' : ''}
                  onClick={() => void kernel.updateSettings({ theme: 'light' })}
                >
                  Light
                </button>
              </div>
            </div>

            <div className="setting-block">
              <div className="setting-row__title">Accent Color</div>
              <div className="accent-grid">
                {(Object.keys(ACCENTS) as AccentId[]).map((id) => {
                  const preset = ACCENTS[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`accent-chip ${settings.accent === id ? 'active' : ''}`}
                      onClick={() => void kernel.updateSettings({ accent: id })}
                    >
                      <span className="accent-chip__dot" style={{ background: preset.primary }} />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="setting-block">
              <div className="setting-row__title">Wallpaper</div>
              <div className="wallpaper-grid">
                {(Object.keys(WALLPAPERS) as WallpaperId[]).map((id) => {
                  const wp = WALLPAPERS[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`wp-card ${settings.wallpaper === id ? 'active' : ''}`}
                      onClick={() =>
                        void kernel.updateSettings({
                          wallpaper: id,
                          customWallpaperPath: null,
                          theme: wp.recommendedTheme,
                        })
                      }
                    >
                      <div className="wp-card__preview" style={{ background: wp.background }} />
                      <div className="wp-card__label">{wp.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="setting-block">
              <div className="setting-row__head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div className="setting-row__title">Custom Image Wallpaper</div>
                <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => wpInputRef.current?.click()}
                  >
                    <Upload size={13} />
                    <span>Upload Image</span>
                  </button>
                  {settings.customWallpaperPath && (
                    <button
                      type="button"
                      className="tool-btn"
                      onClick={() => void kernel.updateSettings({ customWallpaperPath: null })}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <input
                ref={wpInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    const dest = joinPath('/home/user/Pictures', f.name);
                    void importHostFilesToVfs(kernel.vfs, '/home/user/Pictures', [f]).then(() =>
                      kernel.updateSettings({ customWallpaperPath: dest }),
                    );
                  }
                  e.target.value = '';
                }}
              />
              {pictureImages.length > 0 && (
                <div className="wallpaper-grid">
                  {pictureImages.map((img) => (
                    <WallpaperThumb
                      key={img.path}
                      node={img}
                      active={settings.customWallpaperPath === img.path}
                      onSelect={() => void kernel.updateSettings({ customWallpaperPath: img.path })}
                    />
                  ))}
                </div>
              )}
              {settings.customWallpaperPath && (
                <div className="setting-row" style={{ padding: '6px 0 0', border: 0, background: 'transparent' }}>
                  <span className="muted small">Scaling</span>
                  <div className="seg-toggle">
                    {(['cover', 'contain'] as const).map((fit) => (
                      <button
                        key={fit}
                        type="button"
                        className={(settings.customWallpaperFit ?? 'cover') === fit ? 'active' : ''}
                        onClick={() => void kernel.updateSettings({ customWallpaperFit: fit })}
                      >
                        {fit}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Glass Blur</div>
                <div className="setting-row__desc">Enable translucent backdrop blur on shell surfaces.</div>
              </div>
              <button
                type="button"
                className={`toggle ${settings.glassBlur ? 'on' : ''}`}
                onClick={() => void kernel.updateSettings({ glassBlur: !settings.glassBlur })}
                aria-pressed={settings.glassBlur}
                aria-label="Toggle glass blur"
              >
                <span />
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Dock Size</div>
                <div className="setting-row__desc">Scale the bottom application dock.</div>
              </div>
              <div className="seg-toggle">
                {(['compact', 'normal', 'large'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={settings.dockSize === sz ? 'active' : ''}
                    onClick={() => void kernel.updateSettings({ dockSize: sz })}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {section === 'desktop' && (
          <div className="settings__section">
            <h2>Desktop &amp; Identity</h2>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Show Desktop Icons</div>
                <div className="setting-row__desc">Display app shortcuts and /home/user/Desktop files.</div>
              </div>
              <button
                type="button"
                className={`toggle ${settings.showDesktopIcons ? 'on' : ''}`}
                onClick={() =>
                  void kernel.updateSettings({ showDesktopIcons: !settings.showDesktopIcons })
                }
                aria-pressed={settings.showDesktopIcons}
                aria-label="Toggle desktop icons"
              >
                <span />
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Show Desktop Widgets</div>
                <div className="setting-row__desc">
                  Display live clock, Alpine VM status card, and scratchpad synced to ~/Documents/scratch.md.
                </div>
              </div>
              <button
                type="button"
                className={`toggle ${settings.showDesktopWidgets ? 'on' : ''}`}
                onClick={() =>
                  void kernel.updateSettings({ showDesktopWidgets: !settings.showDesktopWidgets })
                }
                aria-pressed={Boolean(settings.showDesktopWidgets)}
                aria-label="Toggle desktop widgets"
              >
                <span />
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Show Seconds in Clock</div>
                <div className="setting-row__desc">Display live seconds in the top status bar.</div>
              </div>
              <button
                type="button"
                className={`toggle ${settings.showClockSeconds ? 'on' : ''}`}
                onClick={() =>
                  void kernel.updateSettings({ showClockSeconds: !settings.showClockSeconds })
                }
                aria-pressed={settings.showClockSeconds}
                aria-label="Toggle clock seconds"
              >
                <span />
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Boot Sequence Animation</div>
                <div className="setting-row__desc">Show kernel init logs during startup.</div>
              </div>
              <button
                type="button"
                className={`toggle ${settings.bootAnimation ? 'on' : ''}`}
                onClick={() =>
                  void kernel.updateSettings({ bootAnimation: !settings.bootAnimation })
                }
                aria-pressed={settings.bootAnimation}
                aria-label="Toggle boot animation"
              >
                <span />
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Auto-Boot Linux in Background</div>
                <div className="setting-row__desc">
                  Start the v86 Linux VM during startup so it warms up while you use the desktop.
                </div>
              </div>
              <button
                type="button"
                className={`toggle ${settings.autoBootLinux ? 'on' : ''}`}
                onClick={() =>
                  void kernel.updateSettings({ autoBootLinux: !settings.autoBootLinux })
                }
                aria-pressed={settings.autoBootLinux}
                aria-label="Toggle Linux auto-boot"
              >
                <span />
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Restore Window Session</div>
                <div className="setting-row__desc">
                  Reopen previously open apps, bounds, and maximized states after refreshing.
                </div>
              </div>
              <button
                type="button"
                className={`toggle ${settings.restoreSession ? 'on' : ''}`}
                onClick={() =>
                  void kernel.updateSettings({ restoreSession: !settings.restoreSession })
                }
                aria-pressed={settings.restoreSession}
                aria-label="Toggle window session restore"
              >
                <span />
              </button>
            </div>

            <form
              className="identity-form"
              onSubmit={(e) => {
                e.preventDefault();
                const username = userDraft.trim() || 'user';
                const hostname = hostDraft.trim() || 'akos-web';
                void kernel.updateSettings({ username, hostname }).then(() => {
                  kernel.notify('Identity updated', `Now ${username}@${hostname}`, 'success', 'settings');
                });
              }}
            >
              <label>
                <span>Username</span>
                <input value={userDraft} onChange={(e) => setUserDraft(e.target.value)} />
              </label>
              <label>
                <span>Hostname</span>
                <input value={hostDraft} onChange={(e) => setHostDraft(e.target.value)} />
              </label>
              <button type="submit" className="btn btn--primary">
                Save Identity
              </button>
            </form>
          </div>
        )}

        {section === 'shortcuts' && (
          <div className="settings__section">
            <h2>Keyboard Shortcuts</h2>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Launcher Trigger</div>
                <div className="setting-row__desc">Choose which shortcut opens the app &amp; command launcher.</div>
              </div>
              <div className="seg-toggle">
                {(
                  [
                    ['both', 'Both'],
                    ['ctrl+k', 'Ctrl+K'],
                    ['alt+space', 'Alt+Space'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={(settings.launcherShortcut ?? 'both') === id ? 'active' : ''}
                    onClick={() => void kernel.updateSettings({ launcherShortcut: id })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Alt+Arrow Window Snapping</div>
                <div className="setting-row__desc">
                  Snap, maximize, or minimize active windows (automatically bypassed inside CodeMirror &amp; xterm).
                </div>
              </div>
              <button
                type="button"
                className={`toggle ${(settings.enableAltSnap ?? true) ? 'on' : ''}`}
                onClick={() =>
                  void kernel.updateSettings({ enableAltSnap: !(settings.enableAltSnap ?? true) })
                }
                aria-pressed={settings.enableAltSnap ?? true}
                aria-label="Toggle Alt+Arrow window snapping"
              >
                <span />
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Terminal Shortcut Key</div>
                <div className="setting-row__desc">
                  Choose the letter paired with <code>Ctrl + Alt</code> to open Terminal.
                </div>
              </div>
              <select
                className="linux-select"
                style={{ maxWidth: 96 }}
                value={settings.customShortcuts?.terminal ?? 't'}
                onChange={(e) =>
                  void kernel.updateSettings({
                    customShortcuts: {
                      ...settings.customShortcuts,
                      terminal: e.target.value,
                    },
                  })
                }
                aria-label="Terminal shortcut key"
              >
                <option value="t">T</option>
                <option value="j">J</option>
                <option value="x">X</option>
              </select>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Export / Import Settings</div>
                <div className="setting-row__desc">
                  Save or restore your theme, wallpaper, shortcuts, and preferences as JSON.
                </div>
              </div>
              <div style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    downloadBlob(
                      new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' }),
                      'akos-settings.json',
                    );
                    kernel.notify('Settings exported', 'Downloaded akos-settings.json.', 'success', 'settings');
                  }}
                >
                  <Download size={13} />
                  <span>Export</span>
                </button>
                <label className="btn btn--ghost" style={{ cursor: 'pointer' }}>
                  <Upload size={13} />
                  <span>Import</span>
                  <input
                    type="file"
                    accept="application/json"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        void f.text().then((txt) => {
                          try {
                            const patch = JSON.parse(txt) as Partial<OsSettings>;
                            void kernel.updateSettings(patch);
                            kernel.notify('Settings imported', 'Applied preferences from JSON.', 'success', 'settings');
                          } catch {
                            kernel.notify('Invalid JSON', 'Could not parse settings file.', 'error', 'settings');
                          }
                        });
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            <div className="info-grid">
              {[
                ['Open Terminal', `Ctrl + Alt + ${(settings.customShortcuts?.terminal ?? 't').toUpperCase()}`],
                ['Switch Workspace', 'Ctrl + Alt + ← / →'],
                ['Window Switcher', 'Alt + Tab'],
                ['Snap / Max / Min', 'Alt + ← / → / ↑ / ↓'],
                ['Undo File Move / Trash', 'Ctrl + Z'],
                ['Rename Icon / File', 'F2'],
              ].map(([label, keys]) => (
                <div key={label} className="info-tile">
                  <span className="info-tile__label">{label}</span>
                  <span className="info-tile__val mono">{keys}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {section === 'storage' && (
          <div className="settings__section">
            <h2>Persistent Storage (VFS)</h2>

            <div className="perf-card">
              <div className="perf-card__head">
                <span className="perf-card__label">{usage.driver}</span>
                <span className="mono small">
                  {formatBytes(usage.totalBytes)} / {formatBytes(usage.quotaBytes)}
                </span>
              </div>
              <div className="meter">
                <div className="meter__fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="perf-card__meta">
                {usage.fileCount} files · {usage.dirCount} directories persisted in IndexedDB
                {storageInfo.quota !== null && storageInfo.usage !== null
                  ? ` · Browser origin: ${formatBytes(storageInfo.usage)} / ${formatBytes(storageInfo.quota)}`
                  : ''}
              </div>
              {(() => {
                const analysis = analyzeVfsStorage(kernel.vfs);
                if (analysis.buckets.length === 0) return null;
                return (
                  <div className="storage-breakdown">
                    <div className="storage-bar" role="img" aria-label="VFS usage breakdown by folder">
                      {analysis.buckets.map((b) => (
                        <div
                          key={b.id}
                          style={{
                            width: `${Math.max(2, Math.round((b.bytes / Math.max(1, analysis.totalBytes)) * 100))}%`,
                            background: b.color,
                          }}
                          title={`${b.label}: ${formatBytes(b.bytes)}`}
                        />
                      ))}
                    </div>
                    <div className="storage-legend">
                      {analysis.buckets.map((b) => (
                        <span key={b.id} className="storage-legend__item">
                          <i style={{ background: b.color }} />
                          <span>{b.label}</span>
                          <strong className="mono">{formatBytes(b.bytes)}</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Alpine VM Snapshot Cache</div>
                <div className="setting-row__desc">
                  {vmCache === null
                    ? 'Inspecting Browser Cache API…'
                    : vmCache.cached
                      ? `Cached ${formatBytes(vmCache.bytes)} in ${vmCache.cacheName}${vmCache.shaShort ? ` (sha ${vmCache.shaShort})` : ''} for instant repeat boots.`
                      : 'No snapshot cached in this browser yet.'}
                </div>
              </div>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={!vmCache?.cached || clearingCache}
                onClick={() => void handleClearVmCache()}
              >
                <Trash2 size={14} />
                <span>{clearingCache ? 'Clearing…' : 'Clear Cache'}</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Persistent VM State (OPFS)</div>
                <div className="setting-row__desc">
                  {opfsInfo === null
                    ? 'Inspecting Origin Private File System…'
                    : !opfsInfo.supported
                      ? 'OPFS is not supported in this browser.'
                      : opfsInfo.exists && opfsInfo.savedAt
                        ? `Saved ${formatBytes(opfsInfo.storedBytes)} (${formatBytes(opfsInfo.rawBytes)} raw) on ${new Date(opfsInfo.savedAt).toLocaleString()}. Installed apk packages restore automatically on next boot.`
                        : 'No saved VM state yet. Boot Alpine Linux, install packages (e.g. git, python3), then click Save State so they survive refreshes.'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={vmSnap.status !== 'running' || vmSnap.savingState || !opfsInfo?.supported}
                  onClick={() => {
                    void kernel.linux.saveStateToOpfs().then(() => {
                      void getOpfsVmStateInfo().then(setOpfsInfo);
                    });
                  }}
                >
                  <Save size={14} />
                  <span>{vmSnap.savingState ? 'Saving…' : 'Save State'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={!opfsInfo?.exists || vmSnap.savingState}
                  onClick={() => {
                    void kernel.linux.resetOpfsState().then(() => {
                      void getOpfsVmStateInfo().then(setOpfsInfo);
                    });
                  }}
                >
                  <Trash2 size={14} />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Storage Durability</div>
                <div className="setting-row__desc">
                  {storageInfo.persisted === true
                    ? 'Persistent storage is granted — browser will not silently evict VFS data.'
                    : storageInfo.persisted === false
                      ? 'Currently best-effort. Request persistence so the browser protects your files.'
                      : 'Check whether the browser protects IndexedDB from automatic eviction.'}
                </div>
              </div>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={storageInfo.persisted === true}
                onClick={() => void requestPersistence()}
              >
                <ShieldCheck size={14} />
                <span>{storageInfo.persisted === true ? 'Protected' : 'Protect Data'}</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Shareable Workspace (.akos)</div>
                <div className="setting-row__desc">
                  Bundle your files, sticky notes, browser bookmarks, theme, shortcuts, and Terminal preferences into one compressed portable `.akos` file.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={exportingBundle}
                  onClick={() => void handleExportWorkspace()}
                >
                  <Package size={14} />
                  <span>{exportingBundle ? 'Packing…' : 'Export .akos'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={importingBundle}
                  onClick={() => bundleImportRef.current?.click()}
                >
                  <Upload size={14} />
                  <span>Import .akos</span>
                </button>
                <input
                  ref={bundleImportRef}
                  type="file"
                  accept=".akos,application/zip,application/octet-stream"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleSelectWorkspaceFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Export VFS Backup</div>
                <div className="setting-row__desc">Download every file and directory as a JSON snapshot.</div>
              </div>
              <button type="button" className="btn btn--ghost" onClick={kernel.exportVfsBackup}>
                <Download size={14} />
                <span>Export</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Restore VFS Backup</div>
                <div className="setting-row__desc">Replace current VFS contents from a previous JSON backup.</div>
              </div>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => importRef.current?.click()}
              >
                <Upload size={14} />
                <span>Import</span>
              </button>
              <input
                ref={importRef}
                type="file"
                accept="application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImport(f);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Factory Reset</div>
                <div className="setting-row__desc">Reset AKOS files and settings back to initial defaults.</div>
              </div>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => setConfirmReset(true)}
              >
                <RotateCcw size={14} />
                <span>Reset AKOS</span>
              </button>
            </div>
          </div>
        )}

        {section === 'system' && (
          <div className="settings__section">
            <h2>Kernel &amp; Linux Subsystem</h2>
            <div className="info-grid">
              <div className="info-tile">
                <span className="info-tile__label">OS Version</span>
                <span className="info-tile__val">AKOS 0.1.0</span>
              </div>
              <div className="info-tile">
                <span className="info-tile__label">Architecture</span>
                <span className="info-tile__val mono">web-x86_64</span>
              </div>
              <div className="info-tile">
                <span className="info-tile__label">SharedArrayBuffer</span>
                <span className="info-tile__val">
                  {typeof SharedArrayBuffer !== 'undefined' ? 'Available' : 'Unavailable'}
                </span>
              </div>
              <div className="info-tile">
                <span className="info-tile__label">Linux Subsystem</span>
                <span className="info-tile__val">v86 · Alpine Linux 3.25</span>
              </div>
              <div className="info-tile">
                <span className="info-tile__label">Logical CPU Cores</span>
                <span className="info-tile__val mono">
                  {typeof navigator !== 'undefined' && navigator.hardwareConcurrency
                    ? `${navigator.hardwareConcurrency}`
                    : 'Unknown'}
                </span>
              </div>
              <div className="info-tile">
                <span className="info-tile__label">Browser Online</span>
                <span className="info-tile__val">
                  {typeof navigator !== 'undefined' && navigator.onLine ? 'Online' : 'Offline'}
                </span>
              </div>
              <div className="info-tile">
                <span className="info-tile__label">Viewport</span>
                <span className="info-tile__val mono">
                  {typeof window !== 'undefined' ? `${window.innerWidth}×${window.innerHeight}` : '—'}
                </span>
              </div>
              <div className="info-tile">
                <span className="info-tile__label">Reduced Motion</span>
                <span className="info-tile__val">
                  {typeof window !== 'undefined' &&
                  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                    ? 'Requested'
                    : 'Normal'}
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">System Diagnostics</div>
                <div className="setting-row__desc">Inspect isolation, storage quota, relay health, and VM state.</div>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => setShowDiag(true)}>
                <Activity size={14} />
                <span>View Report</span>
              </button>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-row__title">Replay Boot Sequence</div>
                <div className="setting-row__desc">Re-run the kernel startup screen without losing files.</div>
              </div>
              <button type="button" className="btn btn--primary" onClick={kernel.replayBoot}>
                <RotateCcw size={14} />
                <span>Reboot</span>
              </button>
            </div>

            <div className="setting-block">
              <div className="setting-row__title">About AKOS &amp; Changelog</div>
              <div className="perf-card" style={{ gap: 6 }}>
                <div className="perf-card__head">
                  <span className="perf-card__label">AKOS 0.1.0</span>
                  <span className="pill pill--ok">Alpine 3.25 · v86</span>
                </div>
                <ul className="muted small" style={{ margin: '2px 0 0', paddingLeft: 18, lineHeight: 1.55 }}>
                  <li>Fast pre-booted Alpine 3.25 snapshot restore via Browser Cache API (~1.9s cached reload)</li>
                  <li>Clean Alpine-first Terminal with themes, fonts, cheat sheet, and live OSC 9 status</li>
                  <li>Snap layout picker, Always-on-Top pinning, Show Desktop, and Desktop Widgets</li>
                  <li>Explorer Preview Pane, Starred/Recent, Content Search, ZIP Archive Viewer, and URL import</li>
                  <li>Clock &amp; Pomodoro Timer, Web &amp; Docs Viewer, File Diff Tool, Storage Analyzer, and HTML Export</li>
                </ul>
                <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                  <a
                    href="https://github.com/Aman250701/akos"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn--ghost"
                    style={{ textDecoration: 'none' }}
                  >
                    <span>GitHub Repository</span>
                  </a>
                  <a
                    href="https://github.com/Aman250701/akos/issues/new?title=AKOS%20Feedback"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn--ghost"
                    style={{ textDecoration: 'none' }}
                  >
                    <span>Send Feedback / Report Bug</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {confirmReset && (
        <ConfirmModal
          title="Factory Reset AKOS?"
          body="All files in the virtual filesystem, saved settings, and installed plugins will be reset back to defaults. This cannot be undone."
          confirmLabel="Reset AKOS"
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false);
            void kernel.resetSystem();
          }}
        />
      )}

      {showDiag && <DiagnosticsModal onClose={() => setShowDiag(false)} />}
      {pendingBundle &&
        createPortal(
          <div className="modal-backdrop" onPointerDown={() => !importingBundle && setPendingBundle(null)}>
            <div
              className="akos-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Import AKOS workspace"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="akos-modal__head">
                <Package size={24} />
                <div>
                  <h3>Import .akos Workspace?</h3>
                  <p>
                    &ldquo;{pendingBundle.manifest.name}&rdquo; ·{' '}
                    {new Date(pendingBundle.manifest.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
              <div className="muted small" style={{ lineHeight: 1.65 }}>
                <div>
                  Files &amp; folders:{' '}
                  <strong>
                    {pendingBundle.manifest.counts.files} files, {pendingBundle.manifest.counts.dirs}{' '}
                    dirs
                  </strong>
                </div>
                <div>
                  Sticky notes: <strong>{pendingBundle.manifest.counts.stickyNotes}</strong> ·
                  Bookmarks: <strong>{pendingBundle.manifest.counts.bookmarks}</strong>
                </div>
                <div>
                  Theme: <strong>{pendingBundle.manifest.theme}</strong> · Wallpaper:{' '}
                  <strong>{pendingBundle.manifest.wallpaper}</strong>
                </div>
                <div style={{ marginTop: 6 }}>
                  Importing replaces your current AKOS files, sticky notes, bookmarks, and preferences.
                </div>
              </div>
              <div className="akos-modal__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setPendingBundle(null)}
                  disabled={importingBundle}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void confirmImportWorkspace()}
                  disabled={importingBundle}
                >
                  {importingBundle ? 'Importing…' : 'Import Workspace'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
