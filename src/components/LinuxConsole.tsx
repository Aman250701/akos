import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Cpu,
  HardDrive,
  Play,
  RotateCcw,
  Square,
  Wifi,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';
import { NETWORK_PRESETS, type LinuxDistro } from '../kernel/linuxVm';
import { DiagnosticsModal } from './DiagnosticsModal';

export function LinuxConsole() {
  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const isPresetRelay = NETWORK_PRESETS.some((p) => p.relayUrl === vm.relayUrl);
  const [useCustomRelay, setUseCustomRelay] = useState(!isPresetRelay && Boolean(vm.relayUrl));
  const [showDiag, setShowDiag] = useState(false);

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
      scrollback: 2500,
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
      const label = vm.distro === 'alpine' ? 'Alpine Linux 3.25 (virt)' : 'Buildroot Linux 6.8';
      term.writeln(`\x1b[36m[AKOS]\x1b[0m Booting ${label} via v86 x86-to-WASM…`);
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
  }, [vm.status, vm.distro]);

  const sabOk = typeof SharedArrayBuffer !== 'undefined';
  const coiOk = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const active = vm.status === 'booting' || vm.status === 'running';
  const isAlpine = vm.distro === 'alpine';
  const distroReady = vm.assetsReady ? vm.assetsReady[vm.distro] : null;

  return (
    <div className="linux-pane">
      {active && (
        <div className="linux-toolbar">
          <span className={`pill pill--${vm.status === 'running' ? 'ok' : 'amber'}`}>
            {vm.status === 'running'
              ? isAlpine
                ? 'Alpine 3.25 Live'
                : 'Buildroot 6.8 Live'
              : 'Booting…'}
          </span>
          {vm.autoSyncActive && (
            <span
              className="pill pill--muted"
              title="Two-way sync active across all of /home/user"
            >
              Auto-Sync · {vm.syncedFileCount}
            </span>
          )}
          {vm.relayUrl && (
            <span
              className={`pill pill--${
                vm.networkState === 'connected'
                  ? 'ok'
                  : vm.networkState === 'connecting'
                    ? 'amber'
                    : 'muted'
              }`}
              title={`Relay: ${vm.relayUrl}`}
            >
              {vm.networkState === 'connected' && vm.eth0Ip
                ? `eth0 · ${vm.eth0Ip}`
                : vm.networkState === 'connecting'
                  ? 'eth0 · DHCP…'
                  : 'eth0 · offline'}
            </span>
          )}
          {isAlpine && vm.apkState !== 'idle' && (
            <span
              className={`pill pill--${
                vm.apkState === 'ready'
                  ? 'ok'
                  : vm.apkState === 'updating'
                    ? 'amber'
                    : 'muted'
              }`}
              title="Alpine package index status"
            >
              {vm.apkState === 'ready'
                ? 'apk ready'
                : vm.apkState === 'updating'
                  ? 'apk updating…'
                  : 'apk error'}
            </span>
          )}
          {vm.syncError && (
            <span className="pill pill--amber" title={vm.syncError}>
              Sync issue
            </span>
          )}
          {vm.progressText && <span className="linux-progress">{vm.progressText}</span>}
          <div className="explorer__spacer" />
          <button
            type="button"
            className="tool-btn"
            onClick={() => setShowDiag(true)}
            title="View system and VM diagnostics"
          >
            <Activity size={13} />
          </button>
          {vm.relayUrl && (
            <button
              type="button"
              className="tool-btn"
              disabled={vm.status !== 'running'}
              onClick={() => {
                kernel.linux.bringUpNetwork();
                termRef.current?.focus();
              }}
              title="Bring up eth0 and request DHCP lease"
            >
              <Wifi size={13} />
              <span>Net Up</span>
            </button>
          )}
          <button
            type="button"
            className="tool-btn"
            disabled={vm.status !== 'running'}
            onClick={() => {
              kernel.linux.mountBridge();
              termRef.current?.focus();
            }}
            title="Ensure host9p is mounted at /mnt and cd to /mnt/home/user"
          >
            <HardDrive size={13} />
            <span>Open /mnt</span>
          </button>
          <button
            type="button"
            className="tool-btn"
            disabled={vm.status !== 'running'}
            onClick={() => void kernel.linux.syncVfsToGuest(false)}
            title="Push all of /home/user into host9p"
          >
            <ArrowUpFromLine size={13} />
            <span>Sync VFS</span>
          </button>
          <button
            type="button"
            className="tool-btn"
            disabled={vm.status !== 'running'}
            onClick={() => void kernel.linux.pullGuestToVfs()}
            title="Pull changes from /mnt/home/user back into AKOS VFS"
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
                <h3>Linux Subsystem (v86 / WASM)</h3>
                <p>
                  Run real Alpine Linux 3.25 with <code>apk</code> and VirtIO networking (or fast
                  Buildroot 6.8), bridged live to <code>/home/user</code>.
                </p>
              </div>
              <span
                className={`pill pill--${
                  vm.status === 'error' || distroReady === false ? 'amber' : 'ok'
                }`}
              >
                {vm.status === 'error'
                  ? 'Attention'
                  : distroReady === false
                    ? 'Assets Missing'
                    : 'Ready'}
              </span>
            </div>

            {vm.error && <div className="linux-error">{vm.error}</div>}

            <div className="distro-grid">
              {(
                [
                  {
                    id: 'alpine' as LinuxDistro,
                    title: 'Alpine Linux 3.25',
                    badge: 'apk + net',
                    desc: '256 MB RAM · Full package manager (python3, git, gcc, vim) + live VirtIO NIC.',
                  },
                  {
                    id: 'buildroot' as LinuxDistro,
                    title: 'Buildroot Linux 6.8',
                    badge: 'fast',
                    desc: '128 MB RAM · Minimal BusyBox kernel for instant shell testing.',
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`distro-card ${vm.distro === item.id ? 'active' : ''}`}
                  onClick={() => kernel.linux.setDistro(item.id)}
                >
                  <div className="distro-card__head">
                    <span className="distro-card__title">{item.title}</span>
                    <span className="pill pill--muted">{item.badge}</span>
                  </div>
                  <p className="distro-card__desc">{item.desc}</p>
                </button>
              ))}
            </div>

            <div className="linux-net-row">
              <label htmlFor="akos-relay-select">
                <Wifi size={13} />
                <span>Network Backend (net_device)</span>
              </label>
              <select
                id="akos-relay-select"
                className="linux-select"
                value={useCustomRelay ? '__custom__' : vm.relayUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__custom__') {
                    setUseCustomRelay(true);
                    if (isPresetRelay) kernel.linux.setRelayUrl('ws://localhost:8080/');
                  } else {
                    setUseCustomRelay(false);
                    kernel.linux.setRelayUrl(val);
                  }
                }}
              >
                {NETWORK_PRESETS.map((p) => (
                  <option key={p.id} value={p.relayUrl}>
                    {p.label} {p.relayUrl ? `(${p.relayUrl})` : ''}
                  </option>
                ))}
                <option value="__custom__">Custom Relay URL…</option>
              </select>
              {useCustomRelay && (
                <input
                  type="text"
                  className="linux-select"
                  value={vm.relayUrl}
                  onChange={(e) => kernel.linux.setRelayUrl(e.target.value)}
                  placeholder="ws://localhost:8080/ or wisps://your-relay/"
                  spellCheck={false}
                  aria-label="Custom relay URL"
                />
              )}
              <div className="linux-relay-actions">
                {vm.relayUrl && vm.relayUrl !== 'fetch' && (
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => void kernel.linux.checkRelayHealth()}
                    disabled={vm.relayHealth === 'checking'}
                  >
                    <Wifi size={12} />
                    <span>{vm.relayHealth === 'checking' ? 'Checking…' : 'Check Relay'}</span>
                  </button>
                )}
                {vm.relayHealth === 'ok' && <span className="pill pill--ok">Relay reachable</span>}
                {vm.relayHealth === 'down' && (
                  <>
                    <span className="pill pill--amber">Relay unreachable</span>
                    <button
                      type="button"
                      className="tool-btn"
                      onClick={() => {
                        const next = kernel.linux.switchToFallbackRelay();
                        if (next) {
                          setUseCustomRelay(false);
                          kernel.notify('Switched relay', `Using fallback ${next}`, 'info', 'terminal');
                        }
                      }}
                    >
                      Use Fallback
                    </button>
                  </>
                )}
              </div>
              <p className="linux-limit-note">
                Browser VM limits: outbound traffic uses WebSocket/Wisp relays (no raw ICMP ping),
                and guest RAM is capped in-browser.
              </p>
            </div>

            <div className="linux-grid">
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
                <span>{isAlpine ? 'Boot Alpine 3.25' : 'Boot Buildroot 6.8'}</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => kernel.openApp('explorer', { cwd: '/mnt/linux' })}
              >
                <Cpu size={14} />
                <span>Browse /mnt/linux</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setShowDiag(true)}
              >
                <Activity size={14} />
                <span>Diagnostics</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showDiag && <DiagnosticsModal onClose={() => setShowDiag(false)} />}
    </div>
  );
}
