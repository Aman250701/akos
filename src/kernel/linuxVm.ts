import type { V86, V86Options } from 'v86';
import { logDiagnostic } from './diagnosticsLog';
import type { TypedEventBus } from './eventBus';
import {
  ALPINE_VERSION,
  APK_ERR_MARKER,
  APK_OK_MARKER,
  HOME_ROOT,
  HOME_SUBDIRS,
  SHELL_READY_MARKER,
  buildBringUpNetworkCommand,
  buildDisableNetworkCommand,
  buildEnableNetworkCommand,
  buildLinuxInitCommand,
  buildWakeupCommand,
  normalizeRelayProbeUrl,
} from './linuxCommands';
import type { ProcessManager } from './processManager';
import type { KernelEventMap } from './types';
import { guessMimeType, type VirtualFileSystem } from './vfs';
import {
  clearCachedSnapshot,
  fetchSnapshotMeta,
  loadCachedSnapshotBuffer,
  type VmSnapshotMeta,
} from './vmSnapshot';
import {
  clearOpfsVmState,
  getOpfsVmStateInfo,
  isOpfsSupported,
  loadOpfsVmState,
  saveOpfsVmState,
} from './vmOpfs';

export type LinuxVmStatus = 'idle' | 'booting' | 'running' | 'error';
export type LinuxDistro = 'alpine';
export type LinuxNetworkState = 'offline' | 'connecting' | 'connected';
export type ApkIndexState = 'idle' | 'updating' | 'ready' | 'error';
export type RelayHealthState = 'unknown' | 'checking' | 'ok' | 'down';

export interface LinuxNetworkPreset {
  id: string;
  label: string;
  relayUrl: string;
  description: string;
}

export const NETWORK_PRESETS: LinuxNetworkPreset[] = [
  {
    id: 'wisp',
    label: 'Wisp Relay (apk / git)',
    relayUrl: 'wisps://wisp.mercurywork.shop/v86/',
    description: 'Public Wisp relay tunneling full TCP/DNS/TLS traffic.',
  },
  {
    id: 'wsproxy',
    label: 'WS Proxy (widgetry)',
    relayUrl: 'wss://relay.widgetry.org/',
    description: 'Classic v86 WebSocket ethernet relay.',
  },
  {
    id: 'fetch',
    label: 'Browser Fetch',
    relayUrl: 'fetch',
    description: 'Built-in fetch adapter (HTTP/CORS-limited, no external relay).',
  },
  {
    id: 'off',
    label: 'Offline',
    relayUrl: '',
    description: 'Disable emulated NIC.',
  },
];

export interface SyncLogEntry {
  ts: number;
  dir: 'push' | 'pull';
  op: 'write' | 'mkdir' | 'delete';
  path: string;
}

export interface LinuxVmSnapshot {
  status: LinuxVmStatus;
  distro: LinuxDistro;
  relayUrl: string;
  error: string | null;
  progressText: string;
  startedAt: number | null;
  pid: number | null;
  mountReady: boolean;
  assetsReady: Record<LinuxDistro, boolean> | null;
  shellReady: boolean;
  syncedFileCount: number;
  autoSyncActive: boolean;
  lastSyncAt: number | null;
  eth0Ip: string | null;
  networkState: LinuxNetworkState;
  networkEnabled: boolean;
  apkState: ApkIndexState;
  relayHealth: RelayHealthState;
  syncError: string | null;
  bootMode: 'opfs' | 'snapshot' | 'cold' | null;
  snapshotCached: boolean;
  opfsSupported: boolean;
  opfsSavedAt: number | null;
  opfsBytes: number;
  savingState: boolean;
  syncLog: SyncLogEntry[];
}

interface Fs9pInode {
  mode: number;
  size: number;
  mtime?: number;
}

export interface Fs9pLike {
  inodes: Record<number, Fs9pInode>;
  SearchPath(path: string): { id: number; parentid: number; name?: string };
  CreateDirectory(name: string, parentid: number): number;
  GetChildren(parentid: number): string[];
  Unlink(parentid: number, name: string): number;
}

/**
 * Recursively remove a file or directory from v86's in-memory 9P filesystem.
 * Avoids `fs9p.DeleteNode()`, which fails in v86 0.5.494 because `SearchPath()`
 * leaves `name` undefined when the target inode already exists.
 */
export function deleteGuestPath(fs9p: Fs9pLike, targetPath: string): boolean {
  const norm = targetPath.length > 1 ? targetPath.replace(/\/+$/, '') : targetPath;
  if (!norm || norm === '/') return false;
  const found = fs9p.SearchPath(norm);
  if (!found || found.id < 0 || found.parentid < 0) return false;
  const inode = fs9p.inodes[found.id];
  if (!inode) return false;

  if ((inode.mode & S_IFMT) === S_IFDIR) {
    let children: string[];
    try {
      children = fs9p.GetChildren(found.id) ?? [];
    } catch {
      children = [];
    }
    for (const child of children) {
      if (child === '.' || child === '..') continue;
      deleteGuestPath(fs9p, `${norm}/${child}`);
    }
  }

  const name = norm.slice(norm.lastIndexOf('/') + 1);
  if (!name) return false;
  return fs9p.Unlink(found.parentid, name) === 0;
}

type StateListener = () => void;
type SerialListener = (chunk: Uint8Array) => void;

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;

const RELAY_STORAGE_KEY = 'akos_vm_relay_url';

function loadSavedRelay(): string {
  try {
    const saved = localStorage.getItem(RELAY_STORAGE_KEY);
    if (saved !== null) return saved;
  } catch {
    // Ignore storage access restrictions
  }
  return NETWORK_PRESETS[0].relayUrl;
}

const MAX_SCROLLBACK_BYTES = 196608; // 192 KB ring buffer

const ALPINE_ISO_SIZE = 53477376;

const VM_PATHS = {
  wasm: '/vm/v86.wasm',
  bios: '/vm/seabios.bin',
  vgaBios: '/vm/vgabios.bin',
  alpineKernel: '/vm/alpine-vmlinuz-virt',
  alpineInitrd: '/vm/alpine-initramfs-virt',
  alpineIso: '/vm/alpine-virt-3.25.1-x86.iso',
};

function getFs9p(emu: V86): Fs9pLike | null {
  return (emu as unknown as { fs9p?: Fs9pLike }).fs9p ?? null;
}

function ensureGuestDir(emu: V86, dirPath: string): boolean {
  const fs9p = getFs9p(emu);
  if (!fs9p) return false;
  const parts = dirPath.split('/').filter(Boolean);
  let current = '';
  let parentId = 0;
  for (const part of parts) {
    current += `/${part}`;
    const found = fs9p.SearchPath(current);
    if (found && found.id >= 0) {
      parentId = found.id;
    } else {
      parentId = fs9p.CreateDirectory(part, parentId);
    }
  }
  return parentId >= 0;
}

function encodeVfsContentToBytes(content: string): Uint8Array {
  const encoder = new TextEncoder();
  if (content.startsWith('data:image/svg+xml;charset=utf-8,')) {
    try {
      return encoder.encode(decodeURIComponent(content.slice('data:image/svg+xml;charset=utf-8,'.length)));
    } catch {
      return encoder.encode(content);
    }
  }
  const base64Match = /^data:([^;]+);base64,(.*)$/s.exec(content);
  if (base64Match) {
    try {
      const bin = atob(base64Match[2]);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch {
      return encoder.encode(content);
    }
  }
  return encoder.encode(content);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function decodeGuestBytesToVfs(path: string, bytes: Uint8Array): { content: string; mimeType: string } {
  const mimeType = guessMimeType(path);
  const lower = path.toLowerCase();
  if (lower.endsWith('.svg')) {
    const text = new TextDecoder().decode(bytes);
    const trimmed = text.trimStart();
    if (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')) {
      return {
        content: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`,
        mimeType: 'image/svg+xml',
      };
    }
    return { content: text, mimeType: 'image/svg+xml' };
  }
  if (/\.(png|jpg|jpeg|webp|gif|pdf|zip|gz|tgz|wasm|bin)$/.test(lower)) {
    return {
      content: `data:${mimeType};base64,${bytesToBase64(bytes)}`,
      mimeType,
    };
  }
  // Fallback binary detection (null bytes) so arbitrary compiled binaries stay intact
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) {
      return {
        content: `data:${mimeType};base64,${bytesToBase64(bytes)}`,
        mimeType,
      };
    }
  }
  return { content: new TextDecoder().decode(bytes), mimeType };
}

function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

function collectGuestTree(
  fs9p: Fs9pLike,
  rootPath: string,
): { files: Map<string, string>; dirs: Set<string> } {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const root = fs9p.SearchPath(rootPath);
  if (!root || root.id < 0) return { files, dirs };

  const visit = (path: string, id: number) => {
    const inode = fs9p.inodes[id];
    if (!inode) return;
    const kind = inode.mode & S_IFMT;
    if (kind === S_IFDIR) {
      if (path.startsWith(`${HOME_ROOT}/.trash`)) return;
      dirs.add(path);
      let children: string[];
      try {
        children = fs9p.GetChildren(id);
      } catch {
        children = [];
      }
      for (const name of children) {
        const childPath = path === '/' ? `/${name}` : `${path}/${name}`;
        const child = fs9p.SearchPath(childPath);
        if (child && child.id >= 0) {
          visit(childPath, child.id);
        }
      }
    } else if (kind === S_IFREG) {
      files.set(path, `${inode.size}:${inode.mtime ?? 0}`);
    }
  };

  visit(rootPath, root.id);
  return { files, dirs };
}

export class LinuxVmManager {
  private emulator: V86 | null = null;
  private stateListeners = new Set<StateListener>();
  private serialListeners = new Set<SerialListener>();
  private ringBuf = new Uint8Array(MAX_SCROLLBACK_BYTES);
  private ringHead = 0;
  private ringLen = 0;
  private serialBatch: number[] = [];
  private serialFlushTimer: number | null = null;
  private serialFlushRaf: number | null = null;
  private vfs: VirtualFileSystem;
  private procs: ProcessManager;
  private bus: TypedEventBus<KernelEventMap>;
  private onNotify: (title: string, body: string, level: 'info' | 'success' | 'warning' | 'error') => void;

  private knownGuestFiles = new Map<string, string>();
  private knownGuestDirs = new Set<string>();
  private pendingDeletePaths = new Set<string>();
  private ignoreGuestWrites = false;
  private vfsMutationSeq = 0;
  private syncTimer: number | null = null;
  private pullDebounce: number | null = null;
  private vfsUnsub: (() => void) | null = null;
  private autoLoginSent = false;
  private homeLinkSent = false;
  private awaitingCleanPrompt = false;
  private cleanPromptTimer: number | null = null;
  private inOscEscape = false;
  private oscBuffer = '';
  private serialTail = '';
  private reconciling = false;
  private pendingCommands: string[] = [];
  private lastEnabledRelay: string = loadSavedRelay() || NETWORK_PRESETS[0].relayUrl;
  private bootHadNet = false;
  private assetsPromise: Promise<Record<LinuxDistro, boolean>> | null = null;

  private state: LinuxVmSnapshot = {
    status: 'idle',
    distro: 'alpine',
    relayUrl: loadSavedRelay(),
    error: null,
    progressText: '',
    startedAt: null,
    pid: null,
    mountReady: false,
    assetsReady: null,
    shellReady: false,
    syncedFileCount: 0,
    autoSyncActive: false,
    lastSyncAt: null,
    eth0Ip: null,
    networkState: 'offline',
    networkEnabled: Boolean(loadSavedRelay()),
    apkState: 'idle',
    relayHealth: 'unknown',
    syncError: null,
    bootMode: null,
    snapshotCached: false,
    opfsSupported: isOpfsSupported(),
    opfsSavedAt: null,
    opfsBytes: 0,
    savingState: false,
    syncLog: [],
  };

  constructor(
    vfs: VirtualFileSystem,
    procs: ProcessManager,
    bus: TypedEventBus<KernelEventMap>,
    onNotify: (title: string, body: string, level: 'info' | 'success' | 'warning' | 'error') => void,
  ) {
    this.vfs = vfs;
    this.procs = procs;
    this.bus = bus;
    this.onNotify = onNotify;
  }

  subscribe = (listener: StateListener): (() => void) => {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  };

  onSerialData = (listener: SerialListener): (() => void) => {
    this.serialListeners.add(listener);
    return () => this.serialListeners.delete(listener);
  };

  getSnapshot = (): LinuxVmSnapshot => this.state;

  getBufferedBytes(): Uint8Array {
    const out = new Uint8Array(this.ringLen);
    if (this.ringLen === 0) return out;
    if (this.ringLen < MAX_SCROLLBACK_BYTES) {
      out.set(this.ringBuf.subarray(0, this.ringLen));
      return out;
    }
    const tailLen = MAX_SCROLLBACK_BYTES - this.ringHead;
    out.set(this.ringBuf.subarray(this.ringHead), 0);
    out.set(this.ringBuf.subarray(0, this.ringHead), tailLen);
    return out;
  }

  private resetSerialBuffers(): void {
    this.ringHead = 0;
    this.ringLen = 0;
    this.serialBatch.length = 0;
    this.awaitingCleanPrompt = false;
    this.inOscEscape = false;
    this.oscBuffer = '';
    if (this.cleanPromptTimer !== null) {
      window.clearTimeout(this.cleanPromptTimer);
      this.cleanPromptTimer = null;
    }
    if (this.serialFlushRaf !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.serialFlushRaf);
      this.serialFlushRaf = null;
    }
    if (this.serialFlushTimer !== null) {
      window.clearTimeout(this.serialFlushTimer);
      this.serialFlushTimer = null;
    }
  }

  private beginSilentSetup(): void {
    this.awaitingCleanPrompt = true;
    if (this.cleanPromptTimer !== null) {
      window.clearTimeout(this.cleanPromptTimer);
    }
    this.cleanPromptTimer = window.setTimeout(() => {
      this.cleanPromptTimer = null;
      if (this.awaitingCleanPrompt) {
        this.awaitingCleanPrompt = false;
        this.emitClearTerminal();
      }
    }, 12000);
  }

  private emitClearTerminal(): void {
    const clearBytes = new TextEncoder().encode('\x1b[2J\x1b[H');
    for (const cb of this.serialListeners) cb(clearBytes);
  }

  private pushVisibleByte(byte: number): void {
    this.ringBuf[this.ringHead] = byte & 0xff;
    this.ringHead = (this.ringHead + 1) % MAX_SCROLLBACK_BYTES;
    if (this.ringLen < MAX_SCROLLBACK_BYTES) this.ringLen += 1;
  }

  setRelayUrl(relayUrl: string): void {
    if (this.isRunning()) return;
    if (relayUrl) this.lastEnabledRelay = relayUrl;
    try {
      localStorage.setItem(RELAY_STORAGE_KEY, relayUrl);
    } catch {
      // Ignore storage access restrictions
    }
    this.setState({ relayUrl, networkEnabled: Boolean(relayUrl), relayHealth: 'unknown', error: null });
  }

  async checkRelayHealth(targetUrl?: string): Promise<boolean> {
    const raw = targetUrl ?? this.state.relayUrl;
    const probeUrl = normalizeRelayProbeUrl(raw);
    if (!probeUrl || typeof WebSocket === 'undefined') {
      this.setState({ relayHealth: raw === 'fetch' ? 'ok' : 'unknown' });
      return raw === 'fetch';
    }
    this.setState({ relayHealth: 'checking' });
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let ws: WebSocket | null = null;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        try {
          ws?.close();
        } catch {
          // Ignore close errors
        }
        if ((targetUrl ?? this.state.relayUrl) === raw) {
          this.setState({ relayHealth: ok ? 'ok' : 'down' });
        }
        resolve(ok);
      };
      const timer = window.setTimeout(() => finish(false), 4500);
      try {
        ws = new WebSocket(probeUrl);
        ws.onopen = () => finish(true);
        ws.onerror = () => finish(false);
        ws.onclose = (evt) => {
          if (!evt.wasClean && !settled) finish(false);
        };
      } catch {
        finish(false);
      }
    });
  }

  switchToFallbackRelay(): string | null {
    if (this.isRunning()) return null;
    const current = this.state.relayUrl;
    const fallback =
      current === NETWORK_PRESETS[0].relayUrl
        ? NETWORK_PRESETS[1].relayUrl
        : NETWORK_PRESETS[0].relayUrl;
    this.setRelayUrl(fallback);
    return fallback;
  }

  setNetworkEnabled(enabled: boolean): void {
    if (!enabled) {
      if (this.state.relayUrl) {
        this.lastEnabledRelay = this.state.relayUrl;
      }
      if (!this.isRunning()) {
        try {
          localStorage.setItem(RELAY_STORAGE_KEY, '');
        } catch {
          // Ignore storage access restrictions
        }
        this.setState({ relayUrl: '', networkEnabled: false, networkState: 'offline', eth0Ip: null });
      } else {
        if (this.emulator && this.state.shellReady && this.bootHadNet) {
          this.emulator.serial0_send(`${buildDisableNetworkCommand()}\n`);
        }
        this.setState({ networkEnabled: false, networkState: 'offline', eth0Ip: null });
        this.onNotify('Network disabled', 'Linux VM eth0 interface turned off.', 'info');
      }
      return;
    }

    const relay = this.lastEnabledRelay || NETWORK_PRESETS[0].relayUrl;
    try {
      localStorage.setItem(RELAY_STORAGE_KEY, relay);
    } catch {
      // Ignore storage access restrictions
    }
    if (!this.isRunning()) {
      this.setState({ relayUrl: relay, networkEnabled: true, networkState: 'offline', error: null });
      return;
    }
    if (this.bootHadNet && this.emulator && this.state.shellReady) {
      this.setState({
        networkEnabled: true,
        networkState: 'connecting',
        apkState: 'updating',
      });
      this.emulator.serial0_send(`${buildEnableNetworkCommand(ALPINE_VERSION)}\n`);
      this.onNotify('Network enabled', 'Bringing Linux VM eth0 back online…', 'success');
    } else {
      this.setState({ relayUrl: relay, networkEnabled: true });
      this.onNotify(
        'Network enabled for next boot',
        'Restart the Linux VM to attach the emulated NIC.',
        'info',
      );
    }
  }

  private setState(patch: Partial<LinuxVmSnapshot>): void {
    this.state = { ...this.state, ...patch };
    for (const cb of this.stateListeners) cb();
  }

  private recordSyncEvent(dir: 'push' | 'pull', op: 'write' | 'mkdir' | 'delete', path: string): void {
    const entry: SyncLogEntry = { ts: Date.now(), dir, op, path };
    const next = [entry, ...this.state.syncLog].slice(0, 12);
    this.setState({ syncLog: next });
  }

  private appendByte(byte: number): void {
    this.serialBatch.push(byte & 0xff);
    if (this.serialFlushRaf === null && this.serialFlushTimer === null) {
      if (typeof requestAnimationFrame !== 'undefined') {
        this.serialFlushRaf = requestAnimationFrame(() => {
          this.serialFlushRaf = null;
          this.flushSerialBatch();
        });
      } else {
        this.serialFlushTimer = window.setTimeout(() => {
          this.serialFlushTimer = null;
          this.flushSerialBatch();
        }, 16);
      }
    }
  }

  private flushSerialBatch(): void {
    if (this.serialBatch.length === 0) return;
    const chunk = Uint8Array.from(this.serialBatch);
    this.serialBatch.length = 0;

    // Decode chunk once per batch for serial parsers (eth0 IP, apk markers, shell-ready marker)
    let decoded = '';
    for (let i = 0; i < chunk.length; i++) {
      decoded += String.fromCharCode(chunk[i]);
    }
    this.serialTail = (this.serialTail + decoded).slice(-600);
    const clean = stripAnsi(this.serialTail);

    // Strip hidden AKOS_IP OSC 9 sequences before displaying in xterm.js
    const visible: number[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (this.inOscEscape) {
        if (b === 0x07) {
          this.inOscEscape = false;
          if (this.oscBuffer.startsWith('AKOS_EXIT:')) {
            const rawCode = this.oscBuffer.slice('AKOS_EXIT:'.length);
            if (/^\d+$/.test(rawCode)) {
              const code = Number(rawCode);
              this.onNotify(
                code === 0 ? 'Linux command finished' : `Command exited (${code})`,
                code === 0 ? 'Completed with exit code 0.' : `Exited with status ${code}.`,
                code === 0 ? 'success' : 'warning',
              );
            }
          } else if (!this.oscBuffer.startsWith('AKOS_IP:')) {
            visible.push(0x1b, 0x5d);
            for (let k = 0; k < this.oscBuffer.length; k++) visible.push(this.oscBuffer.charCodeAt(k));
            visible.push(0x07);
          }
          this.oscBuffer = '';
        } else if (this.oscBuffer.length < 64) {
          this.oscBuffer += String.fromCharCode(b);
        } else {
          this.inOscEscape = false;
          visible.push(0x1b, 0x5d);
          for (let k = 0; k < this.oscBuffer.length; k++) visible.push(this.oscBuffer.charCodeAt(k));
          visible.push(b);
          this.oscBuffer = '';
        }
        continue;
      }
      if (b === 0x1b && chunk[i + 1] === 0x5d && i + 3 < chunk.length && chunk[i + 2] === 0x39 && chunk[i + 3] === 0x3b) {
        this.inOscEscape = true;
        this.oscBuffer = '';
        i += 3;
        continue;
      }
      visible.push(b);
    }

    if (!this.awaitingCleanPrompt && visible.length > 0) {
      let outChunk: Uint8Array = Uint8Array.from(visible);
      const outText = new TextDecoder().decode(outChunk);
      if (outText.includes(SHELL_READY_MARKER)) {
        const cleaned = outText.replace(new RegExp(`${SHELL_READY_MARKER}\\r?\\n?`, 'g'), '');
        outChunk = new TextEncoder().encode(cleaned);
      }
      if (outChunk.length > 0) {
        for (let i = 0; i < outChunk.length; i++) this.pushVisibleByte(outChunk[i]);
        for (const cb of this.serialListeners) cb(outChunk);
      }
    }

    if (this.state.status !== 'running') return;

    // Clear hidden wakeup output once the shell finishes mounting / linking / cd
    const readyRe = new RegExp(`(?:^|\\r?\\n)${SHELL_READY_MARKER}(?:\\r?\\n|$)`);
    if (this.awaitingCleanPrompt && readyRe.test(clean)) {
      this.awaitingCleanPrompt = false;
      if (this.cleanPromptTimer !== null) {
        window.clearTimeout(this.cleanPromptTimer);
        this.cleanPromptTimer = null;
      }
      this.ringHead = 0;
      this.ringLen = 0;
      this.emitClearTerminal();
      const idx = this.serialTail.lastIndexOf(SHELL_READY_MARKER);
      if (idx >= 0) {
        const after = this.serialTail
          .slice(idx + SHELL_READY_MARKER.length)
          // eslint-disable-next-line no-control-regex
          .replace(/\x1b\]9;AKOS_IP:[^\x07]*\x07/g, '')
          .replace(/^\r?\n/, '');
        if (after.length > 0) {
          const afterBytes = new TextEncoder().encode(after);
          for (let i = 0; i < afterBytes.length; i++) this.pushVisibleByte(afterBytes[i]);
          for (const cb of this.serialListeners) cb(afterBytes);
        }
      }
    }

    // Track eth0 IPv4 lease (both silent OSC 9 marker and plain `inet .../` output)
    const oscIpMatch = /AKOS_IP:(\d{1,3}(?:\.\d{1,3}){3})/.exec(this.serialTail);
    const ipMatch = oscIpMatch ?? /inet\s+(\d{1,3}(?:\.\d{1,3}){3})\//.exec(clean);
    if (
      this.state.networkEnabled &&
      ipMatch &&
      ipMatch[1] !== '127.0.0.1' &&
      ipMatch[1] !== this.state.eth0Ip
    ) {
      this.setState({ eth0Ip: ipMatch[1], networkState: 'connected' });
    }
    const apkOkRe = new RegExp(`(?:^|\\r?\\n)${APK_OK_MARKER}(?:\\r?\\n|$)`);
    const apkErrRe = new RegExp(`(?:^|\\r?\\n)${APK_ERR_MARKER}(?:\\r?\\n|$)`);
    if (
      (apkOkRe.test(clean) || /OK:\s+\d+\s+distinct packages/.test(clean)) &&
      this.state.apkState !== 'ready'
    ) {
      this.setState({ apkState: 'ready' });
    } else if (apkErrRe.test(clean) && this.state.apkState !== 'error') {
      this.setState({ apkState: 'error' });
    }

    // 1. Auto-login on Alpine Linux live ISO (`localhost login:`)
    if (this.state.distro === 'alpine' && !this.autoLoginSent && /login:\s*$/.test(clean)) {
      this.autoLoginSent = true;
      window.setTimeout(() => {
        this.emulator?.serial0_send('root\n');
      }, 180);
      return;
    }

    // 2. On first root prompt, mount 9P at /mnt, link ~/ folders, configure apk + DHCP, and cd to /mnt/home/user
    if (!this.homeLinkSent && /(?:~|\/root)\s*[%#]\s*$/.test(clean)) {
      this.homeLinkSent = true;
      window.setTimeout(() => {
        if (!this.emulator || this.state.status !== 'running') return;
        const hasRelay = Boolean(this.state.relayUrl);
        if (hasRelay) {
          this.setState({ networkState: 'connecting' });
        }
        const initCmd = buildLinuxInitCommand(hasRelay, ALPINE_VERSION);
        this.beginSilentSetup();
        this.emulator.serial0_send(`${initCmd}\n`);
        this.setState({ shellReady: true });
        if (this.pendingCommands.length > 0) {
          const queued = [...this.pendingCommands];
          this.pendingCommands = [];
          window.setTimeout(() => {
            if (!this.emulator || this.state.status !== 'running') return;
            for (const c of queued) {
              this.emulator.serial0_send(`${c}\n`);
            }
          }, 500);
        }
        this.onNotify(
          'Alpine Linux 3.25 ready',
          'Open Terminal → Alpine Linux to use your synced shell.',
          'success',
        );
      }, 180);
    }
  }

  async refreshOpfsInfo(): Promise<void> {
    const info = await getOpfsVmStateInfo();
    this.setState({
      opfsSupported: info.supported,
      opfsSavedAt: info.exists ? info.savedAt : null,
      opfsBytes: info.exists ? info.storedBytes : 0,
    });
  }

  async saveStateToOpfs(): Promise<boolean> {
    const emu = this.emulator;
    if (!emu || this.state.status !== 'running' || this.state.savingState) {
      return false;
    }
    this.setState({ savingState: true, progressText: 'Snapshotting Alpine VM state…' });
    try {
      const rawState = await emu.save_state();
      const meta = await saveOpfsVmState(rawState, (text) => {
        this.setState({ progressText: text });
      });
      this.setState({
        opfsSavedAt: meta.savedAt,
        opfsBytes: meta.storedBytes,
        savingState: false,
        progressText: '',
      });
      const mb = (meta.storedBytes / (1024 * 1024)).toFixed(1);
      this.onNotify(
        'VM state saved (OPFS)',
        `Saved ${mb} MB locally. Installed apk packages and shell state will persist across refreshes.`,
        'success',
      );
      return true;
    } catch (err) {
      logDiagnostic('vm:opfs-save', err);
      this.setState({ savingState: false, progressText: '' });
      this.onNotify(
        'Failed to save VM state',
        err instanceof Error ? err.message : String(err),
        'error',
      );
      return false;
    }
  }

  async resetOpfsState(): Promise<void> {
    await clearOpfsVmState();
    this.setState({ opfsSavedAt: null, opfsBytes: 0 });
    this.onNotify(
      'Saved VM state cleared',
      'Next boot will restore the clean Alpine 3.25 snapshot.',
      'info',
    );
  }

  async checkAssets(force = false): Promise<Record<LinuxDistro, boolean>> {
    void this.refreshOpfsInfo();
    if (!force && this.state.assetsReady !== null) {
      return this.state.assetsReady;
    }
    if (!force && this.assetsPromise) {
      return this.assetsPromise;
    }
    const probe = (url: string) =>
      fetch(url, { method: 'HEAD' })
        .then((r) => {
          if (!r.ok) return false;
          // Vite preview/SPA fallback returns index.html with HTTP 200 when public/vm/ is absent (e.g. CI).
          const contentType = (r.headers.get('content-type') ?? '').toLowerCase();
          return !contentType.includes('text/html');
        })
        .catch(() => false);

    this.assetsPromise = Promise.all([
      probe(VM_PATHS.wasm),
      probe(VM_PATHS.bios),
      probe(VM_PATHS.vgaBios),
      probe(VM_PATHS.alpineKernel),
      probe(VM_PATHS.alpineInitrd),
      probe(VM_PATHS.alpineIso),
    ]).then(([wasm, bios, vga, ak, ai, aiso]) => {
      const result: Record<LinuxDistro, boolean> = {
        alpine: wasm && bios && vga && ak && ai && aiso,
      };
      this.setState({ assetsReady: result });
      this.assetsPromise = null;
      return result;
    });

    return this.assetsPromise;
  }

  async start(opts?: { skipSnapshot?: boolean; skipOpfs?: boolean }): Promise<void> {
    if (this.state.status === 'booting' || this.state.status === 'running') {
      return;
    }

    const relayUrl = this.state.relayUrl.trim();
    const memMb = 256;

    this.resetSerialBuffers();
    this.knownGuestFiles.clear();
    this.knownGuestDirs.clear();
    this.autoLoginSent = false;
    this.homeLinkSent = false;
    this.serialTail = '';

    this.setState({
      distro: 'alpine',
      status: 'booting',
      error: null,
      progressText: 'Checking VM runtime assets…',
      startedAt: Date.now(),
      mountReady: false,
      shellReady: false,
      syncedFileCount: 0,
      autoSyncActive: false,
      lastSyncAt: null,
      eth0Ip: null,
      networkState: relayUrl ? 'connecting' : 'offline',
      networkEnabled: Boolean(relayUrl),
      apkState: 'idle',
      syncError: null,
      bootMode: null,
      snapshotCached: false,
    });
    this.bootHadNet = Boolean(relayUrl);

    // 1) Try user-saved OPFS VM state first (preserves installed apk packages across refreshes)
    let snapshotMeta: VmSnapshotMeta | null = null;
    let snapshotData: { buffer: ArrayBuffer; fromCache: boolean } | null = null;
    let usedOpfs = false;
    if (!opts?.skipSnapshot && !opts?.skipOpfs) {
      try {
        const opfs = await loadOpfsVmState((text) => {
          this.setState({ progressText: text });
        });
        if (opfs) {
          snapshotData = { buffer: opfs.buffer, fromCache: true };
          usedOpfs = true;
          this.setState({
            opfsSavedAt: opfs.meta.savedAt,
            opfsBytes: opfs.meta.storedBytes,
          });
        }
      } catch (err) {
        logDiagnostic('vm:opfs-attempt', err);
      }
    }

    // 2) Fall back to cached/available base snapshot so snapshot boots skip redundant HEAD probes
    if (!snapshotData && !opts?.skipSnapshot) {
      try {
        snapshotMeta = await fetchSnapshotMeta();
        if (snapshotMeta) {
          snapshotData = await loadCachedSnapshotBuffer(snapshotMeta, (text) => {
            this.setState({ progressText: text });
          });
        }
      } catch (err) {
        logDiagnostic('vm:snapshot-attempt', err);
        snapshotData = null;
      }
    }

    if (!snapshotData) {
      const ready = await this.checkAssets(false);
      if (!ready.alpine) {
        this.setState({
          status: 'error',
          error: 'Assets for Alpine Linux 3.25 are missing in public/vm/. Run `npm run vm:setup` to download them.',
          progressText: '',
        });
        return;
      }
    }

    const usedSnapshot = Boolean(snapshotData);
    this.setState({
      bootMode: usedOpfs ? 'opfs' : usedSnapshot ? 'snapshot' : 'cold',
      snapshotCached: Boolean(snapshotData?.fromCache),
    });

    try {
      this.setState({
        progressText: usedSnapshot
          ? `Restoring Alpine Linux 3.25 snapshot (${memMb} MB RAM)…`
          : `Starting Alpine Linux 3.25 (${memMb} MB RAM)…`,
      });

      const proc = this.procs.spawnDaemon({
        appId: 'linux',
        name: 'v86-alpine',
        command: `v86 --alpine=3.25 --mem=${memMb}M${usedSnapshot ? ' --snapshot' : ''}${relayUrl ? ` --net=${relayUrl}` : ' --offline'}`,
        user: 'root',
        allocatedRamMb: memMb,
      });
      this.setState({ pid: proc.pid });

      const { V86: V86Ctor } = await import('v86');

      const options: V86Options = {
        wasm_path: VM_PATHS.wasm,
        memory_size: memMb * 1024 * 1024,
        vga_memory_size: 4 * 1024 * 1024,
        bios: { url: VM_PATHS.bios },
        vga_bios: { url: VM_PATHS.vgaBios },
        cdrom: {
          url: VM_PATHS.alpineIso,
          async: true,
          size: ALPINE_ISO_SIZE,
        },
        cmdline:
          'console=ttyS0,115200 modules=loop,squashfs,sd-mod,usb-storage,sr_mod,ata_piix,virtio_net,9pnet_virtio,9p tsc=reliable mitigations=off quiet',
        filesystem: {},
        net_device: relayUrl
          ? { type: 'virtio', relay_url: relayUrl }
          : { type: 'virtio' },
        disable_keyboard: true,
        disable_mouse: true,
        disable_speaker: true,
        autostart: !usedSnapshot,
      };

      if (!snapshotData) {
        options.bzimage = { url: VM_PATHS.alpineKernel };
        options.initrd = { url: VM_PATHS.alpineInitrd };
      } else {
        options.preserve_mac_from_state_image = false;
      }

      const emulator = new V86Ctor(options);
      this.emulator = emulator;

      emulator.add_listener('download-progress', (evt) => {
        if (evt.lengthComputable && evt.total > 0) {
          const pct = Math.round((evt.loaded / evt.total) * 100);
          this.setState({ progressText: `Loading ${evt.file_name} (${pct}%)…` });
        } else {
          this.setState({ progressText: `Loading ${evt.file_name}…` });
        }
      });

      emulator.add_listener('download-error', (evt) => {
        this.setState({
          status: 'error',
          error: `Failed to fetch VM asset: ${evt.file_name}`,
          progressText: '',
        });
      });

      emulator.add_listener('serial0-output-byte', (byte) => {
        this.appendByte(byte);
      });

      emulator.add_listener('9p-attach', () => {
        this.setState({ mountReady: true });
      });

      emulator.add_listener('9p-write-end', () => {
        if (this.ignoreGuestWrites) return;
        this.schedulePullFromGuest();
      });

      emulator.add_listener('emulator-loaded', async () => {
        if (this.emulator !== emulator) return;

        if (snapshotData) {
          try {
            await emulator.restore_state(snapshotData.buffer);
            await emulator.run();
          } catch (err) {
            logDiagnostic(usedOpfs ? 'vm:opfs-restore' : 'vm:snapshot-restore', err);
            if (usedOpfs) {
              await clearOpfsVmState();
              this.setState({ opfsSavedAt: null, opfsBytes: 0 });
            } else {
              await clearCachedSnapshot(snapshotMeta);
            }
            try {
              await emulator.destroy();
            } catch {
              // Ignore teardown errors during fallback
            }
            if (this.state.pid !== null) {
              this.procs.terminate(this.state.pid, true);
            }
            this.emulator = null;
            this.setState({
              status: 'idle',
              pid: null,
              bootMode: null,
              snapshotCached: false,
            });
            this.onNotify(
              usedOpfs ? 'Saved OPFS state invalid' : 'Snapshot restore failed',
              usedOpfs
                ? 'Cleared saved OPFS state and falling back to clean Alpine snapshot.'
                : 'Cleared cached snapshot and falling back to normal Alpine boot.',
              'warning',
            );
            void this.start(usedOpfs ? { skipOpfs: true } : { skipSnapshot: true });
            return;
          }
        }

        if (this.emulator !== emulator) return;
        this.setState({
          status: 'running',
          progressText: '',
        });
        await this.syncVfsToGuest(true);
        this.enableLiveSync();

        if (usedSnapshot) {
          // Restored VM wakes up already logged in at localhost:~# with modules & repos ready
          this.autoLoginSent = true;
          this.homeLinkSent = true;
          const hasRelay = Boolean(this.state.relayUrl);
          if (hasRelay) this.setState({ networkState: 'connecting' });
          window.setTimeout(() => {
            if (!this.emulator || this.emulator !== emulator || this.state.status !== 'running') return;
            this.beginSilentSetup();
            this.emulator.serial0_send(`${buildWakeupCommand(hasRelay)}\n`);
            this.setState({ shellReady: true });
            if (this.pendingCommands.length > 0) {
              const queued = [...this.pendingCommands];
              this.pendingCommands = [];
              window.setTimeout(() => {
                if (!this.emulator || this.emulator !== emulator || this.state.status !== 'running') return;
                for (const c of queued) {
                  this.emulator.serial0_send(`${c}\n`);
                }
              }, 450);
            }
            this.onNotify(
              'Alpine Linux 3.25 ready',
              usedOpfs
                ? 'Restored your saved VM state from OPFS.'
                : snapshotData?.fromCache
                  ? 'Restored instantly from cached snapshot.'
                  : 'Restored from pre-booted snapshot.',
              'success',
            );
          }, 220);
        }
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (this.state.pid !== null) {
        this.procs.terminate(this.state.pid, true);
      }
      this.emulator = null;
      this.setState({
        status: 'error',
        error: message,
        progressText: '',
        pid: null,
      });
    }
  }

  private enableLiveSync(): void {
    this.disableLiveSync();

    this.vfsUnsub = this.bus.on('vfs:change', ({ path, prevPath, op, source }) => {
      if (source === 'guest' || !this.emulator) return;
      this.vfsMutationSeq += 1;
      if (op === 'reset' || path === '/' || path === HOME_ROOT) {
        this.pendingDeletePaths.clear();
        void this.syncVfsToGuest(true);
        return;
      }
      if (
        op === 'rename' &&
        prevPath &&
        prevPath.startsWith(`${HOME_ROOT}/`) &&
        !prevPath.startsWith(`${HOME_ROOT}/.trash`)
      ) {
        this.pendingDeletePaths.add(prevPath);
        void this.pushPathToGuest(prevPath, true);
      }
      if (path.startsWith(`${HOME_ROOT}/`) && !path.startsWith(`${HOME_ROOT}/.trash`)) {
        if (op === 'delete') {
          this.pendingDeletePaths.add(path);
        } else {
          this.pendingDeletePaths.delete(path);
        }
        void this.pushPathToGuest(path, op === 'delete');
      }
    });

    this.syncTimer = window.setInterval(() => {
      void this.reconcileGuestToVfs(true);
    }, 1500);

    this.setState({ autoSyncActive: true });
  }

  private disableLiveSync(): void {
    if (this.vfsUnsub) {
      this.vfsUnsub();
      this.vfsUnsub = null;
    }
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.pullDebounce !== null) {
      window.clearTimeout(this.pullDebounce);
      this.pullDebounce = null;
    }
    this.setState({ autoSyncActive: false });
  }

  private schedulePullFromGuest(): void {
    if (this.pullDebounce !== null) window.clearTimeout(this.pullDebounce);
    this.pullDebounce = window.setTimeout(() => {
      this.pullDebounce = null;
      void this.reconcileGuestToVfs(true);
    }, 180);
  }

  private async pushPathToGuest(path: string, isDelete: boolean): Promise<void> {
    const emu = this.emulator;
    const fs9p = emu ? getFs9p(emu) : null;
    if (!emu || !fs9p) return;

    this.ignoreGuestWrites = true;
    try {
      if (isDelete) {
        try {
          deleteGuestPath(fs9p, path);
        } catch (err) {
          logDiagnostic('vm:9p-delete', err);
        } finally {
          this.pendingDeletePaths.delete(path);
        }
        for (const f of [...this.knownGuestFiles.keys()]) {
          if (f === path || f.startsWith(`${path}/`)) this.knownGuestFiles.delete(f);
        }
        for (const d of [...this.knownGuestDirs]) {
          if (d === path || d.startsWith(`${path}/`)) this.knownGuestDirs.delete(d);
        }
        this.recordSyncEvent('push', 'delete', path);
        this.setState({ syncedFileCount: this.knownGuestFiles.size, lastSyncAt: Date.now() });
        return;
      }

      const nodes = this.vfs.walk(path);
      if (nodes.length === 0) {
        await this.syncVfsToGuest(true);
        return;
      }

      let firstSyncErr: string | null = null;
      for (const node of nodes) {
        if (node.type === 'directory') {
          ensureGuestDir(emu, node.path);
          this.knownGuestDirs.add(node.path);
          this.recordSyncEvent('push', 'mkdir', node.path);
        } else {
          const parentDir = node.path.slice(0, node.path.lastIndexOf('/')) || '/';
          ensureGuestDir(emu, parentDir);
          const bytes = node.hasBlob
            ? await this.vfs.readBlob(node.path).then((b) => (b ? b.arrayBuffer() : new ArrayBuffer(0))).then((ab) => new Uint8Array(ab))
            : encodeVfsContentToBytes(node.content ?? '');
          try {
            await emu.create_file(node.path, bytes);
          } catch (err) {
            firstSyncErr = firstSyncErr ?? `Failed to sync ${node.path}: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
      }
      const tree = collectGuestTree(fs9p, HOME_ROOT);
      this.knownGuestFiles = tree.files;
      this.knownGuestDirs = tree.dirs;
      this.setState({
        syncedFileCount: this.knownGuestFiles.size,
        lastSyncAt: Date.now(),
        syncError: firstSyncErr,
      });
    } finally {
      this.ignoreGuestWrites = false;
    }
  }

  async stop(): Promise<void> {
    this.disableLiveSync();
    this.resetSerialBuffers();
    const emu = this.emulator;
    this.emulator = null;
    if (emu) {
      try {
        await emu.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
    if (this.state.pid !== null) {
      this.procs.terminate(this.state.pid, true);
    }
    this.knownGuestFiles.clear();
    this.knownGuestDirs.clear();
    this.autoLoginSent = false;
    this.homeLinkSent = false;
    this.serialTail = '';
    this.setState({
      status: 'idle',
      error: null,
      progressText: '',
      startedAt: null,
      pid: null,
      mountReady: false,
      shellReady: false,
      syncedFileCount: 0,
      autoSyncActive: false,
      lastSyncAt: null,
      eth0Ip: null,
      networkState: 'offline',
      apkState: 'idle',
      syncError: null,
    });
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  sendInput(data: string): void {
    if (!this.emulator || this.state.status !== 'running') return;
    this.emulator.serial0_send(data);
  }

  runCommand(command: string): void {
    const clean = command.trim();
    if (!clean) return;
    if (this.state.shellReady && this.emulator) {
      this.emulator.serial0_send(`${clean}\n`);
      return;
    }
    this.pendingCommands.push(clean);
    if (this.state.status === 'idle' || this.state.status === 'error') {
      void this.start();
    }
  }

  changeDirectory(vfsPath: string): void {
    if (!vfsPath || !vfsPath.startsWith(HOME_ROOT)) return;
    const guestDir = `/mnt${vfsPath}`.replace(/'/g, "'\\''");
    this.runCommand(`cd '${guestDir}'`);
  }

  bringUpNetwork(): void {
    if (!this.emulator || this.state.status !== 'running') return;
    this.setState({
      networkState: 'connecting',
      eth0Ip: null,
      apkState: 'updating',
    });
    this.emulator.serial0_send(`${buildBringUpNetworkCommand(ALPINE_VERSION)}\n`);
  }

  mountBridge(): void {
    if (!this.emulator || this.state.status !== 'running') return;
    const cmd = `modprobe 9pnet_virtio 9p 2>/dev/null || true; mkdir -p /mnt; grep -q " /mnt " /proc/mounts || mount -t 9p -o trans=virtio,version=9p2000.L host9p /mnt; cd /mnt${HOME_ROOT} && ls -la\n`;
    this.emulator.serial0_send(cmd);
  }

  async syncVfsToGuest(silent = false): Promise<number> {
    const emu = this.emulator;
    const fs9p = emu ? getFs9p(emu) : null;
    if (!emu || !fs9p) return 0;

    this.ignoreGuestWrites = true;
    let count = 0;

    try {
      ensureGuestDir(emu, HOME_ROOT);
      for (const sub of HOME_SUBDIRS) {
        ensureGuestDir(emu, `${HOME_ROOT}/${sub}`);
      }

      const nodes = this.vfs
        .walk(HOME_ROOT)
        .filter((n) => !n.path.startsWith(`${HOME_ROOT}/.trash`));
      const validFiles = new Set<string>();
      const validDirs = new Set<string>();
      const failures: string[] = [];

      for (const node of nodes) {
        if (node.type === 'directory') {
          ensureGuestDir(emu, node.path);
          validDirs.add(node.path);
          continue;
        }
        const parentDir = node.path.slice(0, node.path.lastIndexOf('/')) || '/';
        ensureGuestDir(emu, parentDir);
        const bytes = node.hasBlob
          ? await this.vfs.readBlob(node.path).then((b) => (b ? b.arrayBuffer() : new ArrayBuffer(0))).then((ab) => new Uint8Array(ab))
          : encodeVfsContentToBytes(node.content ?? '');
        try {
          await emu.create_file(node.path, bytes);
          validFiles.add(node.path);
          count += 1;
        } catch {
          failures.push(node.name);
        }
      }

      const currentTree = collectGuestTree(fs9p, HOME_ROOT);
      for (const guestFile of currentTree.files.keys()) {
        if (!validFiles.has(guestFile)) {
          try {
            deleteGuestPath(fs9p, guestFile);
          } catch (err) {
            logDiagnostic('vm:9p-delete', err);
          }
        }
      }
      for (const guestDir of [...currentTree.dirs].sort((a, b) => b.length - a.length)) {
        if (guestDir === HOME_ROOT) continue;
        if (!validDirs.has(guestDir)) {
          try {
            deleteGuestPath(fs9p, guestDir);
          } catch (err) {
            logDiagnostic('vm:9p-delete', err);
          }
        }
      }

      const finalTree = collectGuestTree(fs9p, HOME_ROOT);
      this.knownGuestFiles = finalTree.files;
      this.knownGuestDirs = finalTree.dirs;
      this.recordSyncEvent('push', 'write', `${HOME_ROOT} (${count} files)`);
      this.setState({
        syncedFileCount: count,
        lastSyncAt: Date.now(),
        syncError:
          failures.length > 0
            ? `${failures.length} file${failures.length === 1 ? '' : 's'} failed to sync (${failures.slice(0, 2).join(', ')})`
            : null,
      });

      if (!silent) {
        this.onNotify(
          'Synced /home/user to Linux',
          `Pushed ${count} files (including Pictures & Downloads) to /mnt/home/user.`,
          'success',
        );
      }
    } finally {
      this.ignoreGuestWrites = false;
    }
    return count;
  }

  async pullGuestToVfs(): Promise<number> {
    return this.reconcileGuestToVfs(false);
  }

  private async reconcileGuestToVfs(silent: boolean): Promise<number> {
    const emu = this.emulator;
    const fs9p = emu ? getFs9p(emu) : null;
    if (!emu || !fs9p || this.ignoreGuestWrites || this.reconciling) return 0;

    this.reconciling = true;
    const startSeq = this.vfsMutationSeq;
    let changed = 0;

    const isPendingDelete = (p: string): boolean => {
      for (const del of this.pendingDeletePaths) {
        if (p === del || p.startsWith(`${del}/`)) return true;
      }
      return false;
    };

    try {
      const nextTree = collectGuestTree(fs9p, HOME_ROOT);
      if (!nextTree.dirs.has(HOME_ROOT)) return 0;

      for (const dir of [...nextTree.dirs].sort((a, b) => a.length - b.length)) {
        if (dir === HOME_ROOT || isPendingDelete(dir)) continue;
        if (!this.vfs.exists(dir)) {
          await this.vfs.mkdir(dir, true, '/', { source: 'guest' });
          changed += 1;
        }
      }

      const pullFailures: string[] = [];
      for (const [path, sig] of nextTree.files.entries()) {
        if (isPendingDelete(path)) continue;
        const prevSig = this.knownGuestFiles.get(path);
        if (prevSig === sig) continue;
        try {
          const bytes = await emu.read_file(path);
          if (isPendingDelete(path)) continue;
          const decoded = decodeGuestBytesToVfs(path, bytes);
          const existing = this.vfs.stat(path);
          if (!existing || existing.content !== decoded.content) {
            await this.vfs.writeFile(path, decoded.content, {
              mimeType: decoded.mimeType,
              source: 'guest',
            });
            this.recordSyncEvent('pull', 'write', path);
            changed += 1;
          }
        } catch {
          pullFailures.push(path.split('/').pop() || path);
        }
      }

      for (const oldFile of this.knownGuestFiles.keys()) {
        if (!nextTree.files.has(oldFile) && this.vfs.exists(oldFile)) {
          try {
            await this.vfs.delete(oldFile, false, '/', { source: 'guest' });
            this.recordSyncEvent('pull', 'delete', oldFile);
            changed += 1;
          } catch {
            // Ignore delete error
          }
        }
      }

      for (const oldDir of [...this.knownGuestDirs].sort((a, b) => b.length - a.length)) {
        if (oldDir === HOME_ROOT) continue;
        if (!nextTree.dirs.has(oldDir) && this.vfs.exists(oldDir)) {
          try {
            await this.vfs.delete(oldDir, true, '/', { source: 'guest' });
            this.recordSyncEvent('pull', 'delete', oldDir);
            changed += 1;
          } catch {
            // Ignore delete error
          }
        }
      }

      if (this.vfsMutationSeq === startSeq) {
        this.knownGuestFiles = nextTree.files;
        this.knownGuestDirs = nextTree.dirs;
      }

      if (changed > 0 || !silent || pullFailures.length > 0) {
        this.setState({
          syncedFileCount: nextTree.files.size,
          lastSyncAt: Date.now(),
          syncError:
            pullFailures.length > 0
              ? `Pull failed for ${pullFailures.slice(0, 2).join(', ')}`
              : null,
        });
      }

      if (!silent) {
        this.onNotify(
          changed > 0 ? 'Pulled from Linux' : 'Everything up to date',
          changed > 0
            ? `Synced ${changed} change${changed === 1 ? '' : 's'} into AKOS VFS.`
            : 'AKOS VFS and /mnt/home/user are already in sync.',
          changed > 0 ? 'success' : 'info',
        );
      }
    } finally {
      this.reconciling = false;
    }

    return changed;
  }

  isRunning(): boolean {
    return this.state.status === 'running' || this.state.status === 'booting';
  }
}
