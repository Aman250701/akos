import { useEffect, useState } from 'react';
import { Activity, HardDrive, ListTree, Square } from 'lucide-react';
import { useProcVersion } from '../kernel/hooks';
import { kernel } from '../kernel/kernel';
import { formatBytes } from '../kernel/vfs';

interface TaskManagerProps {
  vfsVersion: number;
}

function Sparkline({ data, max, color }: { data: number[]; max: number; color: string }) {
  const width = 260;
  const height = 64;
  const pts = data.map((val, idx) => {
    const x = (idx / Math.max(1, data.length - 1)) * width;
    const y = height - Math.min(1, val / max) * (height - 8) - 4;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `0,${height} ${pts.join(' ')} ${width},${height}`;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="sparkline" preserveAspectRatio="none">
      <polygon points={area} fill={color} fillOpacity="0.16" />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="2" />
    </svg>
  );
}

export function TaskManager({ vfsVersion }: TaskManagerProps) {
  const procVersion = useProcVersion();
  const [tab, setTab] = useState<'processes' | 'performance' | 'mounts'>('processes');
  const [cpuHist, setCpuHist] = useState<number[]>(() => Array(24).fill(3.2));
  const [memHist, setMemHist] = useState<number[]>(() => Array(24).fill(52));

  const procs = kernel.procs.list();
  const totals = kernel.procs.getTotals();
  const usage = kernel.vfs.getUsage();
  const mounts = kernel.vfs.getMounts();

  useEffect(() => {
    const t = kernel.procs.getTotals();
    setCpuHist((prev) => [...prev.slice(1), t.totalCpu]);
    setMemHist((prev) => [...prev.slice(1), t.totalMemoryMb]);
  }, [procVersion]);

  // Keep reference to vfsVersion to refresh mount usage smoothly
  void vfsVersion;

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
          className={`subtabs__btn ${tab === 'performance' ? 'active' : ''}`}
          onClick={() => setTab('performance')}
        >
          <Activity size={14} />
          <span>Performance</span>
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
          <table className="data-table">
            <thead>
              <tr>
                <th>PID</th>
                <th>Name</th>
                <th>User</th>
                <th>Status</th>
                <th>CPU</th>
                <th>Memory</th>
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
                  <td className="mono">{p.cpuPct.toFixed(1)}%</td>
                  <td className="mono">{p.memoryMb.toFixed(1)} MB</td>
                  <td className="cell-right">
                    {p.system ? (
                      <span className="muted small">kernel</span>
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

      {tab === 'performance' && (
        <div className="tasks__pane tasks__perf">
          <div className="perf-card">
            <div className="perf-card__head">
              <span className="perf-card__label">Kernel Scheduler Activity</span>
              <span className="perf-card__val mono">{totals.totalCpu.toFixed(1)}%</span>
            </div>
            <Sparkline data={cpuHist} max={Math.max(20, ...cpuHist) * 1.25} color="#38bdf8" />
            <div className="perf-card__meta">
              Estimated load across {procs.length} active AKOS processes
            </div>
          </div>

          <div className="perf-card">
            <div className="perf-card__head">
              <span className="perf-card__label">Process Footprint (est.)</span>
              <span className="perf-card__val mono">{totals.totalMemoryMb.toFixed(1)} MB</span>
            </div>
            <Sparkline data={memHist} max={Math.max(128, ...memHist) * 1.3} color="#818cf8" />
            <div className="perf-card__meta">
              Browser cores reported: {navigator.hardwareConcurrency || 'N/A'}
            </div>
          </div>

          <div className="info-grid">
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
              <span className="info-tile__label">VFS Driver</span>
              <span className="info-tile__val">{usage.driver}</span>
            </div>
            <div className="info-tile">
              <span className="info-tile__label">VFS Entries</span>
              <span className="info-tile__val">
                {usage.fileCount} files · {usage.dirCount} dirs
              </span>
            </div>
          </div>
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
