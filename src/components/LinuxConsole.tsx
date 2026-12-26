import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  Activity,
  BookOpen,
  Cpu,
  MoreHorizontal,
  Play,
  RotateCcw,
  Square,
  Wifi,
  X,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';
import { NETWORK_PRESETS } from '../kernel/linuxVm';
import type { ContextMenuEntry, ThemeMode } from '../kernel/types';
import { ContextMenu } from './ContextMenu';
import { DiagnosticsModal } from './DiagnosticsModal';
import {
  resolveTerminalFont,
  resolveTerminalTheme,
  type TerminalFontId,
  type TerminalSchemeId,
} from './terminalThemes';

export interface LinuxConsoleActions {
  copySelection: () => Promise<void>;
  pasteClipboard: () => Promise<void>;
  focus: () => void;
}

interface LinuxConsoleProps {
  fontSize?: number;
  fontFamily?: TerminalFontId;
  colorScheme?: TerminalSchemeId;
  systemTheme?: ThemeMode;
  onActionsReady?: (actions: LinuxConsoleActions | null) => void;
}

export function LinuxConsole({
  fontSize = 12.5,
  fontFamily = 'cascadia',
  colorScheme = 'auto',
  systemTheme = 'dark',
  onActionsReady,
}: LinuxConsoleProps) {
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
  const [showCheat, setShowCheat] = useState(false);
  const [vmMenu, setVmMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (vm.status === 'idle' && vm.assetsReady === null) {
      void kernel.linux.checkAssets();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const active = vm.status === 'booting' || vm.status === 'running';

  useEffect(() => {
    if (!active) {
      return;
    }
    const container = hostRef.current;
    if (!container) return;

    const resolvedTheme = resolveTerminalTheme(colorScheme, systemTheme);
    const term = new XTerm({
      cursorBlink: true,
      fontSize,
      lineHeight: 1.3,
      fontFamily: resolveTerminalFont(fontFamily),
      theme: resolvedTheme,
      scrollback: 2500,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    termRef.current = term;
    fitRef.current = fit;

    const copySelection = async () => {
      const sel = term.getSelection();
      if (!sel) {
        kernel.notify('Nothing selected', 'Select text in Alpine Linux before copying.', 'info', 'terminal');
        return;
      }
      try {
        await navigator.clipboard.writeText(sel);
        kernel.notify('Copied selection', 'Copied terminal text to clipboard.', 'success', 'terminal');
      } catch {
        kernel.notify('Copy failed', 'Clipboard access denied.', 'warning', 'terminal');
      }
    };

    const pasteClipboard = async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) kernel.linux.sendInput(text);
        term.focus();
      } catch {
        kernel.notify('Paste failed', 'Clipboard access denied.', 'warning', 'terminal');
      }
    };

    onActionsReady?.({
      copySelection,
      pasteClipboard,
      focus: () => term.focus(),
    });

    // Support Ctrl+Shift+C / Ctrl+Shift+V copy & paste inside Alpine xterm
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type === 'keydown' && ev.ctrlKey && ev.shiftKey) {
        const k = ev.key.toLowerCase();
        if (k === 'c') {
          void copySelection();
          return false;
        }
        if (k === 'v') {
          void pasteClipboard();
          return false;
        }
      }
      return true;
    });

    const buffered = kernel.linux.getBufferedBytes();
    if (buffered.length > 0) {
      term.write(buffered);
    } else if (!vm.shellReady) {
      const label =
        vm.bootMode === 'snapshot'
          ? 'Restoring Alpine Linux 3.25…'
          : 'Booting Alpine Linux 3.25 (virt) via v86 x86-to-WASM…';
      term.writeln(`\x1b[36m[AKOS]\x1b[0m ${label}`);
    }

    const unsubSerial = kernel.linux.onSerialData((chunk) => {
      term.write(chunk);
    });

    const dataDispose = term.onData((data) => {
      kernel.linux.sendInput(data);
    });

    // Make AKOS file paths printed in Alpine clickable (opens directly in Editor / Gallery / Explorer)
    const linkDispose = term.registerLinkProvider({
      provideLinks(y, cb) {
        const line = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? '';
        if (!line) {
          cb(undefined);
          return;
        }
        const re =
          /(?:\/mnt)?\/home\/user\/[\w./-]+|~\/[\w./-]+|(?:Desktop|Documents|Downloads|Pictures)\/[\w./-]+/g;
        const links: Array<{
          range: { start: { x: number; y: number }; end: { x: number; y: number } };
          text: string;
          activate: () => void;
        }> = [];
        let m: RegExpExecArray | null;
        while ((m = re.exec(line)) !== null) {
          const raw = m[0].replace(/[.,:;)'"]+$/, '');
          if (!raw) continue;
          let target = raw;
          if (target.startsWith('/mnt/home/user/')) target = target.slice('/mnt'.length);
          else if (target.startsWith('~/')) target = `/home/user/${target.slice(2)}`;
          else if (!target.startsWith('/')) target = `/home/user/${target}`;
          if (!kernel.vfs.exists(target)) continue;
          links.push({
            range: {
              start: { x: m.index + 1, y },
              end: { x: m.index + raw.length + 1, y },
            },
            text: raw,
            activate: () => kernel.openPath(target),
          });
        }
        cb(links.length > 0 ? links : undefined);
      },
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
      onActionsReady?.(null);
      ro.disconnect();
      linkDispose.dispose();
      dataDispose.dispose();
      unsubSerial();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = fontSize;
    term.options.fontFamily = resolveTerminalFont(fontFamily);
    term.options.theme = resolveTerminalTheme(colorScheme, systemTheme);
    try {
      fitRef.current?.fit();
    } catch {
      // Container may not be visible
    }
  }, [fontSize, fontFamily, colorScheme, systemTheme]);

  const activeTheme = resolveTerminalTheme(colorScheme, systemTheme);

  const sabOk = typeof SharedArrayBuffer !== 'undefined';
  const coiOk = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const distroReady = vm.assetsReady ? vm.assetsReady.alpine : null;

  return (
    <div className="linux-pane">
      {active && (
        <div className="linux-toolbar" role="toolbar" aria-label="Alpine Linux VM controls">
          <span
            className={`pill pill--${vm.status === 'running' ? 'ok' : 'amber'}`}
            title={
              vm.status === 'running'
                ? vm.bootMode === 'opfs'
                  ? 'Alpine Linux 3.25 restored from your saved OPFS state (keeps installed packages)'
                  : vm.bootMode === 'snapshot'
                    ? 'Alpine Linux 3.25 restored from pre-booted snapshot'
                    : 'Alpine Linux 3.25 live VM'
                : vm.bootMode === 'opfs'
                  ? 'Restoring saved OPFS state…'
                  : vm.bootMode === 'snapshot'
                    ? 'Restoring snapshot…'
                    : 'Booting Alpine Linux…'
            }
          >
            {vm.status === 'running'
              ? vm.bootMode === 'opfs'
                ? '3.25 · saved'
                : vm.bootMode === 'snapshot'
                  ? '3.25 · fast'
                  : '3.25 Live'
              : vm.bootMode === 'snapshot' || vm.bootMode === 'opfs'
                ? 'Restoring…'
                : 'Booting…'}
          </span>
          {vm.relayUrl && (
            <span
              className={`pill pill--${
                vm.networkState === 'connected'
                  ? 'ok'
                  : vm.networkState === 'connecting'
                    ? 'amber'
                    : 'muted'
              }`}
              title={`eth0 relay: ${vm.relayUrl}`}
            >
              {vm.networkState === 'connected' && vm.eth0Ip
                ? vm.eth0Ip
                : vm.networkState === 'connecting'
                  ? 'DHCP…'
                  : 'offline'}
            </span>
          )}
          {vm.apkState !== 'idle' && (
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
                ? 'apk ok'
                : vm.apkState === 'updating'
                  ? 'apk…'
                  : 'apk err'}
            </span>
          )}
          {vm.syncError && (
            <span className="pill pill--amber" title={vm.syncError}>
              Sync err
            </span>
          )}
          {vm.progressText && (
            <span className="linux-progress" title={vm.progressText}>
              {vm.progressText}
            </span>
          )}
          <div className="explorer__spacer" />
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            onClick={() => setShowCheat((v) => !v)}
            title="Alpine command cheat sheet & on-demand dev kit"
            aria-label="Command cheat sheet"
            aria-expanded={showCheat}
          >
            <BookOpen size={13} />
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            onClick={() => setShowDiag(true)}
            title="View system and VM diagnostics"
            aria-label="Diagnostics"
          >
            <Activity size={13} />
          </button>
          {vm.relayUrl && (
            <button
              type="button"
              className="tool-btn tool-btn--icon"
              disabled={vm.status !== 'running'}
              onClick={() => {
                kernel.linux.bringUpNetwork();
                termRef.current?.focus();
              }}
              title="Bring up eth0 and request DHCP lease"
              aria-label="Net Up"
            >
              <Wifi size={13} />
            </button>
          )}
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setVmMenu((prev) =>
                prev ? null : { x: Math.max(8, rect.right - 220), y: rect.bottom + 4 },
              );
            }}
            title="More VM & file-sync options"
            aria-label="More VM options"
            aria-expanded={Boolean(vmMenu)}
          >
            <MoreHorizontal size={14} />
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--icon"
            onClick={() => void kernel.linux.restart()}
            title="Reboot Linux VM"
            aria-label="Reboot VM"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="tool-btn tool-btn--danger tool-btn--compact"
            onClick={() => void kernel.linux.stop()}
            title="Shut down Linux VM"
          >
            <Square size={11} />
            <span>Stop</span>
          </button>
        </div>
      )}

      {active && showCheat && (
        <div className="linux-cheat" role="region" aria-label="Alpine command cheat sheet">
          <div className="linux-cheat__head">
            <strong>Alpine Cheat Sheet</strong>
            <button
              type="button"
              className="btn btn--primary"
              disabled={vm.status !== 'running'}
              onClick={() => {
                kernel.linux.runCommand('apk add --no-cache git python3 curl nano');
                setShowCheat(false);
                termRef.current?.focus();
              }}
              title="Install git, python3, curl, and nano on demand (0 MB added to snapshot)"
            >
              Install Dev Kit
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShowCheat(false)}
              aria-label="Close cheat sheet"
            >
              <X size={13} />
            </button>
          </div>
          <div className="linux-cheat__list">
            {[
              ['Install git', 'apk add --no-cache git'],
              ['Install python3', 'apk add --no-cache python3'],
              ['Install C toolchain', 'apk add --no-cache build-base'],
              ['Check IP address', 'ip -4 addr show eth0'],
              ['List synced home', 'ls -la /mnt/home/user'],
              ['Check memory usage', 'free -m'],
              ['Archive a folder', 'tar -czf backup.tar.gz Documents'],
            ].map(([label, cmd]) => (
              <button
                key={cmd}
                type="button"
                className="linux-cheat__item"
                disabled={vm.status !== 'running'}
                onClick={() => {
                  kernel.linux.runCommand(cmd);
                  setShowCheat(false);
                  termRef.current?.focus();
                }}
              >
                <span>{label}</span>
                <code className="mono">{cmd}</code>
              </button>
            ))}
          </div>
        </div>
      )}

      {active ? (
        <div
          ref={hostRef}
          className="xterm-host"
          style={{ background: activeTheme.background }}
          onClick={() => termRef.current?.focus()}
        />
      ) : (
        <div className="term__linux-pane">
          <div className="linux-card">
            <div className="linux-card__head">
              <div>
                <h3>Alpine Linux 3.25 (v86 / WASM)</h3>
                <p>
                  256 MB RAM · Real Alpine Linux with <code>apk</code>, <code>python3</code>,{' '}
                  <code>git</code>, <code>gcc</code>, VirtIO networking, and live two-way sync to{' '}
                  <code>/home/user</code>.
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
                <span className="linux-stat__label">Shared Files (Auto-Sync)</span>
                <span className="linux-stat__val mono">~/ &amp; /mnt/home/user ↔ AKOS Files</span>
              </div>
            </div>

            <div className="linux-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void kernel.linux.start()}
              >
                <Play size={14} />
                <span>Boot Alpine 3.25</span>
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

      {vmMenu && (
        <ContextMenu
          x={vmMenu.x}
          y={vmMenu.y}
          onClose={() => setVmMenu(null)}
          entries={
            [
              {
                id: 'sync-status',
                label: vm.autoSyncActive
                  ? `Auto-sync active (${vm.syncedFileCount} files)`
                  : 'Auto-sync idle',
                disabled: true,
                onSelect: () => {},
              },
              {
                id: 'mount-bridge',
                label: 'Open /mnt/home/user',
                disabled: vm.status !== 'running',
                dividerBefore: true,
                onSelect: () => {
                  kernel.linux.mountBridge();
                  termRef.current?.focus();
                },
              },
              {
                id: 'push-vfs',
                label: 'Push AKOS Files to Linux',
                disabled: vm.status !== 'running',
                onSelect: () => void kernel.linux.syncVfsToGuest(false),
              },
              {
                id: 'pull-vfs',
                label: 'Pull Linux Files to AKOS',
                disabled: vm.status !== 'running',
                onSelect: () => void kernel.linux.pullGuestToVfs(),
              },
              {
                id: 'save-opfs',
                label: vm.savingState ? 'Saving VM state…' : 'Save VM State (OPFS)',
                disabled: vm.status !== 'running' || vm.savingState || !vm.opfsSupported,
                dividerBefore: true,
                onSelect: () => void kernel.linux.saveStateToOpfs(),
              },
              {
                id: 'reset-opfs',
                label: vm.opfsSavedAt
                  ? `Reset Saved VM State (${(vm.opfsBytes / (1024 * 1024)).toFixed(1)} MB)`
                  : 'Reset Saved VM State',
                disabled: !vm.opfsSavedAt || vm.savingState,
                danger: Boolean(vm.opfsSavedAt),
                onSelect: () => void kernel.linux.resetOpfsState(),
              },
              {
                id: 'diag',
                label: 'Diagnostics & Sync Log…',
                dividerBefore: true,
                onSelect: () => setShowDiag(true),
              },
            ] satisfies ContextMenuEntry[]
          }
        />
      )}

      {showDiag && <DiagnosticsModal onClose={() => setShowDiag(false)} />}
    </div>
  );
}
