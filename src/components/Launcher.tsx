import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  Bookmark,
  Calculator,
  CornerDownLeft,
  Cpu,
  FilePlus2,
  FolderPlus,
  Layers,
  Maximize2,
  MonitorDown,
  Palette,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Star,
  StickyNote,
  SunMoon,
  Terminal,
  Trash2,
  Wifi,
} from 'lucide-react';
import { loadBookmarks } from '../apps/browser/browserStore';
import { APP_MANIFESTS } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import { evaluateQuickMath } from '../kernel/quickMath';
import { STICKY_COLORS, loadStickyNotes, type StickyColorId } from '../kernel/stickyNotes';
import { THEME_PACKS } from '../kernel/theme';
import type { AppCategory, AppId, VfsNode, WindowState } from '../kernel/types';
import { TRASH_DIR, joinPath } from '../kernel/vfs';
import { clearCachedSnapshot } from '../kernel/vmSnapshot';
import { AppIcon, FileTypeIcon } from './AppIcon';

interface LauncherProps {
  open: boolean;
  onClose: () => void;
  vfsVersion: number;
  favoriteApps?: AppId[];
}

type CategoryFilter = 'all' | 'favorites' | 'recent' | AppCategory;
const CATEGORY_TABS: CategoryFilter[] = [
  'all',
  'favorites',
  'recent',
  'system',
  'productivity',
  'utilities',
  'creative',
];

type SearchResult =
  | { kind: 'math'; id: string; expr: string; title: string; subtitle: string }
  | { kind: 'window'; id: string; win: WindowState; title: string; subtitle: string }
  | { kind: 'app'; id: string; appId: AppId; title: string; subtitle: string }
  | { kind: 'bookmark'; id: string; target: string; title: string; subtitle: string }
  | { kind: 'sticky'; id: string; color: StickyColorId; title: string; subtitle: string }
  | { kind: 'file'; id: string; node: VfsNode; title: string; subtitle: string; badge?: string }
  | { kind: 'action'; id: string; title: string; subtitle: string; run: () => void };

function findContentSnippet(content: string, qLower: string): { lineNo: number; snippet: string } | null {
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const idx = lines[i].toLowerCase().indexOf(qLower);
    if (idx !== -1) {
      const start = Math.max(0, idx - 24);
      const raw = lines[i].trim();
      const snippet =
        raw.length > 72
          ? `${start > 0 ? '…' : ''}${lines[i].slice(start, start + 72).trim()}…`
          : raw;
      return { lineNo: i + 1, snippet };
    }
  }
  return null;
}

export function Launcher({ open, onClose, vfsVersion, favoriteApps }: LauncherProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const favSet = useMemo(() => new Set<AppId>(favoriteApps ?? []), [favoriteApps]);
  const recentIds = useMemo(() => (open ? kernel.getRecentApps() : []), [open]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCategory('all');
    setSelectedIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(id);
  }, [open]);

  const results = useMemo<SearchResult[]>(() => {
    const trimmed = query.trim();
    const isCommandMode = trimmed.startsWith('>');
    const q = (isCommandMode ? trimmed.slice(1).trim() : trimmed).toLowerCase();

    const themeActions: SearchResult[] = THEME_PACKS.map((pack) => ({
      kind: 'action',
      id: `act-theme-${pack.id}`,
      title: `Theme: ${pack.label}`,
      subtitle: pack.subtitle,
      run: () => {
        void kernel.updateSettings({
          theme: pack.theme,
          accent: pack.accent,
          wallpaper: pack.wallpaper,
        });
        window.dispatchEvent(
          new CustomEvent('akos:terminal-scheme', { detail: pack.terminalScheme }),
        );
        kernel.notify('Theme applied', `${pack.label} activated across desktop & Terminal.`, 'success');
      },
    }));

    const allActions: SearchResult[] = [
      {
        kind: 'action',
        id: 'act-theme',
        title: 'Toggle Dark / Light Theme',
        subtitle: 'Switch desktop appearance instantly',
        run: () => {
          const cur = kernel.getSnapshot().settings.theme;
          void kernel.updateSettings({ theme: cur === 'dark' ? 'light' : 'dark' });
        },
      },
      {
        kind: 'action',
        id: 'act-show-desktop',
        title: 'Show Desktop',
        subtitle: 'Minimize or restore all windows on this workspace',
        run: () => kernel.toggleShowDesktop(),
      },
      {
        kind: 'action',
        id: 'act-tile',
        title: kernel.isWorkspaceTiled()
          ? 'Disable Auto-Tile (Floating Mode)'
          : 'Toggle Auto-Tile on Current Workspace',
        subtitle: 'Automatically arrange windows side-by-side with zero overlap',
        run: () => kernel.toggleWorkspaceTiling(),
      },
      {
        kind: 'action',
        id: 'act-sticky',
        title: 'New Sticky Note on Desktop',
        subtitle: 'Drop a movable, colorable sticky note onto the desktop',
        run: () => {
          window.dispatchEvent(new CustomEvent('akos:new-sticky-note'));
        },
      },
      {
        kind: 'action',
        id: 'act-net',
        title: 'Toggle Linux Network (eth0)',
        subtitle: kernel.linux.getSnapshot().networkEnabled
          ? 'Disable Alpine Linux networking'
          : 'Enable Alpine Linux networking',
        run: () => {
          const enabled = kernel.linux.getSnapshot().networkEnabled;
          kernel.linux.setNetworkEnabled(!enabled);
        },
      },
      {
        kind: 'action',
        id: 'act-alpine',
        title: 'Open Alpine Linux Terminal',
        subtitle: 'Launch the live Alpine Linux 3.25 console',
        run: () => kernel.openApp('terminal', { tab: 'linux' }),
      },
      {
        kind: 'action',
        id: 'act-term',
        title: 'New Quick Shell Session',
        subtitle: 'Open a fresh akos-sh terminal window',
        run: () => kernel.openApp('terminal', { tab: 'shell' }),
      },
      {
        kind: 'action',
        id: 'act-note',
        title: 'New Markdown Note',
        subtitle: 'Create a .md file on Desktop and open in Editor',
        run: () => {
          const name = `Note-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.md`;
          const path = joinPath('/home/user/Desktop', name);
          void kernel.vfs.writeFile(path, `# ${name.replace(/\.md$/, '')}\n\n`).then(() => {
            kernel.openPath(path);
          });
        },
      },
      {
        kind: 'action',
        id: 'act-folder',
        title: 'New Folder on Desktop',
        subtitle: 'Create a new folder in /home/user/Desktop',
        run: () => {
          let i = 1;
          let target = '/home/user/Desktop/New Folder';
          while (kernel.vfs.exists(target)) target = `/home/user/Desktop/New Folder ${++i}`;
          void kernel.vfs.mkdir(target, true).then(() => {
            kernel.notify('Folder created', target, 'success', 'explorer');
          });
        },
      },
      {
        kind: 'action',
        id: 'act-blur',
        title: 'Toggle Glass Blur',
        subtitle: 'Enable or disable translucent backdrop blur',
        run: () => {
          const cur = kernel.getSnapshot().settings.glassBlur;
          void kernel.updateSettings({ glassBlur: !cur });
        },
      },
      {
        kind: 'action',
        id: 'act-fs',
        title: 'Toggle Full Screen',
        subtitle: 'Expand AKOS to fill the entire display',
        run: () => {
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          } else {
            void document.documentElement.requestFullscreen?.().catch(() => {});
          }
        },
      },
      {
        kind: 'action',
        id: 'act-install-git',
        title: 'Install git in Alpine Linux',
        subtitle: 'Runs `apk add --no-cache git` inside the live VM',
        run: () => {
          kernel.openApp('terminal', { tab: 'linux' });
          kernel.linux.runCommand('apk add --no-cache git');
        },
      },
      {
        kind: 'action',
        id: 'act-empty-trash',
        title: 'Empty Recycle Bin',
        subtitle: 'Permanently delete all items in ~/.trash',
        run: () => {
          void kernel.vfs.emptyTrash().then((count) => {
            kernel.notify(
              'Recycle Bin emptied',
              count > 0 ? `Removed ${count} item${count === 1 ? '' : 's'}.` : 'Already empty.',
              'info',
            );
          });
        },
      },
      {
        kind: 'action',
        id: 'act-widgets',
        title: 'Toggle Desktop Widgets',
        subtitle: 'Show or hide Clock, VM Status, and Scratchpad widgets',
        run: () => {
          const cur = Boolean(kernel.getSnapshot().settings.showDesktopWidgets);
          void kernel.updateSettings({ showDesktopWidgets: !cur });
        },
      },
      {
        kind: 'action',
        id: 'act-dnd',
        title: 'Toggle Do Not Disturb',
        subtitle: 'Silence or resume desktop notification toasts',
        run: () => {
          const cur = Boolean(kernel.getSnapshot().settings.doNotDisturb);
          void kernel.updateSettings({ doNotDisturb: !cur });
        },
      },
      {
        kind: 'action',
        id: 'act-clear-vm-cache',
        title: 'Clear Cached VM Snapshot',
        subtitle: 'Free Cache API storage used by the pre-booted Alpine snapshot',
        run: () => {
          void clearCachedSnapshot().then(() => {
            kernel.notify(
              'VM cache cleared',
              'Next boot will download a fresh Alpine snapshot.',
              'info',
            );
          });
        },
      },
      {
        kind: 'action',
        id: 'act-compare',
        title: 'Compare Files (Diff)',
        subtitle: 'Compare two text files in /home/user line by line',
        run: () => window.dispatchEvent(new CustomEvent('akos:open-diff')),
      },
      {
        kind: 'action',
        id: 'act-storage',
        title: 'Open Storage Analyzer',
        subtitle: 'Inspect VFS folder usage and VM snapshot cache',
        run: () => kernel.openApp('settings', { section: 'storage' }),
      },
      {
        kind: 'action',
        id: 'act-settings',
        title: 'Open Settings',
        subtitle: 'Appearance, Desktop, Storage, and Kernel options',
        run: () => kernel.openApp('settings'),
      },
      {
        kind: 'action',
        id: 'act-clear-notes',
        title: 'Clear Notification History',
        subtitle: 'Remove all notifications from Control Center',
        run: () => kernel.clearNotificationHistory(),
      },
      {
        kind: 'action',
        id: 'act-ws1',
        title: 'Switch to Workspace 1',
        subtitle: 'Jump to virtual desktop 1',
        run: () => kernel.switchWorkspace(0),
      },
      {
        kind: 'action',
        id: 'act-ws2',
        title: 'Switch to Workspace 2',
        subtitle: 'Jump to virtual desktop 2',
        run: () => kernel.switchWorkspace(1),
      },
      {
        kind: 'action',
        id: 'act-ws3',
        title: 'Switch to Workspace 3',
        subtitle: 'Jump to virtual desktop 3',
        run: () => kernel.switchWorkspace(2),
      },
      {
        kind: 'action',
        id: 'act-reboot',
        title: 'Replay Boot Sequence',
        subtitle: 'Re-run kernel startup log splash',
        run: () => kernel.replayBoot(),
      },
      ...themeActions,
    ];

    const filteredActions = allActions.filter(
      (a) => !q || a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q),
    );

    if (isCommandMode) {
      return filteredActions;
    }

    // Inline live math evaluation (Spotlight calculator)
    const mathHits: SearchResult[] = [];
    const mathVal = evaluateQuickMath(trimmed);
    if (mathVal !== null) {
      mathHits.push({
        kind: 'math',
        id: 'math-result',
        expr: trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed,
        title: `= ${mathVal}`,
        subtitle: 'Press Enter to copy result to clipboard',
      });
    }

    // Open windows (instant switcher across workspaces)
    const windowHits: SearchResult[] = [];
    if (q) {
      for (const win of kernel.getSnapshot().windows) {
        if (
          win.title.toLowerCase().includes(q) ||
          win.appId.toLowerCase().includes(q)
        ) {
          windowHits.push({
            kind: 'window',
            id: `win-${win.id}`,
            win,
            title: win.title,
            subtitle: `Workspace ${win.workspace + 1}${win.state === 'minimized' ? ' · minimized' : ' · open'}`,
          });
        }
      }
    }

    const filteredApps = APP_MANIFESTS.filter((m) => {
      const matchesQuery =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.shortName.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q);
      if (!matchesQuery) return false;
      if (q) return true;
      if (category === 'all') return true;
      if (category === 'favorites') return favSet.has(m.id);
      if (category === 'recent') return recentIds.includes(m.id);
      return m.category === category;
    });

    if (!q && category === 'recent') {
      filteredApps.sort((a, b) => recentIds.indexOf(a.id) - recentIds.indexOf(b.id));
    } else if (!q && category === 'all') {
      filteredApps.sort((a, b) => Number(favSet.has(b.id)) - Number(favSet.has(a.id)));
    }

    const apps: SearchResult[] = filteredApps.map((m) => ({
      kind: 'app',
      id: `app-${m.id}`,
      appId: m.id,
      title: m.name,
      subtitle: m.description,
    }));

    // Browser bookmarks search
    const bookmarkHits: SearchResult[] = [];
    if (q) {
      for (const b of loadBookmarks()) {
        if (
          b.label.toLowerCase().includes(q) ||
          b.target.toLowerCase().includes(q)
        ) {
          bookmarkHits.push({
            kind: 'bookmark',
            id: `bm-${b.target}`,
            target: b.target,
            title: b.label,
            subtitle: b.target,
          });
        }
      }
    }

    // Desktop sticky notes search
    const stickyHits: SearchResult[] = [];
    if (q) {
      for (const note of loadStickyNotes()) {
        const text = note.text.trim();
        if (!text && !'sticky note'.includes(q)) continue;
        if (text.toLowerCase().includes(q) || 'sticky note'.includes(q)) {
          stickyHits.push({
            kind: 'sticky',
            id: `sticky-${note.id}`,
            color: note.color,
            title: text.split('\n')[0]?.slice(0, 48) || 'Empty sticky note',
            subtitle: 'Desktop Sticky Note — click to show Desktop',
          });
        }
      }
    }

    const files: SearchResult[] = [];
    if (q) {
      const seenPaths = new Set<string>();
      for (const node of kernel.vfs.search(q).slice(0, 6)) {
        if (node.path.startsWith(TRASH_DIR)) continue;
        seenPaths.add(node.path);
        files.push({
          kind: 'file',
          id: `file-${node.path}`,
          node,
          title: node.name,
          subtitle: node.path,
          badge: 'File',
        });
      }
      if (q.length >= 2) {
        const homeNodes = kernel.vfs.walk('/home/user');
        for (const node of homeNodes) {
          if (files.length >= 12) break;
          if (node.type !== 'file' || seenPaths.has(node.path)) continue;
          if (node.path.startsWith(TRASH_DIR)) continue;
          if (!node.content || node.content.startsWith('data:')) continue;
          const match = findContentSnippet(node.content, q);
          if (match) {
            seenPaths.add(node.path);
            files.push({
              kind: 'file',
              id: `content-${node.path}`,
              node,
              title: node.name,
              subtitle: `L${match.lineNo}: ${match.snippet}`,
              badge: 'Match',
            });
          }
        }
      }
    }

    return [
      ...mathHits,
      ...windowHits.slice(0, 4),
      ...apps,
      ...bookmarkHits.slice(0, 4),
      ...stickyHits.slice(0, 4),
      ...files,
      ...(q ? filteredActions : category === 'all' ? filteredActions.slice(0, 4) : []),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, category, vfsVersion, favSet, recentIds, open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, category]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${selectedIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!open) return null;

  const execute = (item: SearchResult | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === 'math') {
      const value = item.title.replace(/^=\s*/, '');
      void navigator.clipboard?.writeText(value).catch(() => {});
      kernel.notify('Copied result', `${item.expr} = ${value}`, 'success');
    } else if (item.kind === 'window') {
      kernel.focusWindow(item.win.id);
    } else if (item.kind === 'bookmark') {
      kernel.openApp('browser', { url: item.target });
    } else if (item.kind === 'sticky') {
      const visible = kernel
        .getSnapshot()
        .windows.filter(
          (w) => w.workspace === kernel.getSnapshot().activeWorkspace && w.state !== 'minimized',
        );
      if (visible.length > 0) kernel.toggleShowDesktop();
    } else if (item.kind === 'app') {
      kernel.openApp(item.appId);
    } else if (item.kind === 'file') {
      kernel.openPath(item.node.path);
    } else {
      item.run();
    }
  };

  const renderActionIcon = (id: string) => {
    if (id === 'act-theme') return <SunMoon size={16} />;
    if (id.startsWith('act-theme-')) return <Palette size={16} />;
    if (id === 'act-show-desktop') return <MonitorDown size={16} />;
    if (id === 'act-sticky') return <StickyNote size={16} />;
    if (id === 'act-net') return <Wifi size={16} />;
    if (id === 'act-alpine') return <Cpu size={16} />;
    if (id === 'act-term') return <Terminal size={16} />;
    if (id === 'act-note') return <FilePlus2 size={16} />;
    if (id === 'act-folder') return <FolderPlus size={16} />;
    if (id === 'act-blur') return <Sparkles size={16} />;
    if (id === 'act-fs') return <Maximize2 size={16} />;
    if (id === 'act-settings') return <Settings size={16} />;
    if (id === 'act-clear-notes') return <Trash2 size={16} />;
    if (id.startsWith('act-ws')) return <Layers size={16} />;
    return <RotateCcw size={16} />;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(results[selectedIndex]);
    }
  };

  return (
    <div className="launcher-backdrop" onPointerDown={onClose}>
      <div
        className="launcher"
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="AKOS Launcher"
      >
        <div className="launcher__search">
          <Search size={18} className="launcher__search-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps, windows, files, bookmarks, notes, math, or > commands…"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="launcher__esc">Esc</kbd>
        </div>

        {!query.trim().startsWith('>') && (
          <div className="launcher__cats" role="tablist" aria-label="Application categories">
            {CATEGORY_TABS.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={category === cat}
                className={`launcher__cat ${category === cat ? 'active' : ''}`}
                onClick={() => setCategory(cat)}
              >
                {cat === 'favorites' ? '★ Favorites' : cat}
              </button>
            ))}
          </div>
        )}

        <div ref={listRef} className="launcher__body" role="listbox" aria-label="Search results">
          {results.length === 0 ? (
            <div className="launcher__empty">
              {!query.trim() && category === 'favorites'
                ? 'No favorite apps yet. Click the star next to any app to pin it here.'
                : !query.trim() && category === 'recent'
                  ? 'No recently launched apps yet.'
                  : `No matching results for “${query}”.`}
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const isFav = item.kind === 'app' && favSet.has(item.appId);
              const stickySwatch =
                item.kind === 'sticky'
                  ? STICKY_COLORS.find((c) => c.id === item.color)?.swatch ?? '#fef08a'
                  : undefined;
              return (
                <div
                  key={item.id}
                  data-idx={idx}
                  className={`launcher__row ${isSelected ? 'launcher__row--selected' : ''} ${item.kind === 'math' ? 'launcher__row--math' : ''}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className="launcher__item"
                    onClick={() => execute(item)}
                  >
                    <span className="launcher__item-icon">
                      {item.kind === 'math' && (
                        <span className="launcher__action-tile launcher__math-tile">
                          <Calculator size={16} />
                        </span>
                      )}
                      {item.kind === 'window' && (
                        <span className="launcher__action-tile">
                          <AppWindow size={16} />
                        </span>
                      )}
                      {item.kind === 'bookmark' && (
                        <span className="launcher__action-tile">
                          <Bookmark size={16} />
                        </span>
                      )}
                      {item.kind === 'sticky' && (
                        <span
                          className="launcher__sticky-tile"
                          style={{ background: stickySwatch }}
                        >
                          <StickyNote size={15} />
                        </span>
                      )}
                      {item.kind === 'app' && <AppIcon appId={item.appId} size="sm" />}
                      {item.kind === 'file' && <FileTypeIcon node={item.node} size={18} />}
                      {item.kind === 'action' && (
                        <span className="launcher__action-tile">{renderActionIcon(item.id)}</span>
                      )}
                    </span>
                    <span className="launcher__item-text">
                      <span
                        className={`launcher__item-title ${item.kind === 'math' ? 'launcher__math-val' : ''}`}
                      >
                        {item.title}
                      </span>
                      <span className="launcher__item-sub">{item.subtitle}</span>
                    </span>
                    <span className="launcher__item-meta">
                      {item.kind === 'math'
                        ? 'Copy'
                        : item.kind === 'window'
                          ? 'Window'
                          : item.kind === 'bookmark'
                            ? 'Bookmark'
                            : item.kind === 'sticky'
                              ? 'Note'
                              : item.kind === 'app'
                                ? 'App'
                                : item.kind === 'file'
                                  ? item.badge ?? 'File'
                                  : 'Command'}
                      {isSelected && <CornerDownLeft size={12} />}
                    </span>
                  </button>
                  {item.kind === 'app' && (
                    <button
                      type="button"
                      className={`launcher__star ${isFav ? 'launcher__star--on' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void kernel.toggleFavoriteApp(item.appId);
                      }}
                      title={isFav ? 'Remove from favorites' : 'Pin to favorites'}
                      aria-label={isFav ? `Unfavorite ${item.title}` : `Favorite ${item.title}`}
                      aria-pressed={isFav}
                    >
                      <Star size={14} fill={isFav ? 'currentColor' : 'none'} />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="launcher__footer">
          <span>↑↓ Navigate</span>
          <span>↵ Run / Copy</span>
          <span>&gt; Commands</span>
          <span>2^10 Math</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
