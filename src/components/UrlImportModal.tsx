import { useState } from 'react';
import { DownloadCloud, X } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import { importFromUrl } from '../kernel/urlImport';

interface UrlImportModalProps {
  defaultDir?: string;
  onClose: () => void;
  onImported?: (targetPath: string, kind: 'file' | 'zip') => void;
}

export function UrlImportModal({
  defaultDir = '/home/user/Documents',
  onClose,
  onImported,
}: UrlImportModalProps) {
  const [url, setUrl] = useState('');
  const [destDir, setDestDir] = useState(defaultDir);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await importFromUrl(kernel.vfs, url, destDir);
      kernel.notify(
        res.kind === 'zip' ? 'Archive imported' : 'File imported',
        res.kind === 'zip'
          ? `Extracted ${res.fileCount} file${res.fileCount === 1 ? '' : 's'} into ${res.targetPath}.`
          : `Saved ${res.targetPath}.`,
        'success',
        'explorer',
      );
      onImported?.(res.targetPath, res.kind);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="akos-modal"
        style={{ width: 'min(480px, 92vw)' }}
        role="dialog"
        aria-label="Import from URL"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
      >
        <div className="akos-modal__head">
          <DownloadCloud size={22} />
          <div style={{ flex: 1 }}>
            <strong>Import from URL / GitHub</strong>
            <p className="muted small">
              Fetch any public raw file, GitHub blob link, or CORS-enabled <code>.zip</code> archive.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close URL import">
            <X size={16} />
          </button>
        </div>

        <input
          type="url"
          className="akos-modal__input"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://raw.githubusercontent.com/... or https://.../archive.zip"
          autoFocus
          required
        />

        <label className="archive-modal__dest">
          <span>Destination</span>
          <input
            type="text"
            value={destDir}
            onChange={(e) => setDestDir(e.target.value)}
            spellCheck={false}
          />
        </label>

        {error && <div className="linux-error">{error}</div>}

        <div className="akos-modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || !url.trim()}>
            <DownloadCloud size={14} />
            <span>{busy ? 'Importing…' : 'Import'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
