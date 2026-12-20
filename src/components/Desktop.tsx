import { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { APP_MANIFESTS } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import { WALLPAPERS } from '../kernel/theme';
import type {
  AppId,
  ContextMenuEntry,
  OsSettings,
  VfsNode,
  WallpaperId,
} from '../kernel/types';
import { TRASH_DIR, downloadVfsNodeToHost, importHostFilesToVfs, joinPath } from '../kernel/vfs';
import { AppIcon, FileTypeIcon } from './AppIcon';
import { ContextMenu } from './ContextMenu';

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

const LAYOUT_PATH = '/etc/akos/desktop-layout.json';
const ICON_W = 88;
const ICON_H = 88;
const START_X = 18;
const START_Y = 50;
const GAP = 10;

function defaultPosition(index: number): IconPos {
  const usableH = Math.max(240, window.innerHeight - START_Y - 96);
  const perCol = Math.max(1, Math.floor(usableH / (ICON_H + GAP)));
  const col = Math.floor(index / perCol);
  const row = index % perCol;
  return {
    x: START_X + col * (ICON_W + GAP),
    y: START_Y + row * (ICON_H + GAP),
  };
}

function clampPos(x: number, y: number): IconPos {
  const maxX = Math.max(START_X, window.innerWidth - ICON_W - 12);
  const maxY = Math.max(START_Y, window.innerHeight - ICON_H - 86);
  return {
    x: Math.round(Math.max(8, Math.min(maxX, x))),
    y: Math.round(Math.max(40, Math.min(maxY, y))),
  };
}

export function Desktop({ settings, vfsVersion, booted, onOpenLauncher }: DesktopProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [positions, setPositions] = useState<Record<string, IconPos>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(
    null,
  );
  const [dragOver, setDragOver] = useState(false);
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
    if (!booted) return;
    try {
      if (kernel.vfs.exists(LAYOUT_PATH)) {
        const parsed = JSON.parse(kernel.vfs.readFile(LAYOUT_PATH)) as Record<string, IconPos>;
        if (parsed && typeof parsed === 'object') {
          setPositions(parsed);
        }
      }
    } catch {
      // Ignore corrupt layout file
    }
  }, [booted]);

  const persistPositions = (next: Record<string, IconPos>) => {
    setPositions(next);
    void kernel.vfs.writeFile(LAYOUT_PATH, JSON.stringify(next, null, 2) + '\n', {
      silent: true,
    });
  };

  const items = useMemo<DesktopItem[]>(() => {
    if (!booted || !settings.showDesktopIcons) return [];
    const appItems: DesktopItem[] = APP_MANIFESTS.filter((m) => m.desktopIcon).map((m) => ({
      id: `app:${m.id}`,
      label: m.shortName,
      kind: 'app',
      appId: m.id,
    }));

    let fileItems: DesktopItem[] = [];
    try {
      const desktopDir = kernel.vfs.readdir('/home/user/Desktop');
      fileItems = desktopDir.map((node) => ({
        id: `vfs:${node.path}`,
        label: node.name,
        kind: 'file',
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
  }, [booted, vfsVersion, settings.showDesktopIcons]);

  const openItem = (item: DesktopItem) => {
    if (item.kind === 'trash') {
      kernel.openApp('explorer', { cwd: TRASH_DIR });
    } else if (item.kind === 'app' && item.appId) {
      kernel.openApp(item.appId);
    } else if (item.kind === 'file' && item.node) {
      kernel.openPath(item.node.path);
    }
  };

  const openDesktopMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const wallpaperOrder = Object.keys(WALLPAPERS) as WallpaperId[];
    const nextWallpaper =
      wallpaperOrder[(wallpaperOrder.indexOf(settings.wallpaper) + 1) % wallpaperOrder.length];

    const entries: ContextMenuEntry[] = [
      {
        id: 'new-file',
        label: 'New Note on Desktop',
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
        label: 'New Folder',
        onSelect: () => {
          const name = `Folder-${Math.floor(Math.random() * 900 + 100)}`;
          void kernel.vfs.mkdir(joinPath('/home/user/Desktop', name), true);
        },
      },
      {
        id: 'auto-arrange',
        label: 'Auto-Arrange Icons',
        dividerBefore: true,
        onSelect: () => {
          persistPositions({});
          kernel.notify('Desktop arranged', 'Icons snapped back to the default grid.', 'info');
        },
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
        id: 'toggle-icons',
        label: settings.showDesktopIcons ? 'Hide Desktop Icons' : 'Show Desktop Icons',
        onSelect: () => void kernel.updateSettings({ showDesktopIcons: !settings.showDesktopIcons }),
      },
      {
        id: 'settings',
        label: 'Display Settings…',
        dividerBefore: true,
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
    if (item.kind === 'trash') {
      entries.push({
        id: 'empty-trash',
        label: 'Empty Recycle Bin',
        danger: true,
        dividerBefore: true,
        onSelect: () => {
          void kernel.vfs.emptyTrash().then((count) => {
            kernel.notify(
              'Recycle Bin emptied',
              count > 0 ? `Removed ${count} item${count === 1 ? '' : 's'}.` : 'Already empty.',
              'info',
            );
          });
        },
      });
    } else if (item.kind === 'file' && item.node) {
      const target = item.node;
      if (target.type === 'file') {
        entries.push({
          id: 'download',
          label: 'Download to PC',
          onSelect: () => {
            downloadVfsNodeToHost(target);
            kernel.notify('Downloaded', `Saved ${target.name} to your computer.`, 'success');
          },
        });
      }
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
          void kernel.vfs.moveToTrash(target.path).then(() => {
            kernel.notify('Moved to Recycle Bin', `${target.name} can be restored later.`, 'info');
          });
        },
      });
    }
    setMenu({ x: e.clientX, y: e.clientY, entries });
  };

  const handleIconPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    item: DesktopItem,
    index: number,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setSelectedIds([item.id]);

    const origin = positions[item.id] ?? defaultPosition(index);
    const startX = e.clientX;
    const startY = e.clientY;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);

    let moved = false;
    let latestPos = origin;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      if (!moved) {
        moved = true;
        setDraggingId(item.id);
      }
      latestPos = clampPos(origin.x + dx, origin.y + dy);
      setPositions((prev) => ({ ...prev, [item.id]: latestPos }));
    };

    const onUp = () => {
      el.releasePointerCapture(e.pointerId);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (moved) {
        suppressClickRef.current = item.id;
        setDraggingId(null);
        // Subtle 8px alignment snap on release for crisp spacing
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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.desktop-icon')) return;
    setSelectedIds([]);
    const startX = e.clientX;
    const startY = e.clientY;

    const onMove = (ev: PointerEvent) => {
      const left = Math.min(startX, ev.clientX);
      const top = Math.min(startY, ev.clientY);
      const width = Math.abs(ev.clientX - startX);
      const height = Math.abs(ev.clientY - startY);
      if (width > 6 || height > 6) {
        setMarquee({ x: left, y: top, width, height });
      }
    };
    const onUp = () => {
      setMarquee(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleDrop = async (e: React.DragEvent) => {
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
      className={`desktop ${dragOver ? 'desktop--drop' : ''}`}
      style={{ background: wallpaper.background }}
      onContextMenu={openDesktopMenu}
      onPointerDown={handlePointerDown}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <div className="desktop__watermark" aria-hidden="true">
        <span>AKOS</span>
      </div>

      {settings.showDesktopIcons && (
        <div className="desktop-canvas">
          {items.map((item, idx) => {
            const selected = selectedIds.includes(item.id);
            const dragging = draggingId === item.id;
            const pos = positions[item.id] ?? defaultPosition(idx);
            const clamped = clampPos(pos.x, pos.y);
            return (
              <button
                key={item.id}
                type="button"
                className={`desktop-icon ${selected ? 'desktop-icon--selected' : ''} ${dragging ? 'desktop-icon--dragging' : ''}`}
                style={{ left: clamped.x, top: clamped.y }}
                onPointerDown={(e) => handleIconPointerDown(e, item, idx)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current === item.id) return;
                  setSelectedIds([item.id]);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  openItem(item);
                }}
                onContextMenu={(e) => openItemMenu(e, item)}
              >
                <span className="desktop-icon__glyph">
                  {item.kind === 'app' && item.appId && <AppIcon appId={item.appId} size="lg" />}
                  {item.kind === 'trash' && (
                    <span className="desktop-file-tile">
                      <Trash2 size={24} className="muted" />
                    </span>
                  )}
                  {item.kind === 'file' && item.node && (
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
}
