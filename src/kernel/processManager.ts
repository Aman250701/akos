import type { TypedEventBus } from './eventBus';
import type { AppId, KernelEventMap, ProcessInfo, ProcessStatus } from './types';

export class ProcessManager {
  private nextPid = 100;
  private processes = new Map<number, ProcessInfo>();
  private bus: TypedEventBus<KernelEventMap>;

  constructor(bus: TypedEventBus<KernelEventMap>) {
    this.bus = bus;
    this.seedSystemProcesses();
  }

  private seedSystemProcesses(): void {
    const now = Date.now();
    const systemProcs: ProcessInfo[] = [
      {
        pid: 1,
        ppid: 0,
        appId: 'kernel',
        name: 'akos-init',
        command: '/sbin/init --web',
        user: 'root',
        status: 'running',
        startedAt: now,
        system: true,
      },
      {
        pid: 2,
        ppid: 1,
        appId: 'kernel',
        name: 'akos-vfsd',
        command: 'vfsd --driver=idbfs --mount=/',
        user: 'root',
        status: 'running',
        startedAt: now,
        system: true,
      },
      {
        pid: 3,
        ppid: 1,
        appId: 'kernel',
        name: 'akos-wm',
        command: 'window-manager --compositor=css-glass',
        user: 'root',
        status: 'running',
        startedAt: now,
        system: true,
      },
      {
        pid: 4,
        ppid: 1,
        appId: 'kernel',
        name: 'akos-ipcd',
        command: 'eventbusd --typed',
        user: 'root',
        status: 'sleeping',
        startedAt: now,
        system: true,
      },
    ];
    for (const p of systemProcs) {
      this.processes.set(p.pid, p);
    }
  }

  spawn(params: {
    appId: AppId;
    name: string;
    command: string;
    user: string;
    windowId: string;
  }): ProcessInfo {
    const pid = this.nextPid++;
    const proc: ProcessInfo = {
      pid,
      ppid: 3,
      appId: params.appId,
      name: params.name,
      command: params.command,
      user: params.user,
      windowId: params.windowId,
      status: 'running',
      startedAt: Date.now(),
      system: false,
    };
    this.processes.set(pid, proc);
    this.emit();
    return { ...proc };
  }

  spawnDaemon(params: {
    appId: 'kernel' | 'linux';
    name: string;
    command: string;
    user: string;
    allocatedRamMb?: number;
  }): ProcessInfo {
    const pid = this.nextPid++;
    const proc: ProcessInfo = {
      pid,
      ppid: 1,
      appId: params.appId,
      name: params.name,
      command: params.command,
      user: params.user,
      status: 'running',
      startedAt: Date.now(),
      allocatedRamMb: params.allocatedRamMb,
      system: false,
    };
    this.processes.set(pid, proc);
    this.emit();
    return { ...proc };
  }

  terminate(pid: number, force = false): boolean {
    const proc = this.processes.get(pid);
    if (!proc || (proc.system && !force)) return false;
    this.processes.delete(pid);
    this.emit();
    return true;
  }

  setStatus(pid: number, status: ProcessStatus): void {
    const proc = this.processes.get(pid);
    if (!proc || proc.status === status) return;
    this.processes.set(pid, { ...proc, status });
    this.emit();
  }

  get(pid: number): ProcessInfo | null {
    const proc = this.processes.get(pid);
    return proc ? { ...proc } : null;
  }

  size(): number {
    return this.processes.size;
  }

  list(): ProcessInfo[] {
    return [...this.processes.values()]
      .sort((a, b) => a.pid - b.pid)
      .map((p) => ({ ...p }));
  }

  getTotals(): { count: number; runningCount: number; allocatedVmRamMb: number } {
    let runningCount = 0;
    let allocatedVmRamMb = 0;
    for (const proc of this.processes.values()) {
      if (proc.status === 'running') runningCount += 1;
      if (proc.allocatedRamMb) allocatedVmRamMb += proc.allocatedRamMb;
    }
    return {
      count: this.processes.size,
      runningCount,
      allocatedVmRamMb,
    };
  }

  private emit(): void {
    this.bus.emit('proc:change', { processes: this.list() });
  }
}
