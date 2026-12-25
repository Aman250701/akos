import { useEffect, useState } from 'react';
import { FolderOpen, FileArchive, FileText, Folder, X } from 'lucide-react';
import { extractZipNode, inspectZipNode, type ArchiveSummary } from '../kernel/archive';
import { kernel } from '../kernel/kernel';
import type { VfsNode } from '../kernel/types';
import { dirname, formatBytes, joinPath } from '../kernel/vfs';

interface ArchiveModalProps {
  node: VfsNode;
  onClose: () => void;
  onExtracted?: (targetDir: string) => void;
}

export function ArchiveModal({ node, onClose, onExtracted }: ArchiveModalProps) {
  const [summary, setSummary] = useState<ArchiveSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [extracting, setExtracting] = useState(false);

  const stem = node.name.replace(/\.zip$/i, '') || 'extracted';
  const defaultDest = joinPath(dirname(node.path), stem);
  const [destDir, setDestDir] = useState(defaultDest);

  useEffect(() => {
    let active = true;
    inspectZipNode(kernel.vfs, node)
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [node]);

  const toggle = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleExtract = async (onlySelected: boolean) => {
    setExtracting(true);
    setError(null);
    try {
      const result = await extractZipNode(
        kernel.vfs,
        node,
        destDir,
        onlySelected && selected.size > 0 ? selected : undefined,
      );
      kernel.notify(
        'Archive extracted',
        `Extracted ${result.extractedCount} file${result.extractedCount === 1 ? '' : 's'} to ${result.targetDir}${result.skippedCount ? ` (${result.skippedCount} skipped)` : ''}.`,
        'success',
        'explorer',
      );
      onExtracted?.(result.targetDir);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExtracting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="akos-modal archive-modal"
        role="dialog"
        aria-label={`Archive Viewer: ${node.name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="akos-modal__head">
          <FileArchive size={22} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong>{node.name}</strong>
            <div className="muted" style={{ fontSize: 11.5 }}>
              {summary
                ? `${summary.fileCount} file${summary.fileCount === 1 ? '' : 's'} · ${formatBytes(summary.totalSize)} uncompressed`
                : 'Reading archive…'}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close archive viewer">
            <X size={16} />
          </button>
        </div>

        {error && <div className="linux-error">{error}</div>}

        <label className="archive-modal__dest">
          <span>Extract to</span>
          <input
            type="text"
            value={destDir}
            onChange={(e) => setDestDir(e.target.value)}
            spellCheck={false}
          />
        </label>

        <div className="archive-modal__list">
          {!summary && !error && <div className="explorer__empty">Inspecting ZIP entries…</div>}
          {summary && summary.entries.length === 0 && (
            <div className="explorer__empty">This ZIP archive is empty.</div>
          )}
          {summary?.entries.map((entry) => (
            <label key={entry.name} className={`archive-modal__row ${entry.isDir ? 'is-dir' : ''}`}>
              {!entry.isDir ? (
                <input
                  type="checkbox"
                  checked={selected.has(entry.name)}
                  onChange={() => toggle(entry.name)}
                />
              ) : (
                <span style={{ width: 14 }} />
              )}
              {entry.isDir ? <Folder size={14} /> : <FileText size={14} />}
              <span className="archive-modal__name mono">{entry.name}</span>
              <span className="muted mono" style={{ fontSize: 11 }}>
                {entry.isDir ? 'dir' : entry.size > 0 ? formatBytes(entry.size) : '—'}
              </span>
            </label>
          ))}
        </div>

        <div className="akos-modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          {selected.size > 0 && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={extracting}
              onClick={() => void handleExtract(true)}
            >
              Extract Selected ({selected.size})
            </button>
          )}
          <button
            type="button"
            className="btn btn--primary"
            disabled={extracting || !summary || summary.fileCount === 0}
            onClick={() => void handleExtract(false)}
          >
            <FolderOpen size={14} />
            <span>{extracting ? 'Extracting…' : 'Extract All'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
