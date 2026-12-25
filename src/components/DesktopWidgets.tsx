import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Cpu, StickyNote, Terminal as TerminalIcon } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import type { OsSettings } from '../kernel/types';

const SCRATCH_PATH = '/home/user/Documents/scratch.md';

interface DesktopWidgetsProps {
  settings: OsSettings;
  vfsVersion: number;
}

export function DesktopWidgets({ settings, vfsVersion }: DesktopWidgetsProps) {
  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );
  const [now, setNow] = useState(() => new Date());
  const [scratch, setScratch] = useState(() => {
    try {
      return kernel.vfs.exists(SCRATCH_PATH) ? kernel.vfs.readFile(SCRATCH_PATH) : '';
    } catch {
      return '';
    }
  });
  const saveTimerRef = useRef<number | null>(null);
  const editingRef = useRef(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (editingRef.current) return;
    try {
      const latest = kernel.vfs.exists(SCRATCH_PATH) ? kernel.vfs.readFile(SCRATCH_PATH) : '';
      setScratch(latest);
    } catch {
      // Ignore read errors
    }
  }, [vfsVersion]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const handleScratchChange = (val: string) => {
    editingRef.current = true;
    setScratch(val);
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void kernel.vfs.writeFile(SCRATCH_PATH, val, { silent: true }).finally(() => {
        editingRef.current = false;
      });
    }, 450);
  };

  const timeStr = now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: settings.showClockSeconds ? '2-digit' : undefined,
  });
  const dateStr = now.toLocaleDateString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  return (
    <aside
      className="desktop-widgets"
      aria-label="Desktop widgets"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <section className="desktop-widget desktop-widget--clock">
        <div className="desktop-widget__time mono">{timeStr}</div>
        <div className="desktop-widget__date">{dateStr}</div>
      </section>

      <section className="desktop-widget desktop-widget--vm">
        <div className="desktop-widget__head">
          <Cpu size={13} />
          <span>Alpine Linux 3.25</span>
          <span
            className={`pill ${
              vm.status === 'running'
                ? 'pill--ok'
                : vm.status === 'booting'
                  ? 'pill--amber'
                  : 'pill--muted'
            }`}
          >
            {vm.status === 'running' ? (vm.bootMode === 'snapshot' ? 'fast' : 'live') : vm.status}
          </span>
        </div>
        <div className="desktop-widget__stats mono">
          <span>{vm.eth0Ip ? `eth0 ${vm.eth0Ip}` : 'eth0 offline'}</span>
          <span>·</span>
          <span>{vm.syncedFileCount} synced</span>
        </div>
        <button
          type="button"
          className="tool-btn"
          onClick={() => kernel.openApp('terminal', { tab: 'linux' })}
        >
          <TerminalIcon size={12} />
          <span>Open Terminal</span>
        </button>
      </section>

      <section className="desktop-widget desktop-widget--scratch">
        <div className="desktop-widget__head">
          <StickyNote size={13} />
          <span>Scratchpad</span>
          <span className="muted mono" style={{ marginLeft: 'auto', fontSize: 10 }}>
            scratch.md
          </span>
        </div>
        <textarea
          className="desktop-widget__textarea"
          value={scratch}
          onChange={(e) => handleScratchChange(e.target.value)}
          placeholder="Quick notes synced to ~/Documents/scratch.md…"
          rows={4}
          aria-label="Desktop scratchpad"
        />
      </section>
    </aside>
  );
}
