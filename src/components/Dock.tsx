import { LayoutGrid } from 'lucide-react';
import { APP_MANIFESTS } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import type { AppId, WindowState } from '../kernel/types';
import { AppIcon } from './AppIcon';

interface DockProps {
  windows: WindowState[];
  activeWindowId: string | null;
  onOpenLauncher: () => void;
}

export function Dock({ windows, activeWindowId, onOpenLauncher }: DockProps) {
  const pinnedIds = new Set<AppId>(APP_MANIFESTS.filter((m) => m.pinnedToDock).map((m) => m.id));
  const items = APP_MANIFESTS.filter(
    (m) => pinnedIds.has(m.id) || windows.some((w) => w.appId === m.id),
  );

  const handleClick = (appId: AppId) => {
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
              onClick={() => handleClick(manifest.id)}
              title={manifest.name}
              aria-label={manifest.name}
            >
              <AppIcon appId={manifest.id} size="md" />
              <span className="dock__tooltip">{manifest.name}</span>
              <span className="dock__dot" />
            </button>
          );
        })}
      </nav>
    </div>
  );
}
