import { memo, useEffect, useState } from 'react';
import { Activity, Bell, BellOff, Cpu, LayoutGrid, Maximize2, Minimize2, MonitorDown, Moon, Search, Sun, WifiOff } from 'lucide-react';
import { getAppManifest } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import {
  createMainThreadCpuSampler,
  formatRamCompact,
  readBrowserHeapMemory,
} from '../kernel/systemInfo';
import type { OsSettings, WindowState } from '../kernel/types';

interface TopBarProps {
  settings: OsSettings;
  activeWindow: WindowState | null;
  activeWorkspace: number;
  occupiedWorkspaces: number[];
  processCount: number;
  notificationCount: number;
  controlOpen: boolean;
  calendarOpen: boolean;
  onToggleControl: () => void;
  onToggleCalendar: () => void;
  onOpenLauncher: () => void;
}

export const TopBar = memo(function TopBar({
  settings,
  activeWindow,
  activeWorkspace,
  occupiedWorkspaces,
  processCount,
  notificationCount,
  controlOpen,
  calendarOpen,
  onToggleControl,
  onToggleCalendar,
  onOpenLauncher,
}: TopBarProps) {
  const [now, setNow] = useState(() => new Date());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [cpuPct, setCpuPct] = useState<number>(0);
  const [heapBytes, setHeapBytes] = useState<{ used: number; limit: number } | null>(() => {
    const h = readBrowserHeapMemory();
    return h ? { used: h.usedBytes, limit: h.limitBytes } : null;
  });
  const [vmRamMb, setVmRamMb] = useState<number | null>(() => {
    const vm = kernel.linux.getSnapshot();
    return vm.status === 'running' || vm.status === 'booting' ? 256 : null;
  });

  useEffect(() => {
    const sampleMem = () => {
      const h = readBrowserHeapMemory();
      setHeapBytes(h ? { used: h.usedBytes, limit: h.limitBytes } : null);
      const vm = kernel.linux.getSnapshot();
      setVmRamMb(vm.status === 'running' || vm.status === 'booting' ? 256 : null);
    };
    const stopCpu = createMainThreadCpuSampler((pct) => {
      setCpuPct(pct);
      sampleMem();
    }, 2000);
    return stopCpu;
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (settings.showClockSeconds) {
      setNow(new Date());
      const id = window.setInterval(() => setNow(new Date()), 1000);
      return () => window.clearInterval(id);
    }
    let intervalId: number | null = null;
    const msUntilNextMin = 60_000 - (Date.now() % 60_000) + 50;
    const timeoutId = window.setTimeout(() => {
      setNow(new Date());
      intervalId = window.setInterval(() => setNow(new Date()), 60_000);
    }, msUntilNextMin);
    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [settings.showClockSeconds]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen may be restricted in some embedded contexts
    }
  };

  const toggleTheme = () => {
    void kernel.updateSettings({
      theme: settings.theme === 'dark' ? 'light' : 'dark',
    });
  };

  const timeStr = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: settings.showClockSeconds ? '2-digit' : undefined,
    hour12: true,
  });
  const dateStr = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  const activeAppLabel = activeWindow ? getAppManifest(activeWindow.appId).name : 'Desktop';

  return (
    <header className="top-bar">
      <div className="top-bar__left">
        <button
          type="button"
          className="top-bar__brand"
          onClick={onOpenLauncher}
          title="Open AKOS Launcher (Ctrl+K / Alt+Space)"
        >
          <svg viewBox="0 0 64 64" width="14" height="14" aria-hidden="true">
            <path
              d="M32 10L52 50H42.2L37.6 40.5H26.4L21.8 50H12L32 10ZM32 23.5L28.9 33H35.1L32 23.5Z"
              fill="currentColor"
            />
          </svg>
          <span>AKOS</span>
        </button>
        <span className="top-bar__sep" />
        <div className="ws-strip" role="tablist" aria-label="Virtual workspaces">
          {[0, 1, 2].map((idx) => (
            <button
              key={idx}
              type="button"
              role="tab"
              aria-selected={activeWorkspace === idx}
              className={`ws-btn ${activeWorkspace === idx ? 'active' : ''} ${occupiedWorkspaces.includes(idx) ? 'has-wins' : ''}`}
              onClick={() => kernel.switchWorkspace(idx)}
              title={`Workspace ${idx + 1} (Ctrl+Alt+Left/Right)`}
            >
              {idx + 1}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`top-bar__tile-btn top-bar__desktop-only ${(settings.tiledWorkspaces ?? []).includes(activeWorkspace) ? 'active' : ''}`}
          onClick={() => kernel.toggleWorkspaceTiling(activeWorkspace)}
          title={
            (settings.tiledWorkspaces ?? []).includes(activeWorkspace)
              ? `Auto-Tile ON for Workspace ${activeWorkspace + 1} (click for floating)`
              : `Enable Auto-Tile on Workspace ${activeWorkspace + 1}`
          }
          aria-label="Toggle auto-tiling"
          aria-pressed={(settings.tiledWorkspaces ?? []).includes(activeWorkspace)}
        >
          <LayoutGrid size={12} />
        </button>
        <span className="top-bar__sep top-bar__desktop-only" />
        <span className="top-bar__active top-bar__desktop-only">{activeAppLabel}</span>
      </div>

      <button
        type="button"
        className="top-bar__search"
        onClick={onOpenLauncher}
        aria-label="Search apps and files"
      >
        <Search size={12} />
        <span>Search apps &amp; files…</span>
        <kbd>Ctrl K</kbd>
      </button>

      <div className="top-bar__right">
        <button
          type="button"
          className="top-bar__chip top-bar__desktop-only"
          onClick={() => kernel.openApp('tasks')}
          title="Open Task Manager"
        >
          <Activity size={12} />
          <span>{processCount}</span>
        </button>

        <button
          type="button"
          className={`top-bar__chip top-bar__perf top-bar__desktop-only ${cpuPct >= 85 ? 'is-hot' : cpuPct >= 60 ? 'is-warm' : ''}`}
          onClick={() => kernel.openApp('tasks', { section: 'status' })}
          title={`Live AKOS main-thread CPU: ${cpuPct}%${
            heapBytes
              ? ` · JS Heap: ${formatRamCompact(heapBytes.used)} / ${formatRamCompact(heapBytes.limit)}`
              : ' · JS Heap API unavailable in this browser'
          }${vmRamMb ? ` · Alpine VM alloc: ${vmRamMb}M` : ''} — Click to open Task Manager`}
          aria-label={`CPU ${cpuPct} percent, RAM ${
            heapBytes ? formatRamCompact(heapBytes.used) : vmRamMb ? `${vmRamMb}M VM` : 'unavailable'
          }`}
        >
          <Cpu size={12} />
          <span className="top-bar__perf-val">CPU {cpuPct}%</span>
          <span className="top-bar__perf-dot">·</span>
          <span className="top-bar__perf-val">
            {heapBytes
              ? `RAM ${formatRamCompact(heapBytes.used)}`
              : vmRamMb
                ? `VM ${vmRamMb}M`
                : 'RAM —'}
          </span>
        </button>

        {!isOnline && (
          <span
            className="pill pill--amber top-bar__offline"
            role="status"
            title="Browser reports offline — Alpine apk/git relays require internet"
          >
            <WifiOff size={11} />
            <span>Offline</span>
          </span>
        )}

        <button
          type="button"
          className="top-bar__icon-btn top-bar__desktop-only"
          onClick={() => kernel.toggleShowDesktop()}
          title="Show Desktop (minimize or restore all windows)"
          aria-label="Show desktop"
        >
          <MonitorDown size={13} />
        </button>

        <button
          type="button"
          className="top-bar__icon-btn top-bar__desktop-only"
          onClick={toggleTheme}
          title={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} theme`}
          aria-label="Toggle theme"
        >
          {settings.theme === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
        </button>

        <button
          type="button"
          className="top-bar__icon-btn top-bar__desktop-only"
          onClick={() => void toggleFullscreen()}
          title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          aria-label="Toggle fullscreen"
        >
          {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>

        <button
          type="button"
          className={`top-bar__icon-btn top-bar__bell ${controlOpen ? 'top-bar__bell--active' : ''}`}
          onClick={onToggleControl}
          title={settings.doNotDisturb ? 'Notification Center (Do Not Disturb On)' : 'Notification Center & Quick Settings'}
          aria-label="Open Notification Center and Quick Settings"
        >
          {settings.doNotDisturb ? <BellOff size={13} /> : <Bell size={13} />}
          {notificationCount > 0 && <span className="top-bar__badge">{Math.min(notificationCount, 9)}</span>}
        </button>

        <button
          type="button"
          className={`top-bar__clock ${calendarOpen ? 'top-bar__clock--active' : ''}`}
          onClick={onToggleCalendar}
          aria-expanded={calendarOpen}
          title="Calendar & Quick Settings"
        >
          <span className="top-bar__date">{dateStr}</span>
          <span className="top-bar__time">{timeStr}</span>
        </button>
      </div>
    </header>
  );
});
