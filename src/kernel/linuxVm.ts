import type { V86Options } from 'v86';
import { logDiagnostic } from './diagnosticsLog';
import type { TypedEventBus } from './eventBus';
import { deleteGuestPath, type Fs9pLike } from './guestFs9p';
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
import type {
  GuestFsPullResult,
  GuestFsPushEntry,
  GuestFsSyncResult,
  GuestFsWriteResult,
  WorkerEvent,
  WorkerRequest,
} from './linuxVmProtocol';
import type { ProcessManager } from './processManager';
import type { KernelEventMap } from './types';
import { guessMimeType, type VirtualFileSystem } from './vfs';
import {
  clearOpfsVmState,
  getOpfsVmStateInfo,
  isOpfsSupported,
  loadOpfsVmState,
  saveOpfsVmState,
} from './vmOpfs';
import {
  clearCachedSnapshot,
  fetchSnapshotMeta,
  loadCachedSnapshotBuffer,
  type VmSnapshotMeta,
} from './vmSnapshot';

export { deleteGuestPath, type Fs9pLike };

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
  runningInWorker: boolean;
  syncLog: SyncLogEntry[];
}

type StateListener = () => void;
type SerialListener = (chunk: Uint8Array) => void;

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

function encodeVfsContentToBytes(content: string): Uint8Array {
  const encoder = new TextEncoder();
  if (content.startsWith('data:image/svg+xml;charset=utf-8,')) {
    try {
      return encoder.encode(
        decodeURIComponent(content.slice('data:image/svg+xml;charset=utf-8,'.length)),
      );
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

function decodeGuestBytesToVfs(
  path: string,
  bytes: Uint8Array,
): { content: string; mimeType: string } {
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

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

export class LinuxVmManager {
  private worker: Worker | null = null;
  private workerGen = 0;
  private rpcSeq = 1;
  private pendingRpcs = new Map<number, PendingRpc>();
  private stateListeners = new Set<StateListener>();
  private serialListeners = new Set<SerialListener>();
  private ringBuf = new Uint8Array(MAX_SCROLLBACK_BYTES);
  private ringHead = 0;
  private ringLen = 0;
  private vfs: VirtualFileSystem;
  private procs: ProcessManager;
  private bus: TypedEventBus<KernelEventMap>;
  private onNotify: (
    title: string,
    body: string,
    level: 'info' | 'success' | 'warning' | 'error',
  ) => void;

  private knownGuestFiles = new Map<string, string>();
  private knownGuestDirs = new Set<string>();
  private pendingDeletePaths = new Set<string>();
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
  private activeSnapshotMeta: VmSnapshotMeta | null = null;
  private activeSnapshotFromCache = false;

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
    runningInWorker: true,
    syncLog: [],
  };

  constructor(
    vfs: VirtualFileSystem,
    procs: ProcessManager,
    bus: TypedEventBus<KernelEventMap>,
    onNotify: (
      title: string,
      body: string,
      level: 'info' | 'success' | 'warning' | 'error',
    ) => void,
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
    this.awaitingCleanPrompt = false;
    this.inOscEscape = false;
    this.oscBuffer = '';
    if (this.cleanPromptTimer !== null) {
      window.clearTimeout(this.cleanPromptTimer);
      this.cleanPromptTimer = null;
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

  private postToWorker(msg: WorkerRequest, transfer?: Transferable[]): void {
    if (!this.worker) return;
    if (transfer && transfer.length > 0) {
      this.worker.postMessage(msg, transfer);
    } else {
      this.worker.postMessage(msg);
    }
  }

  private rpc<T>(
    buildMsg: (id: number) => WorkerRequest,
    transfer?: Transferable[],
    timeoutMs = 20_000,
  ): Promise<T> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error('Linux VM worker is not running.'));
    const id = this.rpcSeq++;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error('Linux VM worker request timed out.'));
      }, timeoutMs);
      this.pendingRpcs.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
        timer,
      });
      this.postToWorker(buildMsg(id), transfer);
    });
  }

  private rejectAllRpcs(reason: string): void {
    for (const pending of this.pendingRpcs.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error(reason));
    }
    this.pendingRpcs.clear();
  }

  private teardownWorker(): void {
    this.rejectAllRpcs('Linux VM stopped.');
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      w.onmessage = null;
      w.onerror = null;
      try {
        w.terminate();
      } catch {
        // Ignore terminate errors
      }
    }
  }

  private sendRawSerial(data: string): void {
    this.postToWorker({ type: 'serial-in', data });
  }

  setRelayUrl(relayUrl: string): void {
    if (this.isRunning()) return;
    if (relayUrl) this.lastEnabledRelay = relayUrl;
    try {
      localStorage.setItem(RELAY_STORAGE_KEY, relayUrl);
    } catch {
      // Ignore storage access restrictions
    }
    this.setState({
      relayUrl,
      networkEnabled: Boolean(relayUrl),
      relayHealth: 'unknown',
      error: null,
    });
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
        this.setState({
          relayUrl: '',
          networkEnabled: false,
          networkState: 'offline',
          eth0Ip: null,
        });
      } else {
        if (this.worker && this.state.shellReady && this.bootHadNet) {
          this.sendRawSerial(`${buildDisableNetworkCommand()}\n`);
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
      this.setState({
        relayUrl: relay,
        networkEnabled: true,
        networkState: 'offline',
        error: null,
      });
      return;
    }
    if (this.bootHadNet && this.worker && this.state.shellReady) {
      this.setState({
        networkEnabled: true,
        networkState: 'connecting',
        apkState: 'updating',
      });
      this.sendRawSerial(`${buildEnableNetworkCommand(ALPINE_VERSION)}\n`);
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

  private recordSyncEvent(
    dir: 'push' | 'pull',
    op: 'write' | 'mkdir' | 'delete',
    path: string,
  ): void {
    const entry: SyncLogEntry = { ts: Date.now(), dir, op, path };
    const next = [entry, ...this.state.syncLog].slice(0, 12);
    this.setState({ syncLog: next });
  }

  private handleSerialChunk(chunk: Uint8Array): void {
    let decoded = '';
    for (let i = 0; i < chunk.length; i++) {
      decoded += String.fromCharCode(chunk[i]);
    }
    this.serialTail = (this.serialTail + decoded).slice(-600);
    const clean = stripAnsi(this.serialTail);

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
      if (
        b === 0x1b &&
        chunk[i + 1] === 0x5d &&
        i + 3 < chunk.length &&
        chunk[i + 2] === 0x39 &&
        chunk[i + 3] === 0x3b
      ) {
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

    if (this.state.distro === 'alpine' && !this.autoLoginSent && /login:\s*$/.test(clean)) {
      this.autoLoginSent = true;
      window.setTimeout(() => {
        this.sendRawSerial('root\n');
      }, 180);
      return;
    }

    if (!this.homeLinkSent && /(?:~|\/root)\s*[%#]\s*$/.test(clean)) {
      this.homeLinkSent = true;
      window.setTimeout(() => {
        if (!this.worker || this.state.status !== 'running') return;
        const hasRelay = Boolean(this.state.relayUrl);
        if (hasRelay) this.setState({ networkState: 'connecting' });
        const initCmd = buildLinuxInitCommand(hasRelay, ALPINE_VERSION);
        this.beginSilentSetup();
        this.sendRawSerial(`${initCmd}\n`);
        this.setState({ shellReady: true });
        if (this.pendingCommands.length > 0) {
          const queued = [...this.pendingCommands];
          this.pendingCommands = [];
          window.setTimeout(() => {
            if (!this.worker || this.state.status !== 'running') return;
            for (const c of queued) this.sendRawSerial(`${c}\n`);
          }, 500);
        }
        this.onNotify(
          'Alpine Linux 3.25 ready',
          'Running in a background Web Worker for smooth desktop performance.',
          'success',
        );
      }, 180);
    }
  }

  private handleWorkerEvent(gen: number, ev: WorkerEvent): void {
    if (gen !== this.workerGen) return;
    switch (ev.type) {
      case 'download-progress': {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.round((ev.loaded / ev.total) * 100);
          this.setState({ progressText: `Loading ${ev.fileName} (${pct}%)…` });
        } else {
          this.setState({ progressText: `Loading ${ev.fileName}…` });
        }
        break;
      }
      case 'download-error':
        this.setState({
          status: 'error',
          error: `Failed to fetch VM asset: ${ev.fileName}`,
          progressText: '',
        });
        break;
      case 'serial-out':
        this.handleSerialChunk(ev.bytes);
        break;
      case '9p-attach':
        this.setState({ mountReady: true });
        break;
      case '9p-write-end':
        this.schedulePullFromGuest();
        break;
      case 'rpc-ok': {
        const pending = this.pendingRpcs.get(ev.id);
        if (pending) {
          this.pendingRpcs.delete(ev.id);
          window.clearTimeout(pending.timer);
          pending.resolve(ev.result);
        }
        break;
      }
      case 'rpc-err': {
        const pending = this.pendingRpcs.get(ev.id);
        if (pending) {
          this.pendingRpcs.delete(ev.id);
          window.clearTimeout(pending.timer);
          pending.reject(new Error(ev.message));
        }
        break;
      }
      case 'restore-failed': {
        logDiagnostic(ev.usedOpfs ? 'vm:opfs-restore' : 'vm:snapshot-restore', ev.message);
        void this.handleRestoreFallback(ev.usedOpfs);
        break;
      }
      case 'error': {
        this.teardownWorker();
        if (this.state.pid !== null) {
          this.procs.terminate(this.state.pid, true);
        }
        this.setState({
          status: 'error',
          error: ev.message,
          progressText: '',
          pid: null,
        });
        break;
      }
      case 'ready': {
        this.setState({ status: 'running', progressText: '' });
        void this.syncVfsToGuest(true).then(() => {
          if (gen !== this.workerGen) return;
          this.enableLiveSync();
        });
        if (ev.usedSnapshot) {
          this.autoLoginSent = true;
          this.homeLinkSent = true;
          const hasRelay = Boolean(this.state.relayUrl);
          if (hasRelay) this.setState({ networkState: 'connecting' });
          window.setTimeout(() => {
            if (gen !== this.workerGen || !this.worker || this.state.status !== 'running') return;
            this.beginSilentSetup();
            this.sendRawSerial(`${buildWakeupCommand(hasRelay)}\n`);
            this.setState({ shellReady: true });
            if (this.pendingCommands.length > 0) {
              const queued = [...this.pendingCommands];
              this.pendingCommands = [];
              window.setTimeout(() => {
                if (gen !== this.workerGen || !this.worker || this.state.status !== 'running') return;
                for (const c of queued) this.sendRawSerial(`${c}\n`);
              }, 450);
            }
            this.onNotify(
              'Alpine Linux 3.25 ready',
              ev.usedOpfs
                ? 'Restored your saved VM state from OPFS (Web Worker).'
                : this.activeSnapshotFromCache
                  ? 'Restored instantly in Web Worker.'
                  : 'Restored from pre-booted snapshot (Web Worker).',
              'success',
            );
          }, 220);
        }
        break;
      }
    }
  }

  private async handleRestoreFallback(usedOpfs: boolean): Promise<void> {
    if (usedOpfs) {
      await clearOpfsVmState();
      this.setState({ opfsSavedAt: null, opfsBytes: 0 });
    } else {
      await clearCachedSnapshot(this.activeSnapshotMeta);
    }
    this.teardownWorker();
    if (this.state.pid !== null) {
      this.procs.terminate(this.state.pid, true);
    }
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
    if (!this.worker || this.state.status !== 'running' || this.state.savingState) {
      return false;
    }
    this.setState({ savingState: true, progressText: 'Snapshotting Alpine VM state…' });
    try {
      const rawState = await this.rpc<ArrayBuffer>(
        (id) => ({ type: 'save-state', id }),
        undefined,
        60_000,
      );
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
          error:
            'Assets for Alpine Linux 3.25 are missing in public/vm/. Run `npm run vm:setup` to download them.',
          progressText: '',
        });
        return;
      }
    }

    const usedSnapshot = Boolean(snapshotData);
    this.activeSnapshotMeta = snapshotMeta;
    this.activeSnapshotFromCache = Boolean(snapshotData?.fromCache);
    this.setState({
      bootMode: usedOpfs ? 'opfs' : usedSnapshot ? 'snapshot' : 'cold',
      snapshotCached: Boolean(snapshotData?.fromCache),
    });

    try {
      this.setState({
        progressText: usedSnapshot
          ? `Restoring Alpine Linux 3.25 snapshot in Worker (${memMb} MB RAM)…`
          : `Starting Alpine Linux 3.25 in Worker (${memMb} MB RAM)…`,
      });

      const proc = this.procs.spawnDaemon({
        appId: 'linux',
        name: 'v86-alpine',
        command: `v86-worker --alpine=3.25 --mem=${memMb}M${usedSnapshot ? ' --snapshot' : ''}${relayUrl ? ` --net=${relayUrl}` : ' --offline'}`,
        user: 'root',
        allocatedRamMb: memMb,
      });
      this.setState({ pid: proc.pid });

      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const options: V86Options = {
        wasm_path: `${origin}${VM_PATHS.wasm}`,
        memory_size: memMb * 1024 * 1024,
        vga_memory_size: 4 * 1024 * 1024,
        bios: { url: `${origin}${VM_PATHS.bios}` },
        vga_bios: { url: `${origin}${VM_PATHS.vgaBios}` },
        cdrom: {
          url: `${origin}${VM_PATHS.alpineIso}`,
          async: true,
          size: ALPINE_ISO_SIZE,
        },
        cmdline:
          'console=ttyS0,115200 modules=loop,squashfs,sd-mod,usb-storage,sr_mod,ata_piix,virtio_net,9pnet_virtio,9p tsc=reliable mitigations=off quiet',
        filesystem: {},
        net_device: relayUrl ? { type: 'virtio', relay_url: relayUrl } : { type: 'virtio' },
        disable_keyboard: true,
        disable_mouse: true,
        disable_speaker: true,
        autostart: !usedSnapshot,
      };

      if (!snapshotData) {
        options.bzimage = { url: `${origin}${VM_PATHS.alpineKernel}` };
        options.initrd = { url: `${origin}${VM_PATHS.alpineInitrd}` };
      } else {
        options.preserve_mac_from_state_image = false;
      }

      const gen = ++this.workerGen;
      const worker = new Worker(new URL('../workers/linuxVm.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;
      worker.onmessage = (ev: MessageEvent<WorkerEvent>) => {
        this.handleWorkerEvent(gen, ev.data);
      };
      worker.onerror = (err) => {
        if (gen !== this.workerGen) return;
        logDiagnostic('vm:worker-error', err.message || 'Worker runtime error');
        this.teardownWorker();
        if (this.state.pid !== null) this.procs.terminate(this.state.pid, true);
        this.setState({
          status: 'error',
          error: err.message || 'Linux VM Web Worker crashed.',
          progressText: '',
          pid: null,
        });
      };

      const transfer: Transferable[] = snapshotData ? [snapshotData.buffer] : [];
      this.postToWorker(
        {
          type: 'start',
          options,
          snapshotBuffer: snapshotData?.buffer ?? null,
          usedSnapshot,
          usedOpfs,
        },
        transfer,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.teardownWorker();
      if (this.state.pid !== null) this.procs.terminate(this.state.pid, true);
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
      if (source === 'guest' || !this.worker) return;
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
        if (op === 'delete') this.pendingDeletePaths.add(path);
        else this.pendingDeletePaths.delete(path);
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

  private async collectVfsEntries(
    rootPath: string,
  ): Promise<{ entries: GuestFsPushEntry[]; transfer: Transferable[] }> {
    const nodes = this.vfs
      .walk(rootPath)
      .filter((n) => !n.path.startsWith(`${HOME_ROOT}/.trash`));
    const entries: GuestFsPushEntry[] = [];
    const transfer: Transferable[] = [];
    for (const node of nodes) {
      if (node.type === 'directory') {
        entries.push({ path: node.path, isDir: true });
      } else {
        const rawBytes = node.hasBlob
          ? await this.vfs
              .readBlob(node.path)
              .then((b) => (b ? b.arrayBuffer() : new ArrayBuffer(0)))
              .then((ab) => new Uint8Array(ab))
          : encodeVfsContentToBytes(node.content ?? '');
        const copy = new Uint8Array(rawBytes.byteLength);
        copy.set(rawBytes);
        entries.push({ path: node.path, isDir: false, bytes: copy });
        transfer.push(copy.buffer);
      }
    }
    return { entries, transfer };
  }

  private async pushPathToGuest(path: string, isDelete: boolean): Promise<void> {
    if (!this.worker) return;
    try {
      if (isDelete) {
        const res = await this.rpc<GuestFsWriteResult>((id) => ({
          type: 'fs-push',
          id,
          homeRoot: HOME_ROOT,
          path,
          isDelete: true,
          entries: [],
        }));
        if (res.firstError) logDiagnostic('vm:9p-delete', res.firstError);
        this.pendingDeletePaths.delete(path);
        this.knownGuestFiles = new Map(res.files);
        this.knownGuestDirs = new Set(res.dirs);
        this.recordSyncEvent('push', 'delete', path);
        this.setState({ syncedFileCount: this.knownGuestFiles.size, lastSyncAt: Date.now() });
        return;
      }

      const { entries, transfer } = await this.collectVfsEntries(path);
      if (entries.length === 0) {
        await this.syncVfsToGuest(true);
        return;
      }
      const res = await this.rpc<GuestFsWriteResult>(
        (id) => ({
          type: 'fs-push',
          id,
          homeRoot: HOME_ROOT,
          path,
          isDelete: false,
          entries,
        }),
        transfer,
      );
      this.knownGuestFiles = new Map(res.files);
      this.knownGuestDirs = new Set(res.dirs);
      this.setState({
        syncedFileCount: this.knownGuestFiles.size,
        lastSyncAt: Date.now(),
        syncError: res.firstError,
      });
    } catch {
      // Worker may have stopped mid-flight
    }
  }

  async stop(): Promise<void> {
    this.disableLiveSync();
    this.resetSerialBuffers();
    this.workerGen += 1;
    if (this.worker) {
      try {
        await this.rpc((id) => ({ type: 'stop', id }), undefined, 1500);
      } catch {
        // Proceed to terminate worker regardless
      }
      this.teardownWorker();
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
    if (!this.worker || this.state.status !== 'running') return;
    this.sendRawSerial(data);
  }

  runCommand(command: string): void {
    const clean = command.trim();
    if (!clean) return;
    if (this.state.shellReady && this.worker) {
      this.sendRawSerial(`${clean}\n`);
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
    if (!this.worker || this.state.status !== 'running') return;
    this.setState({
      networkState: 'connecting',
      eth0Ip: null,
      apkState: 'updating',
    });
    this.sendRawSerial(`${buildBringUpNetworkCommand(ALPINE_VERSION)}\n`);
  }

  mountBridge(): void {
    if (!this.worker || this.state.status !== 'running') return;
    const cmd = `modprobe 9pnet_virtio 9p 2>/dev/null || true; mkdir -p /mnt; grep -q " /mnt " /proc/mounts || mount -t 9p -o trans=virtio,version=9p2000.L host9p /mnt; cd /mnt${HOME_ROOT} && ls -la\n`;
    this.sendRawSerial(cmd);
  }

  /** Low-level 9P helpers used by the Alpine localhost→Browser bridge. */
  async writeGuestFile(path: string, bytes: Uint8Array): Promise<void> {
    if (!this.worker) throw new Error('Alpine Linux VM is not running.');
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await this.rpc((id) => ({ type: 'guest-write-file', id, path, bytes: copy }), [copy.buffer]);
  }

  async readGuestFile(path: string): Promise<Uint8Array | null> {
    if (!this.worker) return null;
    return this.rpc<Uint8Array | null>((id) => ({ type: 'guest-read-file', id, path }));
  }

  async deleteGuestRawPath(path: string): Promise<void> {
    if (!this.worker) return;
    await this.rpc((id) => ({ type: 'guest-delete-path', id, path }));
  }

  async syncVfsToGuest(silent = false): Promise<number> {
    if (!this.worker) return 0;
    try {
      const { entries, transfer } = await this.collectVfsEntries(HOME_ROOT);
      const res = await this.rpc<GuestFsSyncResult>(
        (id) => ({
          type: 'fs-sync-full',
          id,
          homeRoot: HOME_ROOT,
          subdirs: [...HOME_SUBDIRS],
          entries,
        }),
        transfer,
        30_000,
      );
      this.knownGuestFiles = new Map(res.files);
      this.knownGuestDirs = new Set(res.dirs);
      this.recordSyncEvent('push', 'write', `${HOME_ROOT} (${res.count} files)`);
      this.setState({
        syncedFileCount: res.count,
        lastSyncAt: Date.now(),
        syncError:
          res.failures.length > 0
            ? `${res.failures.length} file${res.failures.length === 1 ? '' : 's'} failed to sync (${res.failures.slice(0, 2).join(', ')})`
            : null,
      });
      if (!silent) {
        this.onNotify(
          'Synced /home/user to Linux',
          `Pushed ${res.count} files (including Pictures & Downloads) to /mnt/home/user.`,
          'success',
        );
      }
      return res.count;
    } catch {
      return 0;
    }
  }

  async pullGuestToVfs(): Promise<number> {
    return this.reconcileGuestToVfs(false);
  }

  private async reconcileGuestToVfs(silent: boolean): Promise<number> {
    if (!this.worker || this.reconciling) return 0;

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
      const res = await this.rpc<GuestFsPullResult>((id) => ({
        type: 'fs-pull',
        id,
        homeRoot: HOME_ROOT,
        knownFiles: [...this.knownGuestFiles.entries()],
        pendingDeletes: [...this.pendingDeletePaths],
      }));
      if (!res.hasHome) return 0;

      const nextDirs = new Set(res.dirs);
      const nextFiles = new Map(res.files);

      for (const dir of [...nextDirs].sort((a, b) => a.length - b.length)) {
        if (dir === HOME_ROOT || isPendingDelete(dir)) continue;
        if (!this.vfs.exists(dir)) {
          await this.vfs.mkdir(dir, true, '/', { source: 'guest' });
          changed += 1;
        }
      }

      for (const changedFile of res.changedFiles) {
        if (isPendingDelete(changedFile.path)) continue;
        try {
          const decoded = decodeGuestBytesToVfs(changedFile.path, changedFile.bytes);
          const existing = this.vfs.stat(changedFile.path);
          if (!existing || existing.content !== decoded.content) {
            await this.vfs.writeFile(changedFile.path, decoded.content, {
              mimeType: decoded.mimeType,
              source: 'guest',
            });
            this.recordSyncEvent('pull', 'write', changedFile.path);
            changed += 1;
          }
        } catch {
          // Ignore individual write errors
        }
      }

      for (const oldFile of this.knownGuestFiles.keys()) {
        if (!nextFiles.has(oldFile) && this.vfs.exists(oldFile)) {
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
        if (!nextDirs.has(oldDir) && this.vfs.exists(oldDir)) {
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
        this.knownGuestFiles = nextFiles;
        this.knownGuestDirs = nextDirs;
      }

      if (changed > 0 || !silent || res.pullFailures.length > 0) {
        this.setState({
          syncedFileCount: nextFiles.size,
          lastSyncAt: Date.now(),
          syncError:
            res.pullFailures.length > 0
              ? `Pull failed for ${res.pullFailures.slice(0, 2).join(', ')}`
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
    } catch {
      // Worker may have stopped mid-poll
    } finally {
      this.reconciling = false;
    }

    return changed;
  }

  isRunning(): boolean {
    return this.state.status === 'running' || this.state.status === 'booting';
  }
}
