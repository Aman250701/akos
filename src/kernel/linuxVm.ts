import type { V86 } from 'v86';
import type { ProcessManager } from './processManager';
import type { VirtualFileSystem } from './vfs';

export type LinuxVmStatus = 'idle' | 'booting' | 'running' | 'error';

export interface LinuxVmSnapshot {
  status: LinuxVmStatus;
  error: string | null;
  progressText: string;
  startedAt: number | null;
  pid: number | null;
  mountReady: boolean;
  assetsReady: boolean | null;
  syncedFileCount: number;
}

type StateListener = () => void;
type SerialListener = (byte: number) => void;

const MAX_SCROLLBACK_BYTES = 131072; // 128 KB ring buffer
const VM_PATHS = {
  wasm: '/vm/v86.wasm',
  bios: '/vm/seabios.bin',
  vgaBios: '/vm/vgabios.bin',
  bzimage: '/vm/buildroot-bzimage68.bin',
};

interface Fs9pLike {
  SearchPath(path: string): { id: number; parentid: number; name: string };
  CreateDirectory(name: string, parentid: number): number;
}

const SYNC_ROOTS = ['/home/user/Desktop', '/home/user/Documents'];

function ensureGuestDir(emu: V86, dirPath: string): boolean {
  const fs9p = (emu as unknown as { fs9p?: Fs9pLike }).fs9p;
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

export class LinuxVmManager {
  private emulator: V86 | null = null;
  private stateListeners = new Set<StateListener>();
  private serialListeners = new Set<SerialListener>();
  private byteBuffer: number[] = [];
  private vfs: VirtualFileSystem;
  private procs: ProcessManager;
  private onNotify: (title: string, body: string, level: 'info' | 'success' | 'warning' | 'error') => void;
  private syncedPaths = new Set<string>();
  private ignoreWrites = false;
  private state: LinuxVmSnapshot = {
    status: 'idle',
    error: null,
    progressText: '',
    startedAt: null,
    pid: null,
    mountReady: false,
    assetsReady: null,
    syncedFileCount: 0,
  };

  constructor(
    vfs: VirtualFileSystem,
    procs: ProcessManager,
    onNotify: (title: string, body: string, level: 'info' | 'success' | 'warning' | 'error') => void,
  ) {
    this.vfs = vfs;
    this.procs = procs;
    this.onNotify = onNotify;
  }

  subscribe = (listener: StateListener): (() => void) => {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  };

  onSerialByte = (listener: SerialListener): (() => void) => {
    this.serialListeners.add(listener);
    return () => this.serialListeners.delete(listener);
  };

  getSnapshot = (): LinuxVmSnapshot => this.state;

  getBufferedBytes(): Uint8Array {
    return new Uint8Array(this.byteBuffer);
  }

  private setState(patch: Partial<LinuxVmSnapshot>): void {
    this.state = { ...this.state, ...patch };
    for (const cb of this.stateListeners) cb();
  }

  private appendByte(byte: number): void {
    this.byteBuffer.push(byte);
    if (this.byteBuffer.length > MAX_SCROLLBACK_BYTES) {
      this.byteBuffer.splice(0, this.byteBuffer.length - MAX_SCROLLBACK_BYTES);
    }
    for (const cb of this.serialListeners) cb(byte);
  }

  async checkAssets(force = false): Promise<boolean> {
    if (!force && this.state.assetsReady !== null) {
      return this.state.assetsReady;
    }
    try {
      const checks = await Promise.all(
        Object.values(VM_PATHS).map((url) =>
          fetch(url, { method: 'HEAD' })
            .then((r) => r.ok)
            .catch(() => false),
        ),
      );
      const ok = checks.every(Boolean);
      this.setState({ assetsReady: ok });
      return ok;
    } catch {
      this.setState({ assetsReady: false });
      return false;
    }
  }

  async start(): Promise<void> {
    if (this.state.status === 'booting' || this.state.status === 'running') {
      return;
    }

    this.byteBuffer = [];
    this.syncedPaths.clear();
    this.setState({
      status: 'booting',
      error: null,
      progressText: 'Checking VM runtime assets…',
      startedAt: Date.now(),
      mountReady: false,
      syncedFileCount: 0,
    });

    const ready = await this.checkAssets(true);
    if (!ready) {
      this.setState({
        status: 'error',
        error: 'VM assets missing in public/vm/. Run `npm run vm:setup` to download v86 BIOS and Buildroot Linux.',
        progressText: '',
      });
      return;
    }

    try {
      this.setState({ progressText: 'Initializing x86-to-WASM CPU & 128 MB RAM…' });

      const proc = this.procs.spawnDaemon({
        appId: 'linux',
        name: 'v86-linux',
        command: 'v86 --bzimage=buildroot-bzimage68.bin --mem=128M',
        user: 'root',
        memoryMb: 128,
      });
      this.setState({ pid: proc.pid });

      const { V86: V86Ctor } = await import('v86');
      const emulator = new V86Ctor({
        wasm_path: VM_PATHS.wasm,
        memory_size: 128 * 1024 * 1024,
        vga_memory_size: 2 * 1024 * 1024,
        bios: { url: VM_PATHS.bios },
        vga_bios: { url: VM_PATHS.vgaBios },
        bzimage: { url: VM_PATHS.bzimage },
        cmdline: 'console=ttyS0 tsc=reliable mitigations=off random.trust_cpu=on',
        filesystem: {},
        disable_keyboard: true,
        disable_mouse: true,
        disable_speaker: true,
        autostart: true,
      });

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

      emulator.add_listener('9p-write-end', ([filename]) => {
        if (this.ignoreWrites || !filename) return;
        const clean = filename.startsWith('/') ? filename : `/${filename}`;
        if (clean.startsWith('/home/user/')) {
          this.syncedPaths.add(clean);
        }
      });

      emulator.add_listener('emulator-ready', async () => {
        this.setState({
          status: 'running',
          progressText: '',
        });
        await this.syncVfsToGuest(true);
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

  async stop(): Promise<void> {
    const emu = this.emulator;
    this.emulator = null;
    if (emu) {
      try {
        await emu.destroy();
      } catch {
        // Ignore teardown errors from already-stopped emulator
      }
    }
    if (this.state.pid !== null) {
      this.procs.terminate(this.state.pid, true);
    }
    this.syncedPaths.clear();
    this.setState({
      status: 'idle',
      error: null,
      progressText: '',
      startedAt: null,
      pid: null,
      mountReady: false,
      syncedFileCount: 0,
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

  mountBridge(): void {
    if (!this.emulator || this.state.status !== 'running') return;
    // Buildroot auto-mounts host9p on /mnt; fall back to mounting if unmounted.
    const cmd =
      'grep -q " /mnt " /proc/mounts || mount -t 9p -o trans=virtio,version=9p2000.L host9p /mnt; ls -la /mnt/home/user/Desktop /mnt/home/user/Documents\n';
    this.emulator.serial0_send(cmd);
  }

  async syncVfsToGuest(silent = false): Promise<number> {
    const emu = this.emulator;
    if (!emu) return 0;

    this.ignoreWrites = true;
    const encoder = new TextEncoder();
    let count = 0;

    try {
      for (const root of SYNC_ROOTS) {
        const nodes = this.vfs.walk(root);
        for (const node of nodes) {
          if (node.type === 'directory') {
            ensureGuestDir(emu, node.path);
            continue;
          }
          const content = node.content ?? '';
          if (content.startsWith('data:image/')) continue;
          const parentDir = node.path.slice(0, node.path.lastIndexOf('/')) || '/';
          ensureGuestDir(emu, parentDir);
          try {
            await emu.create_file(node.path, encoder.encode(content));
            this.syncedPaths.add(node.path);
            count += 1;
          } catch {
            // Skip files if parent 9p creation isn't supported yet
          }
        }
      }
      this.setState({ syncedFileCount: count });
      if (!silent) {
        this.onNotify(
          'Synced to Linux 9P',
          `Pushed ${count} files to host9p (/mnt/home/user/...).`,
          'success',
        );
      }
    } finally {
      this.ignoreWrites = false;
    }
    return count;
  }

  async pullGuestToVfs(): Promise<number> {
    const emu = this.emulator;
    if (!emu) return 0;

    const decoder = new TextDecoder();
    let count = 0;

    for (const guestPath of this.syncedPaths) {
      if (!guestPath.startsWith('/home/user/')) continue;
      try {
        const data = await emu.read_file(guestPath);
        const text = decoder.decode(data);
        const existing = this.vfs.stat(guestPath);
        if (!existing || existing.content !== text) {
          await this.vfs.writeFile(guestPath, text);
          count += 1;
        }
      } catch {
        // Ignore deleted or unreadable files
      }
    }

    this.onNotify(
      count > 0 ? 'Pulled from Linux' : 'Everything up to date',
      count > 0
        ? `Updated ${count} file${count === 1 ? '' : 's'} in AKOS VFS.`
        : 'No changed files detected in synced 9P paths.',
      count > 0 ? 'success' : 'info',
    );
    return count;
  }

  isRunning(): boolean {
    return this.state.status === 'running' || this.state.status === 'booting';
  }
}
