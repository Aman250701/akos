import { memo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LayoutGrid } from 'lucide-react';
import { APP_MANIFESTS, getAppManifest } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import { isMobileViewport } from '../kernel/layout';
import type { AppId, ContextMenuEntry, WindowState } from '../kernel/types';
import { AppIcon } from './AppIcon';
import { ContextMenu } from './ContextMenu';

interface DockProps {
  windows: WindowState[];
  activeWindowId: string | null;
  pinnedApps?: AppId[];
  onOpenLauncher: () => void;
}

interface DockDragState {
  appId: AppId;
  name: string;
  x: number;
  y: number;
}

export const Dock = memo(function Dock({
  windows,
  activeWindowId,
  pinnedApps,
  onOpenLauncher,
}: DockProps) {
  const [menu, setMenu] = useState<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(
    null,
  );
  const [dragGhost, setDragGhost] = useState<DockDragState | null>(null);
  const suppressClickRef = useRef<AppId | null>(null);

  const pinnedIds = new Set<AppId>(
    Array.isArray(pinnedApps)
      ? pinnedApps
      : APP_MANIFESTS.filter((m) => m.pinnedToDock).map((m) => m.id),
  );
  const items = APP_MANIFESTS.filter(
    (m) => pinnedIds.has(m.id) || windows.some((w) => w.appId === m.id),
  );

  const handleClick = (appId: AppId) => {
    if (suppressClickRef.current === appId) {
      suppressClickRef.current = null;
      return;
    }
    const appWins = windows.filter((w) => w.appId === appId);
    if (appWins.length === 0) {
      kernel.openApp(appId);
      return;
    }
    const activeMatch = appWins.find((w) => w.id === activeWindowId && w.state !== 'minimized');
    if (activeMatch) {
      kernel.minimizeWindow(activeMatch.id);
      return;
    }
    const topWin = [...appWins].sort((a, b) => b.zIndex - a.zIndex)[0];
    if (topWin) kernel.focusWindow(topWin.id);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>, appId: AppId) => {
    if (e.button !== 0) return;
    // On mobile/touch screens let horizontal dock scrolling work without triggering icon drag
    if (e.pointerType === 'touch' || isMobileViewport()) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let dragging = false;

    const onMove = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 10) return;
      dragging = true;
      setDragGhost({
        appId,
        name: getAppManifest(appId).shortName,
        x: ev.clientX,
        y: ev.clientY,
      });
    };

    const onUp = (ev: PointerEvent) => {
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // Already released
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (dragging) {
        suppressClickRef.current = appId;
        setDragGhost(null);
        // If dropped above the dock area, create/move a Desktop shortcut there
        const overDock = Boolean(
          document
            .elementsFromPoint(ev.clientX, ev.clientY)
            .find((n) => n instanceof HTMLElement && n.classList.contains('dock')),
        );
        if (!overDock && ev.clientY < window.innerHeight - 86) {
          void kernel.addDesktopShortcut(appId, { x: ev.clientX - 44, y: ev.clientY - 40 });
        }
        window.setTimeout(() => {
          if (suppressClickRef.current === appId) suppressClickRef.current = null;
        }, 120);
      }
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const openDockMenu = (e: React.MouseEvent, appId: AppId) => {
    e.preventDefault();
    e.stopPropagation();
    const manifest = getAppManifest(appId);
    const hasShortcut = kernel.getDesktopShortcuts().includes(appId);
    const isPinned = pinnedIds.has(appId);
    const appWins = windows.filter((w) => w.appId === appId);
    const entries: ContextMenuEntry[] = [
      {
        id: 'open',
        label: appWins.length > 0 ? `Open New ${manifest.shortName}` : `Open ${manifest.name}`,
        onSelect: () => kernel.openApp(appId),
      },
      ...(appWins.length > 0
        ? [
            {
              id: 'toggle-min',
              label: appWins.some((w) => w.state !== 'minimized') ? 'Minimize Window' : 'Restore Window',
              onSelect: () => {
                const top = [...appWins].sort((a, b) => b.zIndex - a.zIndex)[0];
                if (!top) return;
                if (top.state === 'minimized') kernel.focusWindow(top.id);
                else kernel.minimizeWindow(top.id);
              },
            },
          ]
        : []),
      {
        id: 'pin',
        label: isPinned ? 'Unpin from Dock' : 'Pin to Dock',
        dividerBefore: true,
        onSelect: () => void kernel.toggleDockPin(appId),
      },
      {
        id: 'shortcut',
        label: hasShortcut ? 'Remove Shortcut from Desktop' : 'Add Shortcut to Desktop',
        onSelect: () => {
          if (hasShortcut) void kernel.removeDesktopShortcut(appId);
          else void kernel.addDesktopShortcut(appId);
        },
      },
      ...(appWins.length > 0
        ? [
            {
              id: 'close-all',
              label: appWins.length > 1 ? `Close All (${appWins.length})` : 'Close Window',
              danger: true,
              dividerBefore: true,
              onSelect: () => {
                for (const w of appWins) kernel.requestCloseWindow(w.id);
              },
            },
          ]
        : []),
    ];
    setMenu({ x: e.clientX, y: e.clientY, entries });
  };

  return (
    <div className="dock-wrap">
      <nav className="dock" aria-label="Application dock">
        <button
          type="button"
          className="dock__item dock__launcher"
          onClick={onOpenLauncher}
          title="Applications (Alt+Space)"
          aria-label="Open application launcher"
        >
          <span className="dock__launcher-tile">
            <LayoutGrid size={20} strokeWidth={2} />
          </span>
          <span className="dock__tooltip">Launcher</span>
        </button>

        <span className="dock__divider" />

        {items.map((manifest) => {
          const appWins = windows.filter((w) => w.appId === manifest.id);
          const isRunning = appWins.length > 0;
          const isActive = appWins.some((w) => w.id === activeWindowId && w.state !== 'minimized');
          return (
            <button
              key={manifest.id}
              type="button"
              className={`dock__item ${isActive ? 'dock__item--active' : ''} ${isRunning ? 'dock__item--running' : ''}`}
              onPointerDown={(e) => handlePointerDown(e, manifest.id)}
              onClick={() => handleClick(manifest.id)}
              onContextMenu={(e) => openDockMenu(e, manifest.id)}
              title={`${manifest.name}${appWins.length > 0 ? ` (${appWins.length} running)` : ''} · Right-click for options`}
              aria-label={`${manifest.name}${isRunning ? ' (running)' : ''}`}
              aria-pressed={isActive}
            >
              <span className="dock__tile-wrap">
                <AppIcon appId={manifest.id} size="md" />
                {appWins.length > 1 && <span className="dock__count">{appWins.length}</span>}
              </span>
              <span className="dock__tooltip">{manifest.name}</span>
              <span className="dock__dot" />
            </button>
          );
        })}
      </nav>

      {dragGhost &&
        createPortal(
          <div className="drag-ghost" style={{ left: dragGhost.x, top: dragGhost.y }}>
            <AppIcon appId={dragGhost.appId} size="lg" />
            <span className="desktop-icon__label">+ {dragGhost.name}</span>
          </div>,
          document.body,
        )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} />
      )}
    </div>
  );
});
