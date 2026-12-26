import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { APP_MAP } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import { getDockSafeBottom, getTopBarHeight, isMobileViewport } from '../kernel/layout';
import { WALLPAPERS } from '../kernel/theme';
import type {
  AppId,
  ContextMenuEntry,
  OsSettings,
  VfsNode,
  WallpaperId,
} from '../kernel/types';
import { TRASH_DIR, downloadVfsNodeToHostAsync, importHostFilesToVfs, joinPath } from '../kernel/vfs';
import { AppIcon, FileTypeIcon, FolderGraphic, TrashIconTile } from './AppIcon';
import { ContextMenu } from './ContextMenu';
import { ConfirmModal } from './ConfirmModal';
import {
  STICKY_RESET_EVENT,
  createStickyNote,
  loadStickyNotes,
  saveStickyNotes,
  type StickyColorId,
  type StickyNote,
} from '../kernel/stickyNotes';
import { DesktopStickyNotes } from './DesktopStickyNotes';
import { DesktopWidgets } from './DesktopWidgets';

interface DesktopProps {
  settings: OsSettings;
  vfsVersion: number;
  booted: boolean;
  onOpenLauncher: () => void;
}

interface DesktopItem {
  id: string;
  label: string;
  kind: 'app' | 'file' | 'trash';
  appId?: AppId;
  node?: VfsNode;
}

interface IconPos {
  x: number;
  y: number;
}

interface DragGhostState {
  item: DesktopItem;
  x: number;
  y: number;
  count: number;
}

const LAYOUT_PATH = '/etc/akos/desktop-layout.json';
const AKOS_DRAG_MIME = 'application/x-akos-paths';
const ICON_W = 88;
const ICON_H = 90;
const START_X = 18;
const START_Y = 50;
const GAP = 12;

function getIconMetrics(): { w: number; h: number; startX: number; startY: number; gap: number } {
  if (isMobileViewport()) {
    return { w: 78, h: 82, startX: 12, startY: getTopBarHeight() + 12, gap: 8 };
  }
  return { w: ICON_W, h: ICON_H, startX: START_X, startY: START_Y, gap: GAP };
}

function defaultPosition(index: number): IconPos {
  const m = getIconMetrics();
  const usableH = Math.max(240, window.innerHeight - m.startY - getDockSafeBottom() - 18);
  const perCol = Math.max(1, Math.floor(usableH / (m.h + m.gap)));
  const col = Math.floor(index / perCol);
  const row = index % perCol;
  return {
    x: m.startX + col * (m.w + m.gap),
    y: m.startY + row * (m.h + m.gap),
  };
}

function clampPos(x: number, y: number, reserveWidgets = false): IconPos {
  const m = getIconMetrics();
  const rightMargin = reserveWidgets && window.innerWidth >= 1024 ? 276 : 10;
  const maxX = Math.max(m.startX, window.innerWidth - m.w - rightMargin);
  const maxY = Math.max(m.startY, window.innerHeight - m.h - getDockSafeBottom() - 8);
  return {
    x: Math.round(Math.max(8, Math.min(maxX, x))),
    y: Math.round(Math.max(getTopBarHeight() + 6, Math.min(maxY, y))),
  };
}

export const Desktop = memo(function Desktop({ settings, vfsVersion, booted, onOpenLauncher }: DesktopProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [positions, setPositions] = useState<Record<string, IconPos>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<DragGhostState | null>(null);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(
    null,
  );
  const [newFolderModal, setNewFolderModal] = useState<{ defaultName: string; value: string } | null>(
    null,
  );
  const [renameModal, setRenameModal] = useState<{ node: VfsNode; value: string } | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<StickyNote[]>(() => loadStickyNotes());
  const [focusStickyId, setFocusStickyId] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [dragOver, setDragOver] = useState(false);
  const [customWpUrl, setCustomWpUrl] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef<string | null>(null);

  const wallpaper = WALLPAPERS[settings.wallpaper] ?? WALLPAPERS.aurora;

  useEffect(() => {
    const wpPath = settings.customWallpaperPath;
    if (!wpPath || !kernel.vfs.exists(wpPath)) {
      setCustomWpUrl(null);
      return;
    }
    let cancelled = false;
    let created: string | null = null;
    void kernel.vfs.readBlob(wpPath).then((blob) => {
      if (cancelled || !blob) return;
      created = URL.createObjectURL(blob);
      setCustomWpUrl(created);
    });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [settings.customWallpaperPath, vfsVersion]);

  // Reload icon positions whenever boot completes or layout changes (e.g., dragging from Dock or factory reset)
  useEffect(() => {
    if (!booted) return;
    try {
      if (kernel.vfs.exists(LAYOUT_PATH)) {
        const parsed = JSON.parse(kernel.vfs.readFile(LAYOUT_PATH)) as Record<string, IconPos>;
        if (parsed && typeof parsed === 'object') {
          setPositions(parsed);
        }
      } else {
        setPositions({});
        setSelectedIds([]);
      }
    } catch {
      setPositions({});
    }
  }, [booted, vfsVersion]);

  const persistPositions = (next: Record<string, IconPos>) => {
    setPositions(next);
    void kernel.vfs.writeFile(LAYOUT_PATH, JSON.stringify(next, null, 2) + '\n', {
      silent: true,
    });
  };

  const items = useMemo<DesktopItem[]>(() => {
    if (!booted || !settings.showDesktopIcons) return [];
    const shortcutIds = kernel.getDesktopShortcuts();
    const appItems: DesktopItem[] = shortcutIds
      .map((id) => APP_MAP[id])
      .filter(Boolean)
      .map((m) => ({
        id: `app:${m.id}`,
        label: m.shortName,
        kind: 'app' as const,
        appId: m.id,
      }));

    let fileItems: DesktopItem[];
    try {
      const desktopDir = kernel.vfs.readdir('/home/user/Desktop');
      fileItems = desktopDir.map((node) => ({
        id: `vfs:${node.path}`,
        label: node.name,
        kind: 'file' as const,
        node,
      }));
    } catch {
      fileItems = [];
    }
    const trashItem: DesktopItem = {
      id: 'sys:trash',
      label: 'Recycle Bin',
      kind: 'trash',
    };
    return [...appItems, trashItem, ...fileItems];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booted, vfsVersion, settings.showDesktopIcons, settings.desktopShortcuts]);

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Collision-free slot allocation that reflows icons cleanly on viewport resize
  const effectivePositions = useMemo<Record<string, IconPos>>(() => {
    void viewport;
    const m = getIconMetrics();
    const map: Record<string, IconPos> = {};
    const occupied: IconPos[] = [];
    const overlaps = (a: IconPos, b: IconPos) =>
      Math.abs(a.x - b.x) < m.w - 8 && Math.abs(a.y - b.y) < m.h - 8;

    for (const item of items) {
      if (positions[item.id]) {
        const clamped = clampPos(positions[item.id].x, positions[item.id].y, Boolean(settings.showDesktopWidgets));
        if (!occupied.some((o) => overlaps(o, clamped))) {
          map[item.id] = clamped;
          occupied.push(clamped);
        }
      }
    }

    let slot = 0;
    for (const item of items) {
      if (map[item.id]) continue;
      let candidate = clampPos(defaultPosition(slot).x, defaultPosition(slot).y, Boolean(settings.showDesktopWidgets));
      while (slot < 160 && occupied.some((o) => overlaps(o, candidate))) {
        slot += 1;
        candidate = clampPos(defaultPosition(slot).x, defaultPosition(slot).y, Boolean(settings.showDesktopWidgets));
      }
      map[item.id] = candidate;
      occupied.push(candidate);
      slot += 1;
    }
    return map;
  }, [items, positions, viewport, settings.showDesktopWidgets]);

  const openItem = (item: DesktopItem) => {
    if (item.kind === 'trash') {
      kernel.openApp('explorer', { cwd: TRASH_DIR });
    } else if (item.kind === 'app' && item.appId) {
      kernel.openApp(item.appId);
    } else if (item.kind === 'file' && item.node) {
      kernel.openPath(item.node.path);
    }
  };

  const trashCount = useMemo(() => {
    void vfsVersion;
    try {
      if (!kernel.vfs.exists(TRASH_DIR)) return 0;
      return kernel.vfs.readdir(TRASH_DIR).filter((n) => n.name !== '.manifest.json').length;
    } catch {
      return 0;
    }
  }, [vfsVersion]);

  const openNewFolderPrompt = () => {
    let idx = 1;
    let candidate = 'New Folder';
    while (kernel.vfs.exists(joinPath('/home/user/Desktop', candidate))) {
      idx += 1;
      candidate = `New Folder ${idx}`;
    }
    setNewFolderModal({ defaultName: candidate, value: candidate });
  };

  const confirmNewFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderModal) return;
    const raw = newFolderModal.value.trim() || newFolderModal.defaultName;
    const safeName = raw.replace(/[\\/]/g, '-');
    setNewFolderModal(null);
    let target = joinPath('/home/user/Desktop', safeName);
    let idx = 2;
    while (kernel.vfs.exists(target)) {
      target = joinPath('/home/user/Desktop', `${safeName} ${idx++}`);
    }
    await kernel.vfs.mkdir(target, true);
    kernel.notify('Folder created', `Created ${target}`, 'success', 'explorer');
  };

  const confirmRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameModal) return;
    const raw = renameModal.value.trim().replace(/[\\/]/g, '-');
    const target = renameModal.node;
    setRenameModal(null);
    if (!raw || raw === target.name) return;
    try {
      const next = await kernel.vfs.rename(target.path, joinPath('/home/user/Desktop', raw));
      // Preserve desktop icon position under the renamed VFS key
      const oldKey = `vfs:${target.path}`;
      const newKey = `vfs:${next.path}`;
      const oldPos = positions[oldKey];
      if (oldPos) {
        setPositions((prev) => {
          const copy = { ...prev, [newKey]: oldPos };
          delete copy[oldKey];
          void kernel.vfs.writeFile(LAYOUT_PATH, JSON.stringify(copy, null, 2) + '\n', {
            silent: true,
          });
          return copy;
        });
      }
      setSelectedIds([newKey]);
      kernel.pushUndo({
        kind: 'rename',
        from: target.path,
        to: next.path,
        label: target.name,
      });
      kernel.notify('Renamed', `${target.name} → ${next.name}`, 'success');
    } catch (err) {
      kernel.notify('Rename failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  useEffect(() => {
    const onReset = () => {
      setStickyNotes([]);
      setFocusStickyId(null);
    };
    const onSync = () => {
      setStickyNotes(loadStickyNotes());
    };
    const onNewSticky = () => {
      spawnStickyNote(Math.max(120, Math.round(window.innerWidth / 2 - 114)), 140, 'yellow');
    };
    window.addEventListener(STICKY_RESET_EVENT, onReset);
    window.addEventListener('akos:sticky-notes-sync', onSync);
    window.addEventListener('akos:new-sticky-note', onNewSticky);
    return () => {
      window.removeEventListener(STICKY_RESET_EVENT, onReset);
      window.removeEventListener('akos:sticky-notes-sync', onSync);
      window.removeEventListener('akos:new-sticky-note', onNewSticky);
    };
  }, []);

  const updateStickyNotes = (next: StickyNote[]) => {
    setStickyNotes(next);
    saveStickyNotes(next);
  };

  const spawnStickyNote = (x: number, y: number, color: StickyColorId = 'yellow') => {
    const note = createStickyNote(x, y, color);
    setStickyNotes((prev) => {
      const next = [...prev, note];
      saveStickyNotes(next);
      return next;
    });
    setFocusStickyId(note.id);
  };

  const openDesktopMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const clickX = e.clientX;
    const clickY = e.clientY;
    const wallpaperOrder = Object.keys(WALLPAPERS) as WallpaperId[];
    const nextWallpaper =
      wallpaperOrder[(wallpaperOrder.indexOf(settings.wallpaper) + 1) % wallpaperOrder.length];

    const entries: ContextMenuEntry[] = [
      {
        id: 'view-menu',
        label: 'View',
        submenu: [
          {
            id: 'clean-grid',
            label: 'Clean Up Grid',
            onSelect: () => {
              const m = getIconMetrics();
              const snapped: Record<string, IconPos> = {};
              const taken = new Set<string>();
              for (const [idx, item] of items.entries()) {
                const cur = effectivePositions[item.id] ?? defaultPosition(idx);
                const col = Math.max(0, Math.round((cur.x - m.startX) / (m.w + m.gap)));
                let row = Math.max(0, Math.round((cur.y - m.startY) / (m.h + m.gap)));
                while (taken.has(`${col},${row}`)) row += 1;
                taken.add(`${col},${row}`);
                snapped[item.id] = clampPos(
                  m.startX + col * (m.w + m.gap),
                  m.startY + row * (m.h + m.gap),
                );
              }
              persistPositions(snapped);
              kernel.notify('Grid cleaned up', 'Snapped desktop icons neatly onto the grid.', 'info');
            },
          },
          {
            id: 'auto-arrange',
            label: 'Auto-Arrange Icons',
            onSelect: () => {
              persistPositions({});
              kernel.notify('Desktop arranged', 'Icons snapped back to the default grid.', 'info');
            },
          },
          {
            id: 'toggle-icons',
            label: 'Show Desktop Icons',
            checked: settings.showDesktopIcons,
            dividerBefore: true,
            onSelect: () =>
              void kernel.updateSettings({ showDesktopIcons: !settings.showDesktopIcons }),
          },
          {
            id: 'toggle-widgets',
            label: 'Show Desktop Widgets',
            checked: Boolean(settings.showDesktopWidgets),
            onSelect: () =>
              void kernel.updateSettings({ showDesktopWidgets: !settings.showDesktopWidgets }),
          },
        ],
      },
      {
        id: 'sort-menu',
        label: 'Sort by',
        submenu: [
          {
            id: 'sort-name',
            label: 'Name',
            onSelect: () => {
              const sorted = [...items].sort((a, b) => a.label.localeCompare(b.label));
              const next: Record<string, IconPos> = {};
              sorted.forEach((item, idx) => {
                next[item.id] = defaultPosition(idx);
              });
              persistPositions(next);
              kernel.notify('Desktop sorted', 'Sorted icons alphabetically by name.', 'info');
            },
          },
          {
            id: 'sort-type',
            label: 'Item type',
            onSelect: () => {
              const rank = (it: DesktopItem) =>
                it.kind === 'app'
                  ? 0
                  : it.kind === 'trash'
                    ? 1
                    : it.node?.type === 'directory'
                      ? 2
                      : 3;
              const sorted = [...items].sort(
                (a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label),
              );
              const next: Record<string, IconPos> = {};
              sorted.forEach((item, idx) => {
                next[item.id] = defaultPosition(idx);
              });
              persistPositions(next);
              kernel.notify(
                'Desktop sorted',
                'Sorted icons by type (Apps, Trash, Folders, Files).',
                'info',
              );
            },
          },
        ],
      },
      ...(kernel.getSnapshot().clipboard?.paths.length
        ? [
            {
              id: 'paste-desktop',
              label: `Paste (${kernel.getSnapshot().clipboard!.paths.length})`,
              shortcut: 'Ctrl+V',
              dividerBefore: true,
              onSelect: () => void kernel.pasteClipboard('/home/user/Desktop'),
            },
          ]
        : []),
      {
        id: 'new-menu',
        label: 'New',
        dividerBefore: true,
        submenu: [
          {
            id: 'new-sticky-note',
            label: 'Sticky Note',
            onSelect: () => spawnStickyNote(clickX, clickY, 'yellow'),
          },
          {
            id: 'new-file',
            label: 'Markdown File',
            onSelect: () => {
              const name = `Note-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.md`;
              const path = joinPath('/home/user/Desktop', name);
              void kernel.vfs.writeFile(path, `# ${name}\n\n`).then(() => {
                kernel.openPath(path);
              });
            },
          },
          {
            id: 'new-folder',
            label: 'Folder…',
            dividerBefore: true,
            onSelect: openNewFolderPrompt,
          },
        ],
      },
      {
        id: 'open-term',
        label: 'Open Terminal Here',
        shortcut: 'Ctrl+Alt+T',
        dividerBefore: true,
        onSelect: () => kernel.openApp('terminal', { cwd: '/home/user/Desktop' }),
      },
      {
        id: 'open-launcher',
        label: 'Open Launcher',
        shortcut: 'Ctrl+K',
        onSelect: onOpenLauncher,
      },
      {
        id: 'next-wall',
        label: `Next Wallpaper (${WALLPAPERS[nextWallpaper].label})`,
        dividerBefore: true,
        onSelect: () => {
          const preset = WALLPAPERS[nextWallpaper];
          void kernel.updateSettings({
            wallpaper: nextWallpaper,
            theme: preset.recommendedTheme,
          });
        },
      },
      {
        id: 'settings',
        label: 'Display Settings…',
        onSelect: () => kernel.openApp('settings'),
      },
    ];
    setMenu({ x: e.clientX, y: e.clientY, entries });
  };

  const openItemMenu = (e: React.MouseEvent, item: DesktopItem) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedIds([item.id]);
    const entries: ContextMenuEntry[] = [
      {
        id: 'open',
        label: 'Open',
        onSelect: () => openItem(item),
      },
    ];
    if (item.kind === 'app' && item.appId) {
      const targetAppId = item.appId;
      entries.push({
        id: 'remove-shortcut',
        label: 'Remove Shortcut from Desktop',
        danger: true,
        dividerBefore: true,
        onSelect: () => void kernel.removeDesktopShortcut(targetAppId),
      });
    } else if (item.kind === 'trash') {
      entries.push({
        id: 'empty-trash',
        label: 'Empty Recycle Bin',
        danger: true,
        dividerBefore: true,
        onSelect: () => setConfirmEmptyTrash(true),
      });
    } else if (item.kind === 'file' && item.node) {
      const target = item.node;
      if (target.type === 'file') {
        entries.push({
          id: 'download',
          label: 'Download to PC',
          onSelect: () => {
            void downloadVfsNodeToHostAsync(kernel.vfs, target).then(() => {
              kernel.notify('Downloaded', `Saved ${target.name} to your computer.`, 'success');
            });
          },
        });
      } else {
        entries.push({
          id: 'open-editor-dir',
          label: 'Open in Editor',
          onSelect: () => kernel.openApp('editor', { cwd: target.path }),
        });
      }
      entries.push({
        id: 'copy',
        label: 'Copy',
        shortcut: 'Ctrl+C',
        dividerBefore: true,
        onSelect: () => kernel.setClipboard('copy', [target.path]),
      });
      entries.push({
        id: 'cut',
        label: 'Cut',
        shortcut: 'Ctrl+X',
        onSelect: () => kernel.setClipboard('cut', [target.path]),
      });
      entries.push({
        id: 'rename',
        label: 'Rename',
        shortcut: 'F2',
        onSelect: () => setRenameModal({ node: target, value: target.name }),
      });
      entries.push({
        id: 'reveal',
        label: 'Show in File Explorer',
        onSelect: () => kernel.openApp('explorer', { cwd: '/home/user/Desktop' }),
      });
      entries.push({
        id: 'delete',
        label: 'Move to Recycle Bin',
        danger: true,
        dividerBefore: true,
        onSelect: () => {
          void kernel.vfs.moveToTrash(target.path).then((moved) => {
            kernel.pushUndo({
              kind: 'trash',
              trashPath: moved.path,
              originalPath: target.path,
              label: target.name,
            });
            kernel.notify('Moved to Recycle Bin', `${target.name} moved. Press Ctrl+Z to undo.`, 'info');
          });
        },
      });
    }
    setMenu({ x: e.clientX, y: e.clientY, entries });
  };

  const findDropDirUnderPoint = (
    clientX: number,
    clientY: number,
    excludedPaths: Set<string>,
  ): string | null => {
    const stack = document.elementsFromPoint(clientX, clientY);
    for (const node of stack) {
      if (!(node instanceof HTMLElement)) continue;
      const targetEl = node.closest('[data-akos-drop-dir]') as HTMLElement | null;
      const dropDir = targetEl?.dataset.akosDropDir;
      if (!dropDir) continue;
      // Ignore dropping onto itself or into a descendant of a dragged folder
      let invalid = false;
      for (const p of excludedPaths) {
        if (dropDir === p || dropDir.startsWith(`${p}/`)) {
          invalid = true;
          break;
        }
      }
      if (!invalid) return dropDir;
    }
    return null;
  };

  const handleIconPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    item: DesktopItem,
    index: number,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const nextSelected =
      e.ctrlKey || e.metaKey
        ? selectedIds.includes(item.id)
          ? selectedIds.filter((id) => id !== item.id)
          : [...selectedIds, item.id]
        : selectedIds.includes(item.id)
          ? selectedIds
          : [item.id];
    setSelectedIds(nextSelected);

    const draggedPaths =
      item.kind === 'file' && item.node
        ? nextSelected.includes(item.id)
          ? items
              .filter((it) => nextSelected.includes(it.id) && it.kind === 'file' && it.node)
              .map((it) => it.node!.path)
          : [item.node.path]
        : [];
    const excludedSet = new Set(draggedPaths);

    const origin = effectivePositions[item.id] ?? positions[item.id] ?? defaultPosition(index);
    const startX = e.clientX;
    const startY = e.clientY;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);

    let moved = false;
    let latestPos = origin;
    let lastClientX = startX;
    let lastClientY = startY;
    let lastDropDir: string | null = null;
    let rafId = 0;

    const flushDragFrame = () => {
      rafId = 0;
      setDragGhost({
        item,
        x: lastClientX,
        y: lastClientY,
        count: Math.max(1, draggedPaths.length),
      });
      if (draggedPaths.length > 0) {
        const nextDrop = findDropDirUnderPoint(lastClientX, lastClientY, excludedSet);
        if (nextDrop !== lastDropDir) {
          lastDropDir = nextDrop;
          setDropTargetDir(nextDrop);
        }
      }
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) {
        moved = true;
        setDraggingId(item.id);
      }
      latestPos = clampPos(origin.x + dx, origin.y + dy);
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      if (!rafId) rafId = window.requestAnimationFrame(flushDragFrame);
    };

    const onUp = (ev: PointerEvent) => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already released
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);

      if (moved) {
        suppressClickRef.current = item.id;
        setDraggingId(null);
        setDragGhost(null);
        setDropTargetDir(null);

        // Drop onto Desktop folder, Recycle Bin, or open File Explorer folder/sidebar
        if (draggedPaths.length > 0) {
          const dropDir = findDropDirUnderPoint(ev.clientX, ev.clientY, excludedSet);
          if (dropDir) {
            void kernel.movePathsToDir(draggedPaths, dropDir);
            setSelectedIds([]);
            window.setTimeout(() => {
              if (suppressClickRef.current === item.id) suppressClickRef.current = null;
            }, 80);
            return;
          }
        }

        const snapped = clampPos(
          Math.round(latestPos.x / 8) * 8,
          Math.round(latestPos.y / 8) * 8,
        );
        setPositions((prev) => {
          const next = { ...prev, [item.id]: snapped };
          void kernel.vfs.writeFile(LAYOUT_PATH, JSON.stringify(next, null, 2) + '\n', {
            silent: true,
          });
          return next;
        });
        window.setTimeout(() => {
          if (suppressClickRef.current === item.id) suppressClickRef.current = null;
        }, 80);
      }
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const handleDesktopKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') {
      return;
    }
    const selPaths = items
      .filter((it) => selectedIds.includes(it.id) && it.kind === 'file' && it.node)
      .map((it) => it.node!.path);

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selPaths.length > 0) {
      e.preventDefault();
      kernel.setClipboard('copy', selPaths);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && selPaths.length > 0) {
      e.preventDefault();
      kernel.setClipboard('cut', selPaths);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      void kernel.pasteClipboard('/home/user/Desktop');
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      void kernel.undoLastFileOp();
    } else if (e.key === 'Delete' && selPaths.length > 0) {
      e.preventDefault();
      void (async () => {
        for (const p of selPaths) {
          const moved = await kernel.vfs.moveToTrash(p);
          kernel.pushUndo({
            kind: 'trash',
            trashPath: moved.path,
            originalPath: p,
            label: p.split('/').pop() || p,
          });
        }
        setSelectedIds([]);
        kernel.notify(
          'Moved to Recycle Bin',
          `Moved ${selPaths.length} item${selPaths.length === 1 ? '' : 's'}. Press Ctrl+Z to undo.`,
          'info',
        );
      })();
    } else if (e.key === 'F2' && selectedIds.length === 1) {
      const selItem = items.find((it) => it.id === selectedIds[0] && it.kind === 'file' && it.node);
      if (selItem?.node) {
        e.preventDefault();
        setRenameModal({ node: selItem.node, value: selItem.node.name });
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelectedIds(items.map((it) => it.id));
    } else if (e.key === 'Enter' && selectedIds.length === 1) {
      const selItem = items.find((it) => it.id === selectedIds[0]);
      if (selItem) {
        e.preventDefault();
        openItem(selItem);
      }
    } else if (e.key === 'Escape' && selectedIds.length > 0) {
      setSelectedIds([]);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.desktop-icon')) return;
    if (!e.ctrlKey && !e.metaKey) setSelectedIds([]);
    const startX = e.clientX;
    const startY = e.clientY;
    let lastClientX = startX;
    let lastClientY = startY;
    let lastHitsSig = '';
    let rafId = 0;

    const flushMarquee = () => {
      rafId = 0;
      const left = Math.min(startX, lastClientX);
      const top = Math.min(startY, lastClientY);
      const width = Math.abs(lastClientX - startX);
      const height = Math.abs(lastClientY - startY);
      if (width > 6 || height > 6) {
        const m = getIconMetrics();
        setMarquee({ x: left, y: top, width, height });
        const right = left + width;
        const bottom = top + height;
        const hits = items
          .filter((it, idx) => {
            const p = effectivePositions[it.id] ?? defaultPosition(idx);
            const c = clampPos(p.x, p.y);
            return c.x < right && c.x + m.w > left && c.y < bottom && c.y + m.h > top;
          })
          .map((it) => it.id);
        const sig = hits.join('\0');
        if (sig !== lastHitsSig) {
          lastHitsSig = sig;
          setSelectedIds(hits);
        }
      }
    };

    const onMove = (ev: PointerEvent) => {
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      if (!rafId) rafId = window.requestAnimationFrame(flushMarquee);
    };
    const onUp = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      setMarquee(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleDrop = async (e: React.DragEvent) => {
    const internal = e.dataTransfer.getData(AKOS_DRAG_MIME);
    if (internal) {
      e.preventDefault();
      setDragOver(false);
      try {
        const paths = JSON.parse(internal) as string[];
        await kernel.movePathsToDir(paths, '/home/user/Desktop');
      } catch {
        // Ignore malformed payload
      }
      return;
    }
    if (!e.dataTransfer.files?.length) return;
    e.preventDefault();
    setDragOver(false);
    const count = await importHostFilesToVfs(kernel.vfs, '/home/user/Desktop', e.dataTransfer.files);
    kernel.notify(
      'Imported to Desktop',
      `Added ${count} file${count === 1 ? '' : 's'} to /home/user/Desktop.`,
      'success',
      'explorer',
    );
  };

  return (
    <div
      ref={surfaceRef}
      tabIndex={0}
      className={`desktop ${customWpUrl || wallpaper.recommendedTheme === 'dark' ? 'desktop--dark-wp' : 'desktop--light-wp'} ${dragOver ? 'desktop--drop' : ''}`}
      style={{ background: wallpaper.background }}
      onKeyDown={handleDesktopKeyDown}
      onContextMenu={openDesktopMenu}
      onPointerDown={handlePointerDown}
      onDragOver={(e) => {
        if (
          !e.dataTransfer.types.includes('Files') &&
          !e.dataTransfer.types.includes(AKOS_DRAG_MIME)
        ) {
          return;
        }
        e.preventDefault();
        if (e.dataTransfer.types.includes('Files') && !dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {customWpUrl && (
        <img
          src={customWpUrl}
          alt=""
          aria-hidden="true"
          className="desktop__custom-wp"
          style={{ objectFit: settings.customWallpaperFit ?? 'cover' }}
        />
      )}
      <div className="desktop__watermark" aria-hidden="true">
        <span>AKOS</span>
      </div>

      {booted && settings.showDesktopWidgets && (
        <DesktopWidgets settings={settings} vfsVersion={vfsVersion} />
      )}

      <DesktopStickyNotes
        notes={stickyNotes}
        focusNoteId={focusStickyId}
        onFocusHandled={() => setFocusStickyId(null)}
        onChange={updateStickyNotes}
        onAddNote={spawnStickyNote}
      />

      {settings.showDesktopIcons && (
        <div className="desktop-canvas">
          {items.map((item, idx) => {
            const selected = selectedIds.includes(item.id);
            const dragging = draggingId === item.id;
            const dropDir =
              item.kind === 'trash'
                ? TRASH_DIR
                : item.kind === 'file' && item.node?.type === 'directory'
                  ? item.node.path
                  : undefined;
            const isDropTarget = Boolean(dropDir && dropTargetDir === dropDir);
            const pos = effectivePositions[item.id] ?? defaultPosition(idx);
            const clamped = clampPos(pos.x, pos.y, Boolean(settings.showDesktopWidgets));
            return (
              <button
                key={item.id}
                type="button"
                data-akos-drop-dir={dropDir}
                aria-label={item.label}
                aria-pressed={selected}
                title={item.node ? item.node.path : item.label}
                className={`desktop-icon ${selected ? 'desktop-icon--selected' : ''} ${dragging ? 'desktop-icon--ghost-source' : ''} ${isDropTarget ? 'desktop-icon--drop-target' : ''}`}
                style={{ left: clamped.x, top: clamped.y }}
                onPointerDown={(e) => handleIconPointerDown(e, item, idx)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current === item.id) return;
                  if (!e.ctrlKey && !e.metaKey) setSelectedIds([item.id]);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  openItem(item);
                }}
                onContextMenu={(e) => openItemMenu(e, item)}
              >
                <span className="desktop-icon__glyph">
                  {item.kind === 'app' && item.appId && <AppIcon appId={item.appId} size="lg" />}
                  {item.kind === 'trash' && <TrashIconTile itemCount={trashCount} />}
                  {item.kind === 'file' && item.node && item.node.type === 'directory' && (
                    <FolderGraphic size={48} />
                  )}
                  {item.kind === 'file' && item.node && item.node.type === 'file' && (
                    <span className="desktop-file-tile">
                      <FileTypeIcon node={item.node} size={26} />
                    </span>
                  )}
                </span>
                <span className="desktop-icon__label">{item.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {dragGhost &&
        createPortal(
          <div
            className="drag-ghost"
            style={{ left: dragGhost.x, top: dragGhost.y }}
          >
            <span className="desktop-icon__glyph">
              {dragGhost.item.kind === 'app' && dragGhost.item.appId && (
                <AppIcon appId={dragGhost.item.appId} size="lg" />
              )}
              {dragGhost.item.kind === 'trash' && <TrashIconTile itemCount={trashCount} />}
              {dragGhost.item.kind === 'file' &&
                dragGhost.item.node &&
                dragGhost.item.node.type === 'directory' && <FolderGraphic size={48} />}
              {dragGhost.item.kind === 'file' &&
                dragGhost.item.node &&
                dragGhost.item.node.type === 'file' && (
                  <span className="desktop-file-tile">
                    <FileTypeIcon node={dragGhost.item.node} size={26} />
                  </span>
                )}
            </span>
            <span className="desktop-icon__label">
              {dragGhost.count > 1 ? `${dragGhost.count} items` : dragGhost.item.label}
            </span>
          </div>,
          document.body,
        )}

      {marquee && (
        <div
          className="desktop-marquee"
          style={{
            left: marquee.x,
            top: marquee.y,
            width: marquee.width,
            height: marquee.height,
          }}
        />
      )}

      {dragOver && (
        <div className="desktop-drop-banner">Drop files to save into /home/user/Desktop</div>
      )}

      {newFolderModal &&
        createPortal(
          <div className="modal-backdrop" onPointerDown={() => setNewFolderModal(null)}>
            <form
              className="akos-modal"
              onPointerDown={(e) => e.stopPropagation()}
              onSubmit={(e) => void confirmNewFolder(e)}
            >
              <div className="akos-modal__head">
                <FolderGraphic size={34} />
                <div>
                  <h3>New Folder</h3>
                  <p>Create a folder on /home/user/Desktop</p>
                </div>
              </div>
              <input
                type="text"
                className="akos-modal__input"
                value={newFolderModal.value}
                onChange={(e) =>
                  setNewFolderModal((prev) => (prev ? { ...prev, value: e.target.value } : null))
                }
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setNewFolderModal(null);
                }}
                autoFocus
                placeholder={newFolderModal.defaultName}
              />
              <div className="akos-modal__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setNewFolderModal(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn--primary">
                  Create Folder
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {renameModal &&
        createPortal(
          <div className="modal-backdrop" onPointerDown={() => setRenameModal(null)}>
            <form
              className="akos-modal"
              onPointerDown={(e) => e.stopPropagation()}
              onSubmit={(e) => void confirmRename(e)}
            >
              <div className="akos-modal__head">
                {renameModal.node.type === 'directory' ? (
                  <FolderGraphic size={34} />
                ) : (
                  <span className="desktop-file-tile">
                    <FileTypeIcon node={renameModal.node} size={22} />
                  </span>
                )}
                <div>
                  <h3>Rename</h3>
                  <p>{renameModal.node.path}</p>
                </div>
              </div>
              <input
                type="text"
                className="akos-modal__input"
                value={renameModal.value}
                onChange={(e) =>
                  setRenameModal((prev) => (prev ? { ...prev, value: e.target.value } : null))
                }
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setRenameModal(null);
                }}
                autoFocus
              />
              <div className="akos-modal__actions">
                <button type="button" className="btn btn--ghost" onClick={() => setRenameModal(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn--primary">
                  Rename
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {confirmEmptyTrash && (
        <ConfirmModal
          title="Empty Recycle Bin?"
          body="All items inside the Recycle Bin will be permanently deleted."
          confirmLabel="Empty Recycle Bin"
          onCancel={() => setConfirmEmptyTrash(false)}
          onConfirm={() => {
            setConfirmEmptyTrash(false);
            void kernel.vfs.emptyTrash().then((count) => {
              kernel.notify(
                'Recycle Bin emptied',
                count > 0 ? `Removed ${count} item${count === 1 ? '' : 's'}.` : 'Already empty.',
                'info',
              );
            });
          }}
        />
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          entries={menu.entries}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
});
