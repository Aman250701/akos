import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  PenLine,
  Save,
  WrapText,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';
import type { WindowState } from '../kernel/types';
import { basename, joinPath, normalizePath } from '../kernel/vfs';

interface EditorProps {
  win: WindowState;
  vfsVersion: number;
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const tok = match[0];
    if (tok.startsWith('**')) {
      nodes.push(<strong key={key++}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith('`')) {
      nodes.push(<code key={key++}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith('*')) {
      nodes.push(<em key={key++}>{tok.slice(1, -1)}</em>);
    }
    last = regex.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function MarkdownPreview({ source }: { source: string }) {
  const blocks = useMemo(() => {
    const lines = source.replace(/\r\n/g, '\n').split('\n');
    const out: ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (line.startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push(
          <pre key={key++} className="md-code">
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      if (/^#{1,4}\s/.test(line)) {
        const level = line.match(/^#+/)?.[0].length ?? 1;
        const text = line.slice(level + 1);
        if (level === 1) out.push(<h1 key={key++}>{renderInline(text)}</h1>);
        else if (level === 2) out.push(<h2 key={key++}>{renderInline(text)}</h2>);
        else if (level === 3) out.push(<h3 key={key++}>{renderInline(text)}</h3>);
        else out.push(<h4 key={key++}>{renderInline(text)}</h4>);
        i += 1;
        continue;
      }

      if (line.includes('|') && lines[i + 1]?.trim().startsWith('|')) {
        const tableLines: string[] = [];
        while (i < lines.length && lines[i].includes('|')) {
          tableLines.push(lines[i]);
          i += 1;
        }
        const parseRow = (r: string) =>
          r
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = parseRow(tableLines[0] ?? '');
        const rows = tableLines
          .slice(2)
          .filter((r) => !/^[\s|:-]+$/.test(r))
          .map(parseRow);
        out.push(
          <table key={key++} className="md-table">
            <thead>
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx}>{renderInline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {r.map((c, cIdx) => (
                    <td key={cIdx}>{renderInline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>,
        );
        continue;
      }

      if (/^[-*]\s/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s/.test(lines[i])) {
          items.push(lines[i].replace(/^[-*]\s/, ''));
          i += 1;
        }
        out.push(
          <ul key={key++}>
            {items.map((it, idx) => (
              <li key={idx}>{renderInline(it)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      if (line.trim() === '') {
        i += 1;
        continue;
      }

      out.push(<p key={key++}>{renderInline(line)}</p>);
      i += 1;
    }

    return out;
  }, [source]);

  return <div className="md-preview">{blocks}</div>;
}

export function Editor({ win, vfsVersion }: EditorProps) {
  const startPath = win.launchArgs?.filePath ?? null;
  const [filePath, setFilePath] = useState<string | null>(startPath);
  const [content, setContent] = useState(() => {
    if (startPath) {
      try {
        return kernel.vfs.readFile(startPath);
      } catch {
        return '';
      }
    }
    return '';
  });
  const [savedContent, setSavedContent] = useState(content);
  const [wrap, setWrap] = useState(true);
  const [preview, setPreview] = useState(Boolean(startPath?.toLowerCase().endsWith('.md')));
  const [showOpen, setShowOpen] = useState(false);
  const [showSaveAs, setShowSaveAs] = useState(false);
  const [saveAsInput, setSaveAsInput] = useState(startPath ?? '/home/user/Documents/note.md');
  const gutterRef = useRef<HTMLDivElement>(null);

  const isDirty = content !== savedContent;
  const isMarkdown = (filePath ?? saveAsInput).toLowerCase().endsWith('.md');

  useEffect(() => {
    const label = filePath ? basename(filePath) : 'Untitled';
    kernel.setWindowTitle(win.id, `${isDirty ? '• ' : ''}${label} — Notes & Code`);
  }, [filePath, isDirty, win.id]);

  const textFiles = useMemo(() => {
    return kernel.vfs
      .walk('/home/user')
      .filter((n) => n.type === 'file' && !n.mimeType.startsWith('image/'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vfsVersion, showOpen]);

  const save = async (targetPath?: string) => {
    const dest = targetPath ?? filePath;
    if (!dest) {
      setShowSaveAs(true);
      setSaveAsInput('/home/user/Documents/note.txt');
      return;
    }
    const norm = normalizePath(dest);
    await kernel.vfs.writeFile(norm, content);
    setFilePath(norm);
    setSavedContent(content);
    setShowSaveAs(false);
    kernel.notify('Saved', `Wrote ${norm}`, 'success', 'editor');
  };

  const openFile = (path: string) => {
    try {
      const text = kernel.vfs.readFile(path);
      setFilePath(path);
      setContent(text);
      setSavedContent(text);
      setShowOpen(false);
      setPreview(path.toLowerCase().endsWith('.md'));
    } catch (err) {
      kernel.notify('Open failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const exportToHost = () => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filePath ? basename(filePath) : 'akos-note.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const linesCount = content === '' ? 1 : content.split('\n').length;
  const wordsCount = content.trim() === '' ? 0 : content.trim().split(/\s+/).length;

  return (
    <div
      className="editor"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="editor__toolbar">
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            setFilePath(null);
            setContent('');
            setSavedContent('');
            setPreview(false);
          }}
        >
          <FilePlus2 size={14} />
          <span>New</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${showOpen ? 'tool-btn--active' : ''}`}
          onClick={() => {
            setShowOpen((v) => !v);
            setShowSaveAs(false);
          }}
        >
          <FolderOpen size={14} />
          <span>Open</span>
        </button>
        <button type="button" className="tool-btn tool-btn--primary" onClick={() => void save()}>
          <Save size={14} />
          <span>Save</span>
        </button>
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            setSaveAsInput(filePath ?? joinPath('/home/user/Documents', 'untitled.md'));
            setShowSaveAs((v) => !v);
            setShowOpen(false);
          }}
        >
          <span>Save As</span>
        </button>
        <div className="explorer__spacer" />
        <button
          type="button"
          className={`tool-btn ${wrap ? 'tool-btn--active' : ''}`}
          onClick={() => setWrap((w) => !w)}
          title="Toggle line wrap"
        >
          <WrapText size={14} />
        </button>
        {isMarkdown && (
          <button
            type="button"
            className={`tool-btn ${preview ? 'tool-btn--active' : ''}`}
            onClick={() => setPreview((p) => !p)}
          >
            {preview ? <PenLine size={14} /> : <Eye size={14} />}
            <span>{preview ? 'Edit' : 'Preview'}</span>
          </button>
        )}
        <button type="button" className="tool-btn" onClick={exportToHost} title="Download to PC">
          <Download size={14} />
        </button>
      </div>

      {showOpen && (
        <div className="editor__drawer">
          <div className="editor__drawer-title">Open from /home/user</div>
          <div className="editor__file-list">
            {textFiles.map((f) => (
              <button
                key={f.path}
                type="button"
                className="editor__file-item"
                onClick={() => openFile(f.path)}
              >
                <span>{f.name}</span>
                <span className="muted mono">{f.path}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {showSaveAs && (
        <form
          className="editor__drawer editor__saveas"
          onSubmit={(e) => {
            e.preventDefault();
            if (saveAsInput.trim()) void save(saveAsInput.trim());
          }}
        >
          <input
            type="text"
            value={saveAsInput}
            onChange={(e) => setSaveAsInput(e.target.value)}
            placeholder="/home/user/Documents/file.md"
            autoFocus
          />
          <button type="submit" className="btn btn--primary">
            Save
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => setShowSaveAs(false)}>
            Cancel
          </button>
        </form>
      )}

      <div className="editor__body">
        {preview ? (
          <MarkdownPreview source={content} />
        ) : (
          <div className="editor__code-wrap">
            <div ref={gutterRef} className="editor__gutter" aria-hidden="true">
              {Array.from({ length: linesCount }, (_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>
            <textarea
              className={`editor__textarea ${wrap ? '' : 'editor__textarea--nowrap'}`}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onScroll={(e) => {
                if (gutterRef.current) {
                  gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }
              }}
              spellCheck={false}
              placeholder="Start typing… Press Ctrl+S to save to the AKOS filesystem."
            />
          </div>
        )}
      </div>

      <footer className="editor__status">
        <span className="mono">{filePath ?? 'Unsaved buffer'}{isDirty ? ' (modified)' : ''}</span>
        <span className="muted">
          Ln {linesCount} · {wordsCount} words · {content.length} chars · UTF-8
        </span>
      </footer>
    </div>
  );
}
