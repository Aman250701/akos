import { APP_MANIFESTS, APP_MAP, getAppManifest, resolveAppForFile } from './appRegistry';
import { TypedEventBus } from './eventBus';
import { getDockSafeBottom, getTopBarHeight } from './layout';
import { LinuxVmManager } from './linuxVm';
import { unmountLocalFolder } from './localMount';
import { ProcessManager } from './processManager';
import { clearAllRevisions } from './revisions';
import { clearOpfsVmState } from './vmOpfs';
import { applyThemeToDocument, DEFAULT_SETTINGS, mergeSettingsPatch } from './theme';
import { computeTiledLayout } from './tiling';
import type {
  AppId,
  AppLaunchArgs,
  BootLogLine,
  KernelEventMap,
  NotificationItem,
  NotificationLevel,
  OsSettings,
  SnapZone,
  WindowBounds,
  WindowState,
} from './types';
import { TRASH_DIR, VirtualFileSystem, basename, dirname, downloadBlob, joinPath } from './vfs';

const SETTINGS_PATH = '/etc/akos/settings.json';
const SESSION_PATH = '/etc/akos/session.json';
const RECENT_APPS_KEY = 'akos_recent_apps_v1';
const BOOT_HOLD_MS = 18000;

interface SavedWindowRecord {
  appId: AppId;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  state: WindowState['state'];
  snapZone: SnapZone;
  prevBounds: WindowBounds | null;
  workspace?: number;
  launchArgs?: AppLaunchArgs;
  active?: boolean;
}

interface SavedSession {
  activeWorkspace?: number;
  windows: SavedWindowRecord[];
}

export interface VfsClipboard {
  mode: 'copy' | 'cut';
  paths: string[];
}

export type UndoEntry =
  | { kind: 'rename'; from: string; to: string; label: string }
  | { kind: 'trash'; trashPath: string; originalPath: string; label: string };

export interface KernelState {
  booted: boolean;
  bootLogs: BootLogLine[];
  settings: OsSettings;
  windows: WindowState[];
  activeWindowId: string | null;
  activeWorkspace: number;
  notifications: NotificationItem[];
  notificationHistory: NotificationItem[];
  clipboard: VfsClipboard | null;
  undoCount: number;
  vfsVersion: number;
  processCount: number;
  bootTime: number;
}

type Subscriber = () => void;

export class AkosKernel {
  readonly bus = new TypedEventBus<KernelEventMap>();
  readonly vfs = new VirtualFileSystem(this.bus);
  readonly procs = new ProcessManager(this.bus);
  readonly linux: LinuxVmManager;

  private subscribers = new Set<Subscriber>();
  private procSubscribers = new Set<Subscriber>();
  private procVersion = 0;
  private zCounter = 10;
  private winCounter = 1;
  private sessionSaveTimer: number | null = null;
  private toastTimers = new Map<string, number>();
  private bootStarted = false;
  private undoStack: UndoEntry[] = [];
  private showDesktopSavedIds: string[] = [];
  private closeGuards = new Map<string, () => boolean>();

  private state: KernelState = {
    booted: false,
    bootLogs: [],
    settings: { ...DEFAULT_SETTINGS },
    windows: [],
    activeWindowId: null,
    activeWorkspace: 0,
    notifications: [],
    notificationHistory: [],
    clipboard: null,
    undoCount: 0,
    vfsVersion: 0,
    processCount: 4,
    bootTime: Date.now(),
  };

  constructor() {
    this.linux = new LinuxVmManager(this.vfs, this.procs, this.bus, (title, body, level) => {
      this.notify(title, body, level, 'terminal');
    });
    this.state.processCount = this.procs.size();
    this.bus.on('vfs:change', () => {
      this.setState({ vfsVersion: this.state.vfsVersion + 1 });
    });
    this.bus.on('proc:change', () => {
      this.procVersion += 1;
      for (const cb of this.procSubscribers) cb();
      const nextCount = this.procs.size();
      if (nextCount !== this.state.processCount) {
        this.setState({ processCount: nextCount });
      }
    });
  }

  subscribeProc = (cb: Subscriber): (() => void) => {
    this.procSubscribers.add(cb);
    return () => {
      this.procSubscribers.delete(cb);
    };
  };

  getProcVersion = (): number => this.procVersion;

  subscribe = (cb: Subscriber): (() => void) => {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  };

  getSnapshot = (): KernelState => this.state;

  private setState(partial: Partial<KernelState>): void {
    this.state = { ...this.state, ...partial };
    for (const cb of this.subscribers) cb();
    if (
      this.state.booted &&
      this.state.settings.restoreSession &&
      ('windows' in partial || 'activeWindowId' in partial)
    ) {
      this.scheduleSessionSave();
    }
  }

  private scheduleSessionSave(): void {
    if (this.sessionSaveTimer !== null) window.clearTimeout(this.sessionSaveTimer);
    this.sessionSaveTimer = window.setTimeout(() => {
      this.sessionSaveTimer = null;
      const session: SavedSession = {
        activeWorkspace: this.state.activeWorkspace,
        windows: [...this.state.windows]
          .sort((a, b) => a.zIndex - b.zIndex)
          .map((w) => ({
            appId: w.appId,
            title: w.title,
            x: w.x,
            y: w.y,
            width: w.width,
            height: w.height,
            state: w.state,
            snapZone: w.snapZone,
            prevBounds: w.prevBounds,
            workspace: w.workspace,
            launchArgs: w.launchArgs,
            active: w.id === this.state.activeWindowId,
          })),
      };
      void this.vfs.writeFile(SESSION_PATH, JSON.stringify(session, null, 2) + '\n', {
        silent: true,
      });
    }, 260);
  }

  private restoreSessionWindows(): boolean {
    if (!this.state.settings.restoreSession || !this.vfs.exists(SESSION_PATH)) {
      return false;
    }
    try {
      const parsed = JSON.parse(this.vfs.readFile(SESSION_PATH)) as SavedSession;
      if (!parsed || !Array.isArray(parsed.windows)) return false;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const topH = getTopBarHeight(vw);
      const dockH = getDockSafeBottom(vw);
      const restored: WindowState[] = [];
      let nextActive: string | null = null;

      for (const rec of parsed.windows) {
        const manifest = APP_MAP[rec.appId];
        if (!manifest) continue;
        const width = Math.max(manifest.minSize.width, Math.min(vw, rec.width || manifest.defaultSize.width));
        const height = Math.max(
          manifest.minSize.height,
          Math.min(vh - topH - dockH, rec.height || manifest.defaultSize.height),
        );
        const x = Math.max(-width + 120, Math.min(vw - 120, rec.x));
        const y = Math.max(topH, Math.min(vh - dockH - 40, rec.y));
        const windowId = `win-${this.winCounter++}`;
        const proc = this.procs.spawn({
          appId: rec.appId,
          name: manifest.shortName.toLowerCase(),
          command: `/apps/${rec.appId}${rec.launchArgs?.filePath ? ` "${rec.launchArgs.filePath}"` : ''}`,
          user: this.state.settings.username,
          windowId,
        });
        if (rec.state === 'minimized') {
          this.procs.setStatus(proc.pid, 'sleeping');
        }
        restored.push({
          id: windowId,
          appId: rec.appId,
          pid: proc.pid,
          title: rec.title || manifest.name,
          x,
          y,
          width,
          height,
          minWidth: manifest.minSize.width,
          minHeight: manifest.minSize.height,
          zIndex: ++this.zCounter,
          state: rec.state ?? 'normal',
          snapZone: rec.snapZone ?? null,
          prevBounds: rec.prevBounds ?? null,
          workspace: typeof rec.workspace === 'number' ? Math.max(0, Math.min(2, rec.workspace)) : 0,
          launchArgs: rec.launchArgs,
        });
        if (rec.active && rec.state !== 'minimized') nextActive = windowId;
      }

      if (!nextActive) {
        nextActive =
          [...restored]
            .filter((w) => w.state !== 'minimized')
            .sort((a, b) => b.zIndex - a.zIndex)[0]?.id ?? null;
      }

      const restoredWs =
        typeof parsed.activeWorkspace === 'number'
          ? Math.max(0, Math.min(2, parsed.activeWorkspace))
          : 0;
      this.setState({ windows: restored, activeWindowId: nextActive, activeWorkspace: restoredWs });
      return true;
    } catch {
      return false;
    }
  }

  private pushBootLog(tag: string, message: string, status: 'ok' | 'info' = 'ok'): void {
    const elapsed = ((Date.now() - this.state.bootTime) / 1000).toFixed(3).padStart(6, '0');
    this.setState({
      bootLogs: [...this.state.bootLogs, { ts: elapsed, tag, message, status }],
    });
  }

  async boot(): Promise<void> {
    if (this.bootStarted) return;
    this.bootStarted = true;
    this.setState({ booted: false, bootLogs: [], bootTime: Date.now() });

    this.pushBootLog('kernel', 'AKOS v0.1.0 (web-x86_64) initializing microkernel...', 'info');
    await this.delay(140);

    await this.vfs.init();
    this.pushBootLog('vfs', `Mounted / via ${this.vfs.getDriverName()}`, 'ok');
    await this.delay(140);

    let loadedSettings: OsSettings = { ...DEFAULT_SETTINGS };
    try {
      if (this.vfs.exists(SETTINGS_PATH)) {
        const parsed = JSON.parse(this.vfs.readFile(SETTINGS_PATH)) as Partial<OsSettings>;
        loadedSettings = { ...DEFAULT_SETTINGS, ...parsed };
      } else {
        await this.vfs.writeFile(SETTINGS_PATH, JSON.stringify(loadedSettings, null, 2) + '\n', {
          silent: true,
        });
      }
    } catch {
      loadedSettings = { ...DEFAULT_SETTINGS };
    }
    applyThemeToDocument(loadedSettings);
    this.setState({ settings: loadedSettings });
    this.pushBootLog('prefs', `Loaded profile ${loadedSettings.username}@${loadedSettings.hostname}`, 'ok');
    await this.delay(130);

    this.pushBootLog('ipc', 'Typed event bus ready (akos-ipcd pid 4)', 'ok');
    await this.delay(120);

    this.pushBootLog('apps', `Registered ${APP_MANIFESTS.length} built-in desktop applications`, 'ok');
    await this.delay(120);

    const coi = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
    this.pushBootLog(
      'linux',
      loadedSettings.autoBootLinux
        ? `Auto-booting Alpine 3.25 in background (${coi ? 'COOP/COEP active' : 'single-thread'})`
        : 'Background Linux auto-boot disabled in Settings',
      'info',
    );

    if (loadedSettings.autoBootLinux) {
      void this.linux.start();
    }

    this.pushBootLog('wm', 'Desktop compositor started — welcome to AKOS', 'ok');

    if (loadedSettings.bootAnimation) {
      // Single continuous boot clock anchored to bootTime so UI bar and hold match exactly.
      while (!this.state.booted) {
        const elapsed = Date.now() - this.state.bootTime;
        const vmState = this.linux.getSnapshot();
        if (elapsed >= BOOT_HOLD_MS) break;
        if (loadedSettings.autoBootLinux && vmState.shellReady) break;
        if (!loadedSettings.autoBootLinux && elapsed >= 1100) break;
        await this.delay(150);
      }
    }
    this.finishBoot();
  }

  finishBoot = (): void => {
    if (this.state.booted) return;
    this.setState({ booted: true });
    if (this.state.windows.length === 0) {
      const restored = this.restoreSessionWindows();
      if (!restored) {
        // Launch Welcome in Editor on fresh first boot for immediate discovery
        this.openApp('editor', { filePath: '/home/user/Desktop/Welcome.md' });
      }
    }
  };

  replayBoot = (): void => {
    this.bootStarted = false;
    void this.boot();
  };

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  openApp = (appId: AppId, launchArgs?: AppLaunchArgs): WindowState => {
    const manifest = getAppManifest(appId);
    this.recordRecentApp(appId);

    if (manifest.singleton) {
      const existing = this.state.windows.find((w) => w.appId === appId);
      if (existing) {
        this.focusWindow(existing.id);
        if (launchArgs) {
          this.setState({
            windows: this.state.windows.map((w) =>
              w.id === existing.id ? { ...w, launchArgs } : w,
            ),
          });
        }
        return existing;
      }
    }

    const vw = window.innerWidth;
    const topH = getTopBarHeight(vw);
    const dockH = getDockSafeBottom(vw);
    const vh = Math.max(420, window.innerHeight - topH - dockH);
    const width = Math.min(manifest.defaultSize.width, Math.max(manifest.minSize.width, vw - 64));
    const height = Math.min(manifest.defaultSize.height, Math.max(manifest.minSize.height, vh - 32));
    const cascade = (this.state.windows.length % 7) * 28;
    const iconMargin = vw >= 900 ? 116 : 16;
    const x = Math.max(
      iconMargin,
      Math.min(vw - width - 16, Math.round((vw - width) / 2 + 28 + cascade)),
    );
    const y = Math.max(
      topH + 12,
      Math.min(
        window.innerHeight - dockH - height - 8,
        Math.round(topH + (vh - height) / 2 - 12 + cascade),
      ),
    );

    const windowId = `win-${this.winCounter++}`;
    const title = launchArgs?.filePath
      ? `${basename(launchArgs.filePath)} — ${manifest.name}`
      : manifest.name;

    const proc = this.procs.spawn({
      appId,
      name: manifest.shortName.toLowerCase(),
      command: `/apps/${appId}${launchArgs?.filePath ? ` "${launchArgs.filePath}"` : ''}`,
      user: this.state.settings.username,
      windowId,
    });

    const win: WindowState = {
      id: windowId,
      appId,
      pid: proc.pid,
      title,
      x,
      y,
      width,
      height,
      minWidth: manifest.minSize.width,
      minHeight: manifest.minSize.height,
      zIndex: ++this.zCounter,
      state: 'normal',
      snapZone: null,
      prevBounds: null,
      workspace: this.state.activeWorkspace,
      launchArgs,
    };

    this.setState({
      windows: [...this.state.windows, win],
      activeWindowId: windowId,
    });
    if (this.isWorkspaceTiled(this.state.activeWorkspace)) {
      this.applyTilingLayout(this.state.activeWorkspace);
    }
    return this.state.windows.find((w) => w.id === windowId) ?? win;
  };

  openPath = (path: string): void => {
    const node = this.vfs.stat(path);
    if (!node) {
      this.notify('File not found', `Could not locate ${path}`, 'warning');
      return;
    }
    if (node.type === 'directory') {
      this.openApp('explorer', { cwd: node.path });
      return;
    }
    const appId = resolveAppForFile(node.path);
    this.openApp(appId, { filePath: node.path });
  };

  setWindowTitle = (windowId: string, title: string): void => {
    const existing = this.state.windows.find((w) => w.id === windowId);
    if (!existing || existing.title === title) return;
    this.setState({
      windows: this.state.windows.map((w) => (w.id === windowId ? { ...w, title } : w)),
    });
  };

  focusWindow = (windowId: string): void => {
    const win = this.state.windows.find((w) => w.id === windowId);
    if (!win) return;
    const wasMinimized = win.state === 'minimized';
    const nextZ = ++this.zCounter;
    this.procs.setStatus(win.pid, 'running');
    this.setState({
      activeWindowId: windowId,
      activeWorkspace: win.workspace,
      windows: this.state.windows.map((w) =>
        w.id === windowId
          ? { ...w, zIndex: nextZ, state: w.state === 'minimized' ? 'normal' : w.state }
          : w,
      ),
    });
    if (wasMinimized && this.isWorkspaceTiled(win.workspace)) {
      this.applyTilingLayout(win.workspace);
    }
  };

  switchWorkspace = (workspace: number): void => {
    const clamped = Math.max(0, Math.min(2, workspace));
    if (clamped === this.state.activeWorkspace) return;
    const topWin = [...this.state.windows]
      .filter((w) => w.workspace === clamped && w.state !== 'minimized')
      .sort((a, b) => b.zIndex - a.zIndex)[0];
    this.setState({
      activeWorkspace: clamped,
      activeWindowId: topWin?.id ?? null,
    });
  };

  moveWindowToWorkspace = (windowId: string, workspace: number): void => {
    const win = this.state.windows.find((w) => w.id === windowId);
    const prevWs = win?.workspace;
    const clamped = Math.max(0, Math.min(2, workspace));
    this.setState({
      windows: this.state.windows.map((w) =>
        w.id === windowId ? { ...w, workspace: clamped } : w,
      ),
    });
    if (prevWs !== undefined && this.isWorkspaceTiled(prevWs)) this.applyTilingLayout(prevWs);
    if (this.isWorkspaceTiled(clamped)) this.applyTilingLayout(clamped);
  };

  isWorkspaceTiled = (workspace = this.state.activeWorkspace): boolean => {
    return (this.state.settings.tiledWorkspaces ?? []).includes(workspace);
  };

  toggleWorkspaceTiling = (workspace = this.state.activeWorkspace): void => {
    const current = this.state.settings.tiledWorkspaces ?? [];
    const enabling = !current.includes(workspace);
    const next = enabling ? [...current, workspace] : current.filter((w) => w !== workspace);
    void this.updateSettings({ tiledWorkspaces: next });
    if (enabling) {
      this.applyTilingLayout(workspace);
      this.notify('Auto-Tile enabled', `Workspace ${workspace + 1} windows are now tiled cleanly.`, 'info');
    } else {
      this.notify('Floating mode', `Workspace ${workspace + 1} returned to free window layout.`, 'info');
    }
  };

  applyTilingLayout = (workspace = this.state.activeWorkspace): void => {
    if (typeof window === 'undefined') return;
    const vw = window.innerWidth;
    if (vw < 768) return;
    const topH = getTopBarHeight(vw);
    const dockH = getDockSafeBottom(vw);
    const vh = Math.max(320, window.innerHeight - topH - dockH);
    const targets = this.state.windows.filter(
      (w) => w.workspace === workspace && w.state === 'normal',
    );
    if (targets.length === 0) return;
    const rects = computeTiledLayout(targets.length, { left: 0, top: topH, width: vw, height: vh }, 8);
    const byId = new Map<string, WindowBounds>();
    targets.forEach((w, idx) => byId.set(w.id, rects[idx]));
    this.setState({
      windows: this.state.windows.map((w) => {
        const b = byId.get(w.id);
        return b ? { ...w, ...b, snapZone: null } : w;
      }),
    });
  };

  cycleFocus = (): void => {
    if (this.state.windows.length === 0) return;
    const sorted = [...this.state.windows].sort((a, b) => a.zIndex - b.zIndex);
    const currentIdx = sorted.findIndex((w) => w.id === this.state.activeWindowId);
    const next = sorted[(currentIdx + 1) % sorted.length];
    if (next) this.focusWindow(next.id);
  };

  registerCloseGuard = (windowId: string, guard: () => boolean): (() => void) => {
    this.closeGuards.set(windowId, guard);
    return () => {
      if (this.closeGuards.get(windowId) === guard) {
        this.closeGuards.delete(windowId);
      }
    };
  };

  requestCloseWindow = (windowId: string): void => {
    const guard = this.closeGuards.get(windowId);
    if (guard && guard() === false) {
      this.focusWindow(windowId);
      return;
    }
    this.closeWindow(windowId);
  };

  closeWindow = (windowId: string): void => {
    const win = this.state.windows.find((w) => w.id === windowId);
    if (!win) return;
    this.closeGuards.delete(windowId);
    this.procs.terminate(win.pid);
    const remaining = this.state.windows.filter((w) => w.id !== windowId);
    const nextActive =
      remaining.length === 0
        ? null
        : [...remaining]
            .filter((w) => w.workspace === this.state.activeWorkspace && w.state !== 'minimized')
            .sort((a, b) => b.zIndex - a.zIndex)[0]?.id ?? null;
    this.setState({
      windows: remaining,
      activeWindowId: nextActive,
    });
    if (this.isWorkspaceTiled(win.workspace)) {
      this.applyTilingLayout(win.workspace);
    }
  };

  killPid = (pid: number): boolean => {
    if (this.linux.getSnapshot().pid === pid) {
      void this.linux.stop();
      this.notify('Linux VM stopped', `Terminated v86-linux (PID ${pid}).`, 'info', 'terminal');
      return true;
    }
    const win = this.state.windows.find((w) => w.pid === pid);
    if (win) {
      this.closeWindow(win.id);
      return true;
    }
    return this.procs.terminate(pid);
  };

  minimizeWindow = (windowId: string): void => {
    const win = this.state.windows.find((w) => w.id === windowId);
    if (!win) return;
    this.procs.setStatus(win.pid, 'sleeping');
    const updated = this.state.windows.map((w) =>
      w.id === windowId ? { ...w, state: 'minimized' as const } : w,
    );
    const nextActive =
      updated
        .filter((w) => w.workspace === this.state.activeWorkspace && w.state !== 'minimized')
        .sort((a, b) => b.zIndex - a.zIndex)[0]?.id ?? null;
    this.setState({
      windows: updated,
      activeWindowId: nextActive,
    });
    if (this.isWorkspaceTiled(win.workspace)) {
      this.applyTilingLayout(win.workspace);
    }
  };

  toggleMaximizeWindow = (windowId: string): void => {
    const win = this.state.windows.find((w) => w.id === windowId);
    if (!win) return;
    if (win.state === 'maximized') {
      const restore = win.prevBounds ?? {
        x: Math.max(24, win.x),
        y: Math.max(24, win.y),
        width: getAppManifest(win.appId).defaultSize.width,
        height: getAppManifest(win.appId).defaultSize.height,
      };
      this.setState({
        activeWindowId: windowId,
        windows: this.state.windows.map((w) =>
          w.id === windowId
            ? {
                ...w,
                ...restore,
                state: 'normal',
                snapZone: null,
                prevBounds: null,
                zIndex: ++this.zCounter,
              }
            : w,
        ),
      });
    } else {
      const prev: WindowBounds = {
        x: win.x,
        y: win.y,
        width: win.width,
        height: win.height,
      };
      this.setState({
        activeWindowId: windowId,
        windows: this.state.windows.map((w) =>
          w.id === windowId
            ? {
                ...w,
                state: 'maximized',
                snapZone: 'top',
                prevBounds: win.prevBounds ?? prev,
                zIndex: ++this.zCounter,
              }
            : w,
        ),
      });
    }
  };

  snapWindow = (windowId: string, zone: SnapZone): void => {
    const win = this.state.windows.find((w) => w.id === windowId);
    if (!win || !zone) return;
    if (zone === 'top') {
      if (win.state !== 'maximized') this.toggleMaximizeWindow(windowId);
      return;
    }
    const vw = window.innerWidth;
    const topH = getTopBarHeight(vw);
    const dockH = getDockSafeBottom(vw);
    const vh = Math.max(400, window.innerHeight - topH - dockH);
    const pad = 8;
    const halfW = Math.floor((vw - pad * 3) / 2);
    const halfH = Math.floor((vh - pad * 3) / 2);
    const thirdW = Math.floor((vw - pad * 4) / 3);
    const fullH = vh - pad * 2;
    const targets: Record<Exclude<SnapZone, null | 'top'>, WindowBounds> = {
      left: { x: pad, y: topH + pad, width: halfW, height: fullH },
      right: { x: pad * 2 + halfW, y: topH + pad, width: halfW, height: fullH },
      'top-left': { x: pad, y: topH + pad, width: halfW, height: halfH },
      'top-right': { x: pad * 2 + halfW, y: topH + pad, width: halfW, height: halfH },
      'bottom-left': { x: pad, y: topH + pad * 2 + halfH, width: halfW, height: halfH },
      'bottom-right': { x: pad * 2 + halfW, y: topH + pad * 2 + halfH, width: halfW, height: halfH },
      'left-third': { x: pad, y: topH + pad, width: thirdW, height: fullH },
      'center-third': { x: pad * 2 + thirdW, y: topH + pad, width: thirdW, height: fullH },
      'right-third': { x: pad * 3 + thirdW * 2, y: topH + pad, width: thirdW, height: fullH },
    };
    const target: WindowBounds = targets[zone];
    this.setState({
      activeWindowId: windowId,
      windows: this.state.windows.map((w) =>
        w.id === windowId
          ? {
              ...w,
              ...target,
              state: 'normal',
              snapZone: zone,
              prevBounds: w.prevBounds ?? {
                x: w.x,
                y: w.y,
                width: w.width,
                height: w.height,
              },
              zIndex: ++this.zCounter,
            }
          : w,
      ),
    });
  };

  togglePinWindow = (windowId: string): void => {
    this.setState({
      windows: this.state.windows.map((w) =>
        w.id === windowId ? { ...w, pinned: !w.pinned, zIndex: ++this.zCounter } : w,
      ),
    });
  };

  toggleShowDesktop = (): void => {
    const ws = this.state.activeWorkspace;
    const visible = this.state.windows.filter((w) => w.workspace === ws && w.state !== 'minimized');
    if (visible.length > 0) {
      this.showDesktopSavedIds = visible.map((w) => w.id);
      for (const w of visible) this.procs.setStatus(w.pid, 'sleeping');
      this.setState({
        activeWindowId: null,
        windows: this.state.windows.map((w) =>
          this.showDesktopSavedIds.includes(w.id) ? { ...w, state: 'minimized' as const } : w,
        ),
      });
      return;
    }
    if (this.showDesktopSavedIds.length > 0) {
      const toRestore = new Set(this.showDesktopSavedIds);
      this.showDesktopSavedIds = [];
      for (const w of this.state.windows) {
        if (toRestore.has(w.id)) this.procs.setStatus(w.pid, 'running');
      }
      const nextActive =
        this.state.windows
          .filter((w) => toRestore.has(w.id))
          .sort((a, b) => b.zIndex - a.zIndex)[0]?.id ?? null;
      this.setState({
        activeWindowId: nextActive,
        windows: this.state.windows.map((w) =>
          toRestore.has(w.id) ? { ...w, state: 'normal' as const } : w,
        ),
      });
    }
  };

  updateWindowBounds = (windowId: string, bounds: Partial<WindowBounds>): void => {
    this.setState({
      windows: this.state.windows.map((w) =>
        w.id === windowId
          ? {
              ...w,
              ...bounds,
              state: 'normal',
              snapZone: null,
            }
          : w,
      ),
    });
  };

  clampWindowsToViewport = (): void => {
    if (typeof window === 'undefined') return;
    const vw = window.innerWidth;
    const topH = getTopBarHeight(vw);
    const dockH = getDockSafeBottom(vw);
    const maxH = Math.max(240, window.innerHeight - topH - dockH - 8);
    let changed = false;
    const next = this.state.windows.map((w) => {
      if (w.state !== 'normal') return w;
      const width = Math.min(w.width, Math.max(280, vw - 16));
      const height = Math.min(w.height, maxH);
      const x = Math.max(8, Math.min(Math.max(8, vw - width - 8), w.x));
      const y = Math.max(topH + 4, Math.min(Math.max(topH + 4, window.innerHeight - dockH - height - 4), w.y));
      if (width !== w.width || height !== w.height || x !== w.x || y !== w.y) {
        changed = true;
        return { ...w, x, y, width, height };
      }
      return w;
    });
    if (changed) this.setState({ windows: next });
    if (this.isWorkspaceTiled(this.state.activeWorkspace)) {
      this.applyTilingLayout(this.state.activeWorkspace);
    }
  };

  updateSettings = async (patch: Partial<OsSettings>): Promise<void> => {
    const next: OsSettings = mergeSettingsPatch(this.state.settings, patch);
    applyThemeToDocument(next);
    this.setState({ settings: next });
    this.bus.emit('settings:change', { settings: next });
    await this.vfs.writeFile(SETTINGS_PATH, JSON.stringify(next, null, 2) + '\n', {
      silent: true,
    });
  };

  notify = (
    title: string,
    body: string,
    level: NotificationLevel = 'info',
    appId?: AppId,
  ): void => {
    const now = Date.now();
    // Collapse duplicate active toast (same title, body, and level) instead of flooding the screen
    const existing = this.state.notifications.find(
      (n) => n.title === title && n.body === body && n.level === level,
    );
    if (existing) {
      const updated: NotificationItem = { ...existing, createdAt: now };
      const prevTimer = this.toastTimers.get(existing.id);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);
      this.setState({
        notifications: [updated, ...this.state.notifications.filter((n) => n.id !== existing.id)],
      });
      const timerId = window.setTimeout(() => {
        this.toastTimers.delete(existing.id);
        this.dismissNotification(existing.id);
      }, 4500);
      this.toastTimers.set(existing.id, timerId);
      return;
    }

    const item: NotificationItem = {
      id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      body,
      level,
      createdAt: now,
      appId,
    };
    const suppressToast = Boolean(this.state.settings.doNotDisturb) && level !== 'error';
    const nextHistory = [
      item,
      ...this.state.notificationHistory.filter(
        (n) => !(n.title === title && n.body === body && n.level === level && now - n.createdAt < 4000),
      ),
    ].slice(0, 30);

    this.setState({
      notifications: suppressToast
        ? this.state.notifications
        : [item, ...this.state.notifications].slice(0, 4),
      notificationHistory: nextHistory,
    });
    this.bus.emit('notification:push', item);
    if (!suppressToast) {
      const timerId = window.setTimeout(() => {
        this.toastTimers.delete(item.id);
        this.dismissNotification(item.id);
      }, 4500);
      this.toastTimers.set(item.id, timerId);
    }
  };

  dismissNotification = (id: string): void => {
    const timer = this.toastTimers.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.toastTimers.delete(id);
    }
    this.setState({
      notifications: this.state.notifications.filter((n) => n.id !== id),
    });
  };

  removeHistoryNotification = (id: string): void => {
    this.setState({
      notificationHistory: this.state.notificationHistory.filter((n) => n.id !== id),
    });
  };

  clearNotificationHistory = (): void => {
    this.setState({ notificationHistory: [] });
  };

  setClipboard = (mode: 'copy' | 'cut', paths: string[]): void => {
    const clean = [...new Set(paths.filter(Boolean))];
    if (clean.length === 0) return;
    this.setState({ clipboard: { mode, paths: clean } });
    this.notify(
      mode === 'copy' ? 'Copied' : 'Cut',
      `${clean.length} item${clean.length === 1 ? '' : 's'} ready to paste.`,
      'info',
      'explorer',
    );
  };

  clearClipboard = (): void => {
    this.setState({ clipboard: null });
  };

  pasteClipboard = async (targetDir: string): Promise<number> => {
    const clip = this.state.clipboard;
    if (!clip || clip.paths.length === 0) return 0;
    let count = 0;
    let skipped = 0;
    let lastError: string | null = null;

    for (const src of clip.paths) {
      if (!this.vfs.exists(src)) {
        skipped += 1;
        continue;
      }
      const name = basename(src);
      let dest = joinPath(targetDir, name);

      try {
        if (clip.mode === 'copy') {
          if (dest.startsWith(`${src}/`) && this.vfs.stat(src)?.type === 'directory') {
            skipped += 1;
            lastError = 'Cannot copy a folder into itself.';
            continue;
          }
          if (this.vfs.exists(dest) || src === dest) {
            let i = 1;
            do {
              dest = joinPath(targetDir, i === 1 ? `copy-${name}` : `copy-${i}-${name}`);
              i += 1;
            } while (this.vfs.exists(dest));
          }
          await this.vfs.copy(src, dest);
          count += 1;
        } else {
          if (dirname(src) === targetDir || src === targetDir || dest.startsWith(`${src}/`)) {
            skipped += 1;
            if (src === targetDir || dest.startsWith(`${src}/`)) {
              lastError = 'Cannot move a folder into itself.';
            }
            continue;
          }
          if (this.vfs.exists(dest)) {
            dest = joinPath(targetDir, `moved-${Date.now().toString().slice(-4)}-${name}`);
          }
          await this.vfs.rename(src, dest);
          this.pushUndo({ kind: 'rename', from: src, to: dest, label: name });
          count += 1;
        }
      } catch (err) {
        skipped += 1;
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (clip.mode === 'cut' && count > 0) {
      this.setState({ clipboard: null });
    }
    if (count > 0) {
      this.notify(
        'Pasted',
        `${clip.mode === 'copy' ? 'Copied' : 'Moved'} ${count} item${count === 1 ? '' : 's'} into ${targetDir}.${skipped > 0 ? ` (${skipped} skipped)` : ''}`,
        skipped > 0 ? 'warning' : 'success',
        'explorer',
      );
    } else if (lastError) {
      this.notify('Paste failed', lastError, 'error', 'explorer');
    }
    return count;
  };

  pushUndo = (entry: UndoEntry): void => {
    this.undoStack = [...this.undoStack.slice(-29), entry];
    this.setState({ undoCount: this.undoStack.length });
  };

  undoLastFileOp = async (): Promise<boolean> => {
    const last = this.undoStack.pop();
    this.setState({ undoCount: this.undoStack.length });
    if (!last) {
      this.notify('Nothing to undo', 'No recent file move, rename, or trash action.', 'info', 'explorer');
      return false;
    }
    try {
      if (last.kind === 'trash') {
        if (!this.vfs.exists(last.trashPath)) {
          this.notify('Cannot undo', `${last.label} is no longer in Recycle Bin.`, 'warning', 'explorer');
          return false;
        }
        const restored = await this.vfs.restoreFromTrash(last.trashPath);
        this.notify('Undone', `Restored ${basename(restored.path)}`, 'success', 'explorer');
        return true;
      }
      if (!this.vfs.exists(last.to)) {
        this.notify('Cannot undo', `${last.label} was moved or removed.`, 'warning', 'explorer');
        return false;
      }
      await this.vfs.rename(last.to, last.from);
      this.notify('Undone', `Reverted ${last.label}`, 'success', 'explorer');
      return true;
    } catch (err) {
      this.notify('Undo failed', err instanceof Error ? err.message : String(err), 'error', 'explorer');
      return false;
    }
  };

  movePathsToDir = async (paths: string[], targetDir: string): Promise<number> => {
    if (paths.length === 0 || targetDir === TRASH_DIR) {
      if (targetDir === TRASH_DIR) {
        let trashed = 0;
        for (const p of paths) {
          if (p.startsWith('/home/user/') && p !== TRASH_DIR && !p.startsWith(`${TRASH_DIR}/`)) {
            const moved = await this.vfs.moveToTrash(p);
            this.pushUndo({ kind: 'trash', trashPath: moved.path, originalPath: p, label: basename(p) });
            trashed += 1;
          }
        }
        if (trashed > 0) {
          this.notify('Moved to Recycle Bin', `Moved ${trashed} item${trashed === 1 ? '' : 's'}. Press Ctrl+Z to undo.`, 'info', 'explorer');
        }
        return trashed;
      }
      return 0;
    }
    let moved = 0;
    let lastError: string | null = null;
    for (const src of paths) {
      if (!this.vfs.exists(src)) continue;
      if (dirname(src) === targetDir) continue;
      if (src === targetDir || targetDir.startsWith(`${src}/`)) {
        lastError = `Cannot move ${basename(src)} into itself.`;
        continue;
      }
      const dest = joinPath(targetDir, basename(src));
      try {
        const res = await this.vfs.rename(src, dest);
        this.pushUndo({ kind: 'rename', from: src, to: res.path, label: basename(src) });
        moved += 1;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    if (moved > 0) {
      this.notify(
        'Moved',
        `Moved ${moved} item${moved === 1 ? '' : 's'} to ${targetDir}. Press Ctrl+Z to undo.`,
        lastError ? 'warning' : 'success',
        'explorer',
      );
    } else if (lastError) {
      this.notify('Move failed', lastError, 'error', 'explorer');
    }
    return moved;
  };

  getDesktopShortcuts = (): AppId[] => {
    if (Array.isArray(this.state.settings.desktopShortcuts)) {
      return this.state.settings.desktopShortcuts;
    }
    return APP_MANIFESTS.filter((m) => m.desktopIcon).map((m) => m.id);
  };

  addDesktopShortcut = async (appId: AppId, pos?: { x: number; y: number }): Promise<void> => {
    const current = this.getDesktopShortcuts();
    if (!current.includes(appId)) {
      await this.updateSettings({ desktopShortcuts: [...current, appId] });
    }
    if (pos) {
      const layoutPath = '/etc/akos/desktop-layout.json';
      let layout: Record<string, { x: number; y: number }> = {};
      try {
        if (this.vfs.exists(layoutPath)) {
          layout = JSON.parse(this.vfs.readFile(layoutPath)) as Record<string, { x: number; y: number }>;
        }
      } catch {
        layout = {};
      }
      const maxX = Math.max(18, window.innerWidth - 100);
      const maxY = Math.max(50, window.innerHeight - 174);
      layout[`app:${appId}`] = {
        x: Math.round(Math.max(8, Math.min(maxX, pos.x)) / 8) * 8,
        y: Math.round(Math.max(40, Math.min(maxY, pos.y)) / 8) * 8,
      };
      await this.vfs.writeFile(layoutPath, JSON.stringify(layout, null, 2) + '\n');
    }
    const manifest = getAppManifest(appId);
    this.notify(
      current.includes(appId) ? 'Shortcut moved' : 'Shortcut created',
      `${manifest.name} is on your Desktop.`,
      'success',
      appId,
    );
  };

  removeDesktopShortcut = async (appId: AppId): Promise<void> => {
    const current = this.getDesktopShortcuts();
    if (!current.includes(appId)) return;
    await this.updateSettings({ desktopShortcuts: current.filter((id) => id !== appId) });
    this.notify('Shortcut removed', `Removed ${getAppManifest(appId).name} from Desktop.`, 'info');
  };

  getPinnedDockApps = (): AppId[] => {
    if (Array.isArray(this.state.settings.pinnedApps)) {
      return this.state.settings.pinnedApps.filter((id) => Boolean(APP_MAP[id]));
    }
    return APP_MANIFESTS.filter((m) => m.pinnedToDock).map((m) => m.id);
  };

  toggleDockPin = async (appId: AppId): Promise<void> => {
    const current = this.getPinnedDockApps();
    const manifest = getAppManifest(appId);
    if (current.includes(appId)) {
      await this.updateSettings({ pinnedApps: current.filter((id) => id !== appId) });
      this.notify('Unpinned from Dock', `${manifest.name} will only appear while running.`, 'info');
    } else {
      await this.updateSettings({ pinnedApps: [...current, appId] });
      this.notify('Pinned to Dock', `${manifest.name} pinned to the Dock.`, 'success', appId);
    }
  };

  getFavoriteApps = (): AppId[] => {
    if (Array.isArray(this.state.settings.favoriteApps)) {
      return this.state.settings.favoriteApps.filter((id) => Boolean(APP_MAP[id]));
    }
    return [];
  };

  toggleFavoriteApp = async (appId: AppId): Promise<void> => {
    const current = this.getFavoriteApps();
    const next = current.includes(appId)
      ? current.filter((id) => id !== appId)
      : [appId, ...current];
    await this.updateSettings({ favoriteApps: next });
  };

  getRecentApps = (): AppId[] => {
    try {
      const raw = window.localStorage.getItem(RECENT_APPS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((id): id is AppId => typeof id === 'string' && Boolean(APP_MAP[id as AppId])).slice(0, 6);
    } catch {
      return [];
    }
  };

  private recordRecentApp(appId: AppId): void {
    try {
      const next = [appId, ...this.getRecentApps().filter((id) => id !== appId)].slice(0, 6);
      window.localStorage.setItem(RECENT_APPS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage restrictions
    }
  }

  exportVfsBackup = (): void => {
    void this.vfs.exportSnapshotAsync().then((snapshot) => {
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      downloadBlob(blob, `akos-vfs-backup-${new Date().toISOString().slice(0, 10)}.json`);
      this.notify('Backup exported', `Saved ${snapshot.nodes.length} VFS nodes to JSON.`, 'success', 'settings');
    });
  };

  resetSystem = async (): Promise<void> => {
    this.undoStack = [];
    this.showDesktopSavedIds = [];
    unmountLocalFolder();
    await clearAllRevisions();
    await clearOpfsVmState();
    try {
      for (const key of [
        'akos_editor_tabs_v1',
        'akos_editor_autosave',
        'akos_editor_prefs_v1',
        'akos_editor_recent_v1',
        'akos_term_font_size',
        'akos_term_font_family',
        'akos_term_scheme',
        'akos_vm_relay_url',
        'akos_fs_prompt_shown',
        'akos_starred_paths_v1',
        'akos_onboarding_dismissed_v1',
        'akos_sticky_notes_v1',
        'akos_browser_bookmarks_v1',
        'akos_browser_history_v1',
        RECENT_APPS_KEY,
      ]) {
        localStorage.removeItem(key);
      }
      window.dispatchEvent(new CustomEvent('akos:sticky-notes-reset'));
    } catch {
      // Ignore storage access errors
    }
    this.setState({ clipboard: null, undoCount: 0, notificationHistory: [], notifications: [] });
    await this.vfs.reset();
    await this.updateSettings({ ...DEFAULT_SETTINGS });
    this.notify('System reset', 'Virtual filesystem, desktop layout, history, and preferences restored to defaults.', 'info', 'settings');
  };

  dispose(): void {
    if (this.sessionSaveTimer !== null) {
      window.clearTimeout(this.sessionSaveTimer);
      this.sessionSaveTimer = null;
    }
    for (const timer of this.toastTimers.values()) {
      window.clearTimeout(timer);
    }
    this.toastTimers.clear();
  }
}

export const kernel = new AkosKernel();
