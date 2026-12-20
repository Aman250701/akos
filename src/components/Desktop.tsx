import { useMemo, useRef, useState } from 'react';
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
import { joinPath } from '../kernel/vfs';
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
  kind: 'app' | 'file';
  appId?: AppId;
  node?: VfsNode;
}

export function Desktop({ settings, vfsVersion, booted, onOpenLauncher }: DesktopProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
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

  const wallpaper = WALLPAPERS[settings.wallpaper] ?? WALLPAPERS.aurora;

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
    return [...appItems, ...fileItems];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booted, vfsVersion, settings.showDesktopIcons]);

  const openItem = (item: DesktopItem) => {
    if (item.kind === 'app' && item.appId) {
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
    if (item.kind === 'file' && item.node) {
      const target = item.node;
      entries.push({
        id: 'reveal',
        label: 'Show in File Explorer',
        onSelect: () => kernel.openApp('explorer', { cwd: '/home/user/Desktop' }),
      });
      entries.push({
        id: 'delete',
        label: 'Delete',
        danger: true,
        dividerBefore: true,
        onSelect: () => {
          void kernel.vfs.delete(target.path, true).then(() => {
            kernel.notify('Deleted', `Removed ${target.name}`, 'info');
          });
        },
      });
    }
    setMenu({ x: e.clientX, y: e.clientY, entries });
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
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    for (const file of files) {
      const dest = joinPath('/home/user/Desktop', file.name);
      if (file.type.startsWith('image/')) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.readAsDataURL(file);
        });
        await kernel.vfs.writeFile(dest, dataUrl, { mimeType: file.type });
      } else {
        const text = await file.text();
        await kernel.vfs.writeFile(dest, text, { mimeType: file.type || 'text/plain' });
      }
    }
    kernel.notify(
      'Imported to Desktop',
      `Added ${files.length} file${files.length === 1 ? '' : 's'} to /home/user/Desktop.`,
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
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      <div className="desktop__watermark" aria-hidden="true">
        <span>AKOS</span>
      </div>

      {settings.showDesktopIcons && (
        <div className="desktop-grid">
          {items.map((item) => {
            const selected = selectedIds.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`desktop-icon ${selected ? 'desktop-icon--selected' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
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
