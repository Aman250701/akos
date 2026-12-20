import { getAppManifest } from '../kernel/appRegistry';
import type { WindowState } from '../kernel/types';
import { AppIcon } from './AppIcon';

interface WindowSwitcherProps {
  windows: WindowState[];
  selectedIndex: number;
  onSelect: (winId: string) => void;
}

export function WindowSwitcher({ windows, selectedIndex, onSelect }: WindowSwitcherProps) {
  if (windows.length === 0) return null;

  return (
    <div className="switcher-backdrop" role="dialog" aria-label="Window switcher">
      <div className="switcher">
        {windows.map((win, idx) => {
          const manifest = getAppManifest(win.appId);
          const selected = idx === selectedIndex;
          return (
            <button
              key={win.id}
              type="button"
              className={`switcher__item ${selected ? 'switcher__item--selected' : ''}`}
              onClick={() => onSelect(win.id)}
            >
              <AppIcon appId={win.appId} size="lg" />
              <span className="switcher__title">{win.title}</span>
              <span className="switcher__meta">
                {manifest.shortName}
                {win.state === 'minimized' ? ' · min' : win.state === 'maximized' ? ' · max' : ''}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
