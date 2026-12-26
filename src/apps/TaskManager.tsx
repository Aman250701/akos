import { useEffect, useState, useSyncExternalStore } from 'react';
import { Activity, HardDrive, ListTree, Search, Square } from 'lucide-react';
import { useProcVersion } from '../kernel/hooks';
import { kernel } from '../kernel/kernel';
import {
  createMainThreadCpuSampler,
  formatUptime,
  readBrowserHeapMemory,
  readStorageStats,
  type StorageStats,
} from '../kernel/systemInfo';
import { formatBytes } from '../kernel/vfs';

interface TaskManagerProps {
  vfsVersion: number;
  initialSection?: string;
}

export function TaskManager({ vfsVersion, initialSection }: TaskManagerProps) {
  const procVersion = useProcVersion();
  const [tab, setTab] = useState<'processes' | 'status' | 'mounts'>(() =>
    initialSection === 'status' || initialSection === 'mounts' ? initialSection : 'processes',
  );
  const [procQuery, setProcQuery] = useState('');
  const [sortBy, setSortBy] = useState<'pid' | 'name' | 'status' | 'uptime'>('pid');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [, setTick] = useState(0);
  const [cpuPct, setCpuPct] = useState(0);
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [storage, setStorage] = useState<StorageStats>({
    supported: false,
    usage: null,
    quota: null,
    persisted: null,
  });

  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    const stopCpu = createMainThreadCpuSampler(setCpuPct, 2000);
    return () => {
      window.clearInterval(id);
      stopCpu();
    };
  }, []);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (tab !== 'status' && tab !== 'mounts') return;
    let cancelled = false;
    void readStorageStats().then((s) => {
      if (!cancelled) setStorage(s);
    });
    return () => {
      cancelled = true;
    };
  }, [tab, vfsVersion]);

  void procVersion;
  void vfsVersion;

  const procsRaw = kernel.procs.list();
  const procFilter = procQuery.trim().toLowerCase();
  const procs = procsRaw
    .filter(
      (p) =>
        !procFilter ||
        p.name.toLowerCase().includes(procFilter) ||
        p.command.toLowerCase().includes(procFilter) ||
        String(p.pid).includes(procFilter) ||
        p.status.toLowerCase().includes(procFilter),
    )
    .sort((a, b) => {
      let cmp: number;
      if (sortBy === 'pid') cmp = a.pid - b.pid;
      else if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'status') cmp = a.status.localeCompare(b.status);
      else cmp = b.startedAt - a.startedAt; // older startedAt = longer uptime
      return sortDir === 'asc' ? cmp : -cmp;
    });
  const toggleSort = (col: 'pid' | 'name' | 'status' | 'uptime') => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
  };
  const totals = kernel.procs.getTotals();
  const usage = kernel.vfs.getUsage();
  const mounts = kernel.vfs.getMounts();
  const heap = readBrowserHeapMemory();
  const heapPct = heap ? Math.min(100, Math.max(1, Math.round((heap.usedBytes / heap.limitBytes) * 100))) : 0;
  const pctStorage = Math.min(100, Math.max(1, Math.round((usage.totalBytes / usage.quotaBytes) * 100)));

  return (
    <div className="tasks">
      <div className="subtabs">
        <button
          type="button"
          className={`subtabs__btn ${tab === 'processes' ? 'active' : ''}`}
          onClick={() => setTab('processes')}
        >
          <ListTree size={14} />
          <span>Processes ({procs.length})</span>
        </button>
        <button
          type="button"
          className={`subtabs__btn ${tab === 'status' ? 'active' : ''}`}
          onClick={() => setTab('status')}
        >
          <Activity size={14} />
          <span>System Status</span>
        </button>
        <button
          type="button"
          className={`subtabs__btn ${tab === 'mounts' ? 'active' : ''}`}
          onClick={() => setTab('mounts')}
        >
          <HardDrive size={14} />
          <span>Mounts &amp; Disk</span>
        </button>
      </div>

      {tab === 'processes' && (
        <div className="tasks__pane">
          <div className="tasks__filter-bar">
            <div className="app-input tasks__filter-input">
              <Search size={12} />
              <input
                type="text"
                value={procQuery}
                onChange={(e) => setProcQuery(e.target.value)}
                placeholder="Filter processes (name, PID, status)…"
                aria-label="Filter processes"
              />
            </div>
            <span className="muted small">
              {procs.length} of {procsRaw.length}
            </span>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>
                  <button type="button" className="sort-th" onClick={() => toggleSort('pid')}>
                    PID {sortBy === 'pid' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th>
                  <button type="button" className="sort-th" onClick={() => toggleSort('name')}>
                    Name {sortBy === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th>User</th>
                <th>
                  <button type="button" className="sort-th" onClick={() => toggleSort('status')}>
                    Status {sortBy === 'status' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th>Type</th>
                <th>
                  <button type="button" className="sort-th" onClick={() => toggleSort('uptime')}>
                    Uptime {sortBy === 'uptime' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {procs.map((p) => (
                <tr key={p.pid}>
                  <td className="mono muted">{p.pid}</td>
                  <td>
                    <div className="proc-name">
                      <span>{p.name}</span>
                      <span className="proc-cmd mono">{p.command}</span>
                    </div>
                  </td>
                  <td className="muted">{p.user}</td>
                  <td>
                    <span className={`pill pill--${p.status === 'running' ? 'ok' : 'muted'}`}>
                      {p.status}
                    </span>
                  </td>
                  <td className="muted small">
                    {p.system
                      ? 'kernel'
                      : p.appId === 'linux'
                        ? `vm (${p.allocatedRamMb ?? 256} MB)`
                        : 'window'}
                  </td>
                  <td className="mono muted">{formatUptime(p.startedAt)}</td>
                  <td className="cell-right">
                    {p.system ? (
                      <span className="muted small">protected</span>
                    ) : (
                      <button
                        type="button"
                        className="tool-btn tool-btn--danger"
                        onClick={() => kernel.killPid(p.pid)}
                        title="Terminate process"
                      >
                        <Square size={11} />
                        <span>End</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'status' && (
        <div className="tasks__pane tasks__perf">
          <div className="perf-card">
            <div className="perf-card__head">
              <span className="perf-card__label">Main-Thread CPU Load</span>
              <span className="mono small">{cpuPct}%</span>
            </div>
            <div className="meter">
              <div className="meter__fill" style={{ width: `${Math.max(2, cpuPct)}%` }} />
            </div>
            <div className="perf-card__meta">
              Live JS &amp; v86 event-loop activity sampled every 2s via Long Task observer + timer drift (real load, never simulated).
            </div>
          </div>

          <div className="perf-card">
            <div className="perf-card__head">
              <span className="perf-card__label">Browser JS Heap</span>
              <span className="mono small">
                {heap ? `${formatBytes(heap.usedBytes)} / ${formatBytes(heap.limitBytes)}` : 'Unavailable'}
              </span>
            </div>
            {heap ? (
              <div className="meter">
                <div className="meter__fill" style={{ width: `${heapPct}%` }} />
              </div>
            ) : null}
            <div className="perf-card__meta">
              {heap
                ? `Live Chromium heap allocation (${formatBytes(heap.totalBytes)} reserved)`
                : 'Your browser does not expose performance.memory; AKOS never displays simulated CPU/RAM numbers.'}
            </div>
          </div>

          <div className="info-grid">
            <div className="info-tile">
              <span className="info-tile__label">Session Uptime</span>
              <span className="info-tile__val mono">{formatUptime(kernel.getSnapshot().bootTime)}</span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">Processes</span>
              <span className="info-tile__val">
                {totals.runningCount} running / {totals.count} total
              </span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">Host Network</span>
              <span className={`info-tile__val ${online ? 'text-ok' : 'text-warn'}`}>
                {online ? 'Online' : 'Offline'}
              </span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">Alpine VM Network</span>
              <span className="info-tile__val mono">
                {!vm.networkEnabled
                  ? 'Disabled'
                  : vm.status !== 'running'
                    ? `VM ${vm.status}`
                    : vm.eth0Ip ?? vm.networkState}
              </span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">Logical CPU Cores</span>
              <span className="info-tile__val mono">{navigator.hardwareConcurrency || 'Unknown'}</span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">Isolation</span>
              <span className="info-tile__val">
                {typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated
                  ? 'COOP/COEP Active'
                  : 'Standard'}
              </span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">SharedArrayBuffer</span>
              <span className="info-tile__val">
                {typeof SharedArrayBuffer !== 'undefined' ? 'Available' : 'Unavailable'}
              </span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">Browser Origin Storage</span>
              <span className="info-tile__val mono">
                {storage.usage !== null && storage.quota !== null
                  ? `${formatBytes(storage.usage)} / ${formatBytes(storage.quota)}`
                  : 'Unknown'}
              </span>
            </div>
          </div>
          <p className="muted small">
            Only real browser and kernel metrics are displayed. Per-app CPU percentages are not exposed by web browsers.
          </p>
        </div>
      )}

      {tab === 'mounts' && (
        <div className="tasks__pane">
          <div className="perf-card">
            <div className="perf-card__head">
              <span className="perf-card__label">Root Filesystem (/)</span>
              <span className="mono small">
                {formatBytes(usage.totalBytes)} / {formatBytes(usage.quotaBytes)}
              </span>
            </div>
            <div className="meter">
              <div className="meter__fill" style={{ width: `${pctStorage}%` }} />
            </div>
            <div className="perf-card__meta">
              {usage.fileCount} files · {usage.dirCount} directories · {usage.driver}
              {storage.persisted === true
                ? ' · Persistent'
                : storage.persisted === false
                  ? ' · Best-effort'
                  : ''}
            </div>
          </div>

          <div className="mount-list">
            {mounts.map((m) => (
              <div key={m.mountPoint} className="mount-card">
                <div className="mount-card__head">
                  <span className="mono strong">{m.mountPoint}</span>
                  <span className={`pill pill--${m.status === 'mounted' ? 'ok' : 'amber'}`}>
                    {m.status}
                  </span>
                </div>
                <div className="mount-card__meta mono">
                  {m.fsType} ← {m.source}
                </div>
                <p className="mount-card__desc">{m.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
