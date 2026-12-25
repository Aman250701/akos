import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { getDiagnosticEvents, clearDiagnosticEvents } from '../kernel/diagnosticsLog';
import { kernel } from '../kernel/kernel';
import { getLocalMountInfo, isLocalMountSupported } from '../kernel/localMount';
import { readStorageStats, type StorageStats } from '../kernel/systemInfo';
import { formatBytes } from '../kernel/vfs';

interface DiagnosticsModalProps {
  onClose: () => void;
}

export function DiagnosticsModal({ onClose }: DiagnosticsModalProps) {
  const [copied, setCopied] = useState(false);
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    void readStorageStats().then((stats) => {
      if (!cancelled) setStorage(stats);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const usage = kernel.vfs.getUsage();
  const localMount = getLocalMountInfo();
  const coi = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  const sab = typeof SharedArrayBuffer !== 'undefined';
  const recentErrors = getDiagnosticEvents();

  const reportObj = {
    app: 'AKOS 0.1.0',
    timestamp: new Date().toISOString(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    viewport: typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown',
    crossOriginIsolated: coi,
    sharedArrayBuffer: sab,
    fileSystemAccessApi: isLocalMountSupported(),
    localMount: localMount ? localMount.name : null,
    vfs: {
      driver: usage.driver,
      files: usage.fileCount,
      dirs: usage.dirCount,
      bytes: usage.totalBytes,
    },
    browserStorage: {
      usageBytes: storage.usage,
      quotaBytes: storage.quota,
      persisted: storage.persisted,
    },
    linuxVm: {
      distro: vm.distro,
      status: vm.status,
      relayUrl: vm.relayUrl || '(offline)',
      relayHealth: vm.relayHealth,
      networkEnabled: vm.networkEnabled,
      networkState: vm.networkState,
      eth0Ip: vm.eth0Ip,
      apkState: vm.apkState,
      syncedFileCount: vm.syncedFileCount,
      syncError: vm.syncError,
      error: vm.error,
    },
    recentErrors,
  };

  const reportJson = JSON.stringify(reportObj, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(reportJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      kernel.notify('Copy failed', 'Clipboard permission denied.', 'warning');
    }
  };

  const rows: Array<[string, string]> = [
    ['Isolation (COOP/COEP)', coi ? 'Active' : 'Inactive'],
    ['SharedArrayBuffer', sab ? 'Available' : 'Unavailable'],
    ['Browser Storage', storage.usage !== null && storage.quota !== null ? `${formatBytes(storage.usage)} / ${formatBytes(storage.quota)}` : 'Unknown'],
    ['Persistent Storage', storage.persisted === null ? 'Unknown' : storage.persisted ? 'Granted' : 'Best-effort'],
    ['VFS Usage', `${formatBytes(usage.totalBytes)} (${usage.fileCount} files)`],
    ['Linux VM', `${vm.distro} · ${vm.status}`],
    ['Relay / Health', `${vm.relayUrl || 'offline'} (${vm.relayHealth})`],
    ['eth0 / apk Index', `${vm.eth0Ip ?? vm.networkState} · apk ${vm.apkState}`],
    ['Sync Error', vm.syncError ?? 'None'],
  ];

  return createPortal(
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div
        className="akos-modal diag-modal"
        role="dialog"
        aria-modal="true"
        aria-label="AKOS Diagnostics"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="diag-modal__head">
          <div>
            <h3>System Diagnostics</h3>
            <p className="muted small">Copy this snapshot when reporting bugs or relay issues.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close diagnostics">
            <X size={15} />
          </button>
        </div>

        <div className="diag-grid">
          {rows.map(([label, value]) => (
            <div key={label} className="diag-row">
              <span className="muted">{label}</span>
              <span className="mono">{value}</span>
            </div>
          ))}
        </div>

        {vm.syncLog.length > 0 && (
          <div className="diag-grid" aria-label="9P sync activity log">
            <div className="diag-row">
              <span className="strong">9P Sync Activity ({vm.syncLog.length})</span>
              <span className="muted small">Latest push / pull events</span>
            </div>
            {vm.syncLog.slice(0, 8).map((evt, idx) => (
              <div key={`${evt.ts}-${idx}`} className="diag-row">
                <span className="muted mono">
                  {new Date(evt.ts).toLocaleTimeString()} · {evt.dir} {evt.op}
                </span>
                <span className="mono">{evt.path.replace('/home/user/', '~/')}</span>
              </div>
            ))}
          </div>
        )}

        {recentErrors.length > 0 && (
          <div className="diag-grid" aria-label="Recent diagnostic warnings">
            <div className="diag-row">
              <span className="strong">Recent Warnings ({recentErrors.length})</span>
              <button
                type="button"
                className="cc-clear-btn"
                onClick={() => {
                  clearDiagnosticEvents();
                  onClose();
                }}
              >
                Clear
              </button>
            </div>
            {recentErrors.slice(0, 6).map((evt, idx) => (
              <div key={`${evt.ts}-${idx}`} className="diag-row">
                <span className="muted mono">{evt.scope}</span>
                <span className="mono">{evt.message}</span>
              </div>
            ))}
          </div>
        )}

        <div className="akos-modal__actions">
          <a
            href={`https://github.com/Aman250701/akos/issues/new?title=${encodeURIComponent('AKOS Bug Report')}&body=${encodeURIComponent(`### Description\nDescribe what happened.\n\n### Diagnostics\n\`\`\`json\n${reportJson.slice(0, 1800)}\n\`\`\``)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn--ghost"
            style={{ textDecoration: 'none', marginRight: 'auto' }}
          >
            <ExternalLink size={13} />
            <span>Report Issue</span>
          </a>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn--primary" onClick={() => void handleCopy()}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? 'Copied!' : 'Copy Report'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
