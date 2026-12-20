import { useEffect, useRef, useSyncExternalStore } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Cpu,
  HardDrive,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';

export function LinuxConsole() {
  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  useEffect(() => {
    void kernel.linux.checkAssets();
  }, []);

  useEffect(() => {
    if (vm.status !== 'booting' && vm.status !== 'running') {
      return;
    }
    const container = hostRef.current;
    if (!container) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12.5,
      lineHeight: 1.28,
      fontFamily: "'Cascadia Code', 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
      theme: {
        background: '#060a12',
        foreground: '#e2e8f0',
        cursor: '#38bdf8',
        selectionBackground: 'rgba(56, 189, 248, 0.28)',
        black: '#0f172a',
        red: '#fb7185',
        green: '#34d399',
        yellow: '#fbbf24',
        blue: '#38bdf8',
        magenta: '#c084fc',
        cyan: '#2dd4bf',
        white: '#f1f5f9',
      },
      scrollback: 2000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    termRef.current = term;
    fitRef.current = fit;

    const buffered = kernel.linux.getBufferedBytes();
    if (buffered.length > 0) {
      term.write(buffered);
    } else {
      term.writeln('\x1b[36m[AKOS]\x1b[0m Booting real Linux 6.8 (Buildroot) via v86 x86-to-WASM…');
    }

    const unsubSerial = kernel.linux.onSerialByte((byte) => {
      term.write(new Uint8Array([byte]));
    });

    const dataDispose = term.onData((data) => {
      kernel.linux.sendInput(data);
    });

    const fitSafe = () => {
      try {
        fit.fit();
      } catch {
        // Container may be hidden momentarily
      }
    };
    const ro = new ResizeObserver(fitSafe);
    ro.observe(container);
    window.setTimeout(fitSafe, 40);
    term.focus();

    return () => {
      ro.disconnect();
      dataDispose.dispose();
      unsubSerial();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [vm.status]);

  const sabOk = typeof SharedArrayBuffer !== 'undefined';
  const coiOk = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const active = vm.status === 'booting' || vm.status === 'running';

  return (
    <div className="linux-pane">
      {active && (
        <div className="linux-toolbar">
          <span className={`pill pill--${vm.status === 'running' ? 'ok' : 'amber'}`}>
            {vm.status === 'running' ? 'Linux 6.8 Running' : 'Booting…'}
          </span>
          {vm.autoSyncActive && (
            <span
              className="pill pill--muted"
              title="Two-way sync active across all of /home/user"
            >
              Auto-Sync · {vm.syncedFileCount}
            </span>
          )}
          {vm.progressText && <span className="linux-progress">{vm.progressText}</span>}
          <div className="explorer__spacer" />
          <button
            type="button"
            className="tool-btn"
            disabled={vm.status !== 'running'}
            onClick={() => {
              kernel.linux.mountBridge();
              termRef.current?.focus();
            }}
            title="Ensure host9p is mounted at /mnt and list AKOS files"
          >
            <HardDrive size={13} />
            <span>Open /mnt</span>
          </button>
          <button
            type="button"
            className="tool-btn"
            disabled={vm.status !== 'running'}
            onClick={() => void kernel.linux.syncVfsToGuest(false)}
            title="Push Desktop & Documents from AKOS VFS into host9p"
          >
            <ArrowUpFromLine size={13} />
            <span>Sync VFS</span>
          </button>
          <button
            type="button"
            className="tool-btn"
            disabled={vm.status !== 'running'}
            onClick={() => void kernel.linux.pullGuestToVfs()}
            title="Pull modified files from host9p back into AKOS VFS"
          >
            <ArrowDownToLine size={13} />
            <span>Pull</span>
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={() => void kernel.linux.restart()}
            title="Reboot Linux VM"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--danger"
            onClick={() => void kernel.linux.stop()}
            title="Shut down Linux VM"
          >
            <Square size={12} />
            <span>Stop</span>
          </button>
        </div>
      )}

      {active ? (
        <div
          ref={hostRef}
          className="xterm-host"
          onClick={() => termRef.current?.focus()}
        />
      ) : (
        <div className="term__linux-pane">
          <div className="linux-card">
            <div className="linux-card__head">
              <div>
                <h3>Linux 6.8 Subsystem (v86 / WASM)</h3>
                <p>
                  Boot a real Buildroot Linux 6.8 x86 kernel directly inside AKOS over a serial
                  xterm.js console with a 9P filesystem bridge.
                </p>
              </div>
              <span className={`pill pill--${vm.status === 'error' ? 'amber' : 'ok'}`}>
                {vm.status === 'error'
                  ? 'Attention'
                  : vm.assetsReady === false
                    ? 'Assets Missing'
                    : 'Ready'}
              </span>
            </div>

            {vm.error && <div className="linux-error">{vm.error}</div>}

            <div className="linux-grid">
              <div className="linux-stat">
                <span className="linux-stat__label">Kernel Image</span>
                <span className="linux-stat__val mono">buildroot-bzimage68.bin</span>
              </div>
              <div className="linux-stat">
                <span className="linux-stat__label">Memory Allocation</span>
                <span className="linux-stat__val">128 MB RAM (x86 JIT)</span>
              </div>
              <div className="linux-stat">
                <span className="linux-stat__label">SharedArrayBuffer</span>
                <span className={`linux-stat__val ${sabOk && coiOk ? 'text-ok' : 'text-warn'}`}>
                  {sabOk && coiOk ? 'Active (COOP/COEP)' : sabOk ? 'Available' : 'Unavailable'}
                </span>
              </div>
              <div className="linux-stat">
                <span className="linux-stat__label">9P VFS Bridge (Live Two-Way)</span>
                <span className="linux-stat__val mono">~/ &amp; /mnt/home/user ↔ /home/user</span>
              </div>
            </div>

            <div className="linux-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void kernel.linux.start()}
              >
                <Play size={14} />
                <span>Boot Linux 6.8</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => kernel.openApp('explorer', { cwd: '/mnt/linux' })}
              >
                <Cpu size={14} />
                <span>Browse /mnt/linux</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
