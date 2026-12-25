import { useMemo, useState } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import { computeLineDiff } from '../apps/editor/diff';
import { kernel } from '../kernel/kernel';

interface DiffModalProps {
  initialLeft?: string;
  initialRight?: string;
  onClose: () => void;
}

function isTextCandidate(path: string): boolean {
  return !/\.(png|jpg|jpeg|webp|gif|pdf|zip|gz|tgz|wasm|bin|mp3|mp4|webm|ogg)$/i.test(path);
}

export function DiffModal({ initialLeft, initialRight, onClose }: DiffModalProps) {
  const files = useMemo(() => {
    try {
      return kernel.vfs
        .walk('/home/user')
        .filter(
          (n) =>
            n.type === 'file' &&
            !n.hasBlob &&
            !n.path.startsWith('/home/user/.trash') &&
            isTextCandidate(n.path),
        )
        .map((n) => n.path)
        .sort();
    } catch {
      return [];
    }
  }, []);

  const [leftPath, setLeftPath] = useState(
    initialLeft && files.includes(initialLeft) ? initialLeft : files[0] ?? '',
  );
  const [rightPath, setRightPath] = useState(
    initialRight && files.includes(initialRight)
      ? initialRight
      : files.find((f) => f !== (initialLeft ?? files[0])) ?? files[0] ?? '',
  );

  const { lines, added, removed } = useMemo(() => {
    if (!leftPath || !rightPath) return { lines: [], added: 0, removed: 0 };
    try {
      const a = kernel.vfs.readFile(leftPath);
      const b = kernel.vfs.readFile(rightPath);
      const diff = computeLineDiff(a, b);
      let add = 0;
      let del = 0;
      for (const l of diff) {
        if (l.kind === 'add') add += 1;
        else if (l.kind === 'del') del += 1;
      }
      return { lines: diff, added: add, removed: del };
    } catch {
      return { lines: [], added: 0, removed: 0 };
    }
  }, [leftPath, rightPath]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="akos-modal diff-modal"
        role="dialog"
        aria-label="Compare files"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="akos-modal__head">
          <ArrowLeftRight size={20} />
          <div style={{ flex: 1 }}>
            <strong>Compare Files</strong>
            <div className="muted" style={{ fontSize: 11.5 }}>
              <span style={{ color: '#34d399' }}>+{added}</span>{' '}
              <span style={{ color: '#fb7185' }}>−{removed}</span> lines
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close diff tool">
            <X size={16} />
          </button>
        </div>

        <div className="diff-modal__pickers">
          <label>
            <span>File A</span>
            <select value={leftPath} onChange={(e) => setLeftPath(e.target.value)}>
              {files.map((f) => (
                <option key={f} value={f}>
                  {f.replace('/home/user/', '~/')}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="icon-btn"
            title="Swap files"
            aria-label="Swap files"
            onClick={() => {
              setLeftPath(rightPath);
              setRightPath(leftPath);
            }}
          >
            <ArrowLeftRight size={14} />
          </button>
          <label>
            <span>File B</span>
            <select value={rightPath} onChange={(e) => setRightPath(e.target.value)}>
              {files.map((f) => (
                <option key={f} value={f}>
                  {f.replace('/home/user/', '~/')}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="diff-modal__view mono">
          {leftPath === rightPath ? (
            <div className="explorer__empty">Pick two different files to compare.</div>
          ) : added === 0 && removed === 0 ? (
            <div className="explorer__empty">Files are identical.</div>
          ) : (
            lines.map((line, idx) => (
              <div key={idx} className={`diff-row diff-row--${line.kind}`}>
                <span className="diff-row__sig">
                  {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
                </span>
                <span className="diff-row__txt">{line.text || '\u00a0'}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
