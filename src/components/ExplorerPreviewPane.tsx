import { useEffect, useState } from 'react';
import { Code2, ExternalLink, FileArchive, X } from 'lucide-react';
import { isImageFile } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import { isLocalPath } from '../kernel/localMount';
import type { VfsNode } from '../kernel/types';
import { formatBytes } from '../kernel/vfs';
import { FileTypeIcon } from './AppIcon';

interface ExplorerPreviewPaneProps {
  nodes: VfsNode[];
  onClose: () => void;
  onOpen: (node: VfsNode) => void;
  onInspectZip?: (node: VfsNode) => void;
}

const MAX_SNIPPET_CHARS = 1800;

function isLikelyText(node: VfsNode): boolean {
  if (node.type !== 'file') return false;
  if (node.mimeType.startsWith('text/')) return true;
  return /\.(json|js|mjs|ts|tsx|jsx|css|html|htm|md|svg|xml|yaml|yml|toml|py|sh|c|h|rs|go|txt|csv|log)$/i.test(
    node.name,
  );
}

export function ExplorerPreviewPane({
  nodes,
  onClose,
  onOpen,
  onInspectZip,
}: ExplorerPreviewPaneProps) {
  const single = nodes.length === 1 ? nodes[0] : null;
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [snippet, setSnippet] = useState<string | null>(null);
  const [stats, setStats] = useState<{ lines: number; words: number } | null>(null);

  useEffect(() => {
    let revokedUrl: string | null = null;
    let active = true;
    setImgUrl(null);
    setSnippet(null);
    setStats(null);

    if (!single || single.type !== 'file' || isLocalPath(single.path)) return;

    if (isImageFile(single.name) && !single.name.toLowerCase().endsWith('.svg')) {
      if (single.hasBlob) {
        void kernel.vfs.readBlob(single.path).then((blob) => {
          if (!active || !blob) return;
          const url = URL.createObjectURL(blob);
          revokedUrl = url;
          setImgUrl(url);
        });
      } else if (single.content?.startsWith('data:')) {
        setImgUrl(single.content);
      }
    } else if (isLikelyText(single) && single.size <= 512 * 1024) {
      const content = single.content ?? '';
      if (content && !content.startsWith('data:')) {
        setStats({
          lines: content.split(/\r?\n/).length,
          words: content.trim() ? content.trim().split(/\s+/).length : 0,
        });
        setSnippet(
          content.length > MAX_SNIPPET_CHARS
            ? `${content.slice(0, MAX_SNIPPET_CHARS)}\n…`
            : content,
        );
      }
    }

    return () => {
      active = false;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [single]);

  const totalSize = nodes.reduce((acc, n) => acc + (n.type === 'file' ? n.size : 0), 0);
  const isZip = Boolean(single && single.type === 'file' && /\.zip$/i.test(single.name));
  const isHtml = Boolean(single && single.type === 'file' && /\.html?$/i.test(single.name));

  return (
    <aside className="explorer-preview" aria-label="File preview">
      <div className="explorer-preview__head">
        <span>Preview</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close preview pane">
          <X size={14} />
        </button>
      </div>

      {nodes.length === 0 ? (
        <div className="explorer-preview__empty">Select a file or folder to inspect it.</div>
      ) : !single ? (
        <div className="explorer-preview__empty">
          <strong>{nodes.length} items selected</strong>
          <div className="muted">{formatBytes(totalSize)} total (files)</div>
        </div>
      ) : (
        <div className="explorer-preview__body">
          <div className="explorer-preview__visual">
            {imgUrl ? (
              <img src={imgUrl} alt={single.name} />
            ) : (
              <FileTypeIcon node={single} size={46} />
            )}
          </div>
          <div className="explorer-preview__title" title={single.name}>
            {single.name}
          </div>
          <dl className="explorer-preview__meta">
            <div>
              <dt>Type</dt>
              <dd>{single.type === 'directory' ? 'Folder' : single.mimeType}</dd>
            </div>
            <div>
              <dt>Size</dt>
              <dd className="mono">{single.type === 'directory' ? '—' : formatBytes(single.size)}</dd>
            </div>
            <div>
              <dt>Modified</dt>
              <dd>{new Date(single.updatedAt).toLocaleString()}</dd>
            </div>
            {stats && (
              <div>
                <dt>Length</dt>
                <dd className="mono">
                  {stats.lines} lines · {stats.words} words
                </dd>
              </div>
            )}
          </dl>

          {snippet !== null && (
            <pre className="explorer-preview__snippet">{snippet || '(empty file)'}</pre>
          )}

          <div className="explorer-preview__actions">
            <button type="button" className="btn btn--primary" onClick={() => onOpen(single)}>
              <ExternalLink size={13} />
              <span>Open</span>
            </button>
            {isHtml && !isLocalPath(single.path) && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => kernel.openApp('playground', { filePath: single.path })}
              >
                <Code2 size={13} />
                <span>Playground</span>
              </button>
            )}
            {isZip && !isLocalPath(single.path) && onInspectZip && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => onInspectZip(single)}
              >
                <FileArchive size={13} />
                <span>Inspect ZIP</span>
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
