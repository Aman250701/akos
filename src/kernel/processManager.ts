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
        cpuPct: 0.4,
        memoryMb: 12.4,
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
        cpuPct: 0.2,
        memoryMb: 9.8,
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
        cpuPct: 1.1,
        memoryMb: 24.6,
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
        cpuPct: 0.1,
        memoryMb: 4.2,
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
      cpuPct: Number((1.2 + Math.random() * 2.2).toFixed(1)),
      memoryMb: Number((18 + Math.random() * 26).toFixed(1)),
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
    memoryMb: number;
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
      cpuPct: 1.4,
      memoryMb: params.memoryMb,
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

  tickTelemetry(activeWindowId: string | null): void {
    for (const [pid, proc] of this.processes.entries()) {
      const isFocused = proc.windowId && proc.windowId === activeWindowId;
      const baseCpu = proc.system
        ? proc.pid === 3
          ? 0.9
          : 0.2
        : isFocused
          ? 1.8
          : proc.status === 'sleeping'
            ? 0.1
            : 0.5;
      const jitter = (Math.random() - 0.45) * (isFocused ? 1.6 : 0.45);
      const nextCpu = Math.max(0.1, Math.min(28, Number((baseCpu + jitter).toFixed(1))));
      const memDelta = (Math.random() - 0.5) * 0.4;
      const nextMem = Math.max(3.5, Number((proc.memoryMb + memDelta).toFixed(1)));
      this.processes.set(pid, { ...proc, cpuPct: nextCpu, memoryMb: nextMem });
    }
    this.emit();
  }

  getTotals(): { count: number; totalCpu: number; totalMemoryMb: number } {
    let totalCpu = 0;
    let totalMemoryMb = 0;
    for (const proc of this.processes.values()) {
      totalCpu += proc.cpuPct;
      totalMemoryMb += proc.memoryMb;
    }
    return {
      count: this.processes.size,
      totalCpu: Number(totalCpu.toFixed(1)),
      totalMemoryMb: Number(totalMemoryMb.toFixed(1)),
    };
  }

  private emit(): void {
    this.bus.emit('proc:change', { processes: this.list() });
  }
}
