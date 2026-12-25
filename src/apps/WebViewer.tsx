import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  ExternalLink,
  FileText,
  Globe,
  RotateCw,
} from 'lucide-react';
import { MarkdownPreview } from './editor/MarkdownPreview';
import { kernel } from '../kernel/kernel';
import type { WindowState } from '../kernel/types';

interface WebViewerProps {
  win: WindowState;
  vfsVersion: number;
}

const BOOKMARKS = [
  { label: 'Welcome.md', target: 'vfs:///home/user/Desktop/Welcome.md' },
  { label: 'Alpine Wiki', target: 'https://wiki.alpinelinux.org/' },
  { label: 'v86 Project', target: 'https://copy.sh/v86/' },
  { label: 'MDN Web Docs', target: 'https://developer.mozilla.org/' },
];

export function WebViewer({ win, vfsVersion }: WebViewerProps) {
  const initialTarget = win.launchArgs?.filePath
    ? `vfs://${win.launchArgs.filePath}`
    : BOOKMARKS[0].target;

  const [history, setHistory] = useState<string[]>([initialTarget]);
  const [idx, setIdx] = useState(0);
  const [input, setInput] = useState(initialTarget);
  const [reloadKey, setReloadKey] = useState(0);

  const current = history[idx] ?? initialTarget;

  const navigate = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    let next = trimmed;
    if (trimmed.startsWith('/')) next = `vfs://${trimmed}`;
    else if (!trimmed.startsWith('vfs://') && !/^https?:\/\//i.test(trimmed)) {
      next = `https://${trimmed}`;
    }
    const nextHist = [...history.slice(0, idx + 1), next];
    setHistory(nextHist);
    setIdx(nextHist.length - 1);
    setInput(next);
  };

  const isVfs = current.startsWith('vfs://');
  const vfsPath = isVfs ? current.slice('vfs://'.length) : '';

  const vfsContent = useMemo(() => {
    void vfsVersion;
    if (!isVfs) return null;
    try {
      if (!kernel.vfs.exists(vfsPath)) return { error: `File not found: ${vfsPath}` };
      return { text: kernel.vfs.readFile(vfsPath), isHtml: /\.html?$/i.test(vfsPath) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [isVfs, vfsPath, vfsVersion]);

  const isSafeHttp = !isVfs && /^https?:\/\//i.test(current);

  return (
    <div className="web-viewer">
      <div className="web-viewer__bar">
        <button
          type="button"
          className="icon-btn"
          disabled={idx <= 0}
          onClick={() => {
            setIdx(idx - 1);
            setInput(history[idx - 1]);
          }}
          aria-label="Back"
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={idx >= history.length - 1}
          onClick={() => {
            setIdx(idx + 1);
            setInput(history[idx + 1]);
          }}
          aria-label="Forward"
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setReloadKey((k) => k + 1)}
          aria-label="Reload"
        >
          <RotateCw size={13} />
        </button>
        <form
          className="web-viewer__form"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(input);
          }}
        >
          {isVfs ? <FileText size={13} /> : <Globe size={13} />}
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://... or /home/user/Desktop/Welcome.md"
            spellCheck={false}
            aria-label="Address bar"
          />
        </form>
        {isSafeHttp && (
          <a
            href={current}
            target="_blank"
            rel="noopener noreferrer"
            className="tool-btn"
            title="Open in host browser tab"
          >
            <ExternalLink size={12} />
            <span>Open</span>
          </a>
        )}
      </div>

      <div className="web-viewer__bookmarks">
        <Bookmark size={11} className="muted" aria-hidden="true" />
        {BOOKMARKS.map((b) => (
          <button
            key={b.target}
            type="button"
            className={`web-viewer__bm ${current === b.target ? 'active' : ''}`}
            onClick={() => navigate(b.target)}
          >
            {b.label}
          </button>
        ))}
      </div>

      {isSafeHttp && (
        <div className="web-viewer__notice">
          Many external sites block iframe embedding via <code>X-Frame-Options</code> / CSP. If a
          page stays blank, click <strong>Open</strong> to view it in a browser tab.
        </div>
      )}

      <div className="web-viewer__content">
        {isVfs ? (
          vfsContent?.error ? (
            <div className="explorer__empty">{vfsContent.error}</div>
          ) : vfsContent?.isHtml ? (
            <iframe
              key={`${current}-${reloadKey}`}
              title={vfsPath}
              className="web-viewer__frame"
              sandbox="allow-scripts allow-forms"
              srcDoc={vfsContent.text}
            />
          ) : (
            <div className="web-viewer__md">
              <MarkdownPreview source={vfsContent?.text ?? ''} />
            </div>
          )
        ) : isSafeHttp ? (
          <iframe
            key={`${current}-${reloadKey}`}
            title={current}
            className="web-viewer__frame"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            src={current}
          />
        ) : (
          <div className="explorer__empty">Enter an http(s):// URL or a vfs:// file path.</div>
        )}
      </div>
    </div>
  );
}
