import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  PenLine,
  Play,
  Plus,
  Save,
  Search,
  WrapText,
  X,
} from 'lucide-react';
import { CodeMirrorEditor, type CodeMirrorHandle } from '../components/CodeMirrorEditor';
import { kernel } from '../kernel/kernel';
import {
  basenameLocalPath,
  isLocalPath,
  readLocalTextFile,
  writeLocalTextFile,
} from '../kernel/localMount';
import type { WindowState } from '../kernel/types';
import { basename, joinPath, normalizePath } from '../kernel/vfs';

interface EditorProps {
  win: WindowState;
  vfsVersion: number;
}

interface EditorTab {
  id: string;
  filePath: string | null;
  content: string;
  savedContent: string;
  preview: boolean;
  loadingLocal?: boolean;
}

function getRunCommand(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  const guestPath = `/mnt${filePath}`;
  if (lower.endsWith('.py')) {
    return `command -v python3 >/dev/null 2>&1 || echo "[AKOS] Install Python: apk add python3"; python3 "${guestPath}"`;
  }
  if (lower.endsWith('.sh')) {
    return `sh "${guestPath}"`;
  }
  if (lower.endsWith('.c')) {
    return `command -v gcc >/dev/null 2>&1 || echo "[AKOS] Install GCC: apk add build-base"; gcc "${guestPath}" -o /tmp/akos_prog && /tmp/akos_prog`;
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) {
    return `command -v node >/dev/null 2>&1 || echo "[AKOS] Install Node.js: apk add nodejs"; node "${guestPath}"`;
  }
  return null;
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
    if (tok.startsWith('**')) nodes.push(<strong key={key++}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('`')) nodes.push(<code key={key++}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('*')) nodes.push(<em key={key++}>{tok.slice(1, -1)}</em>);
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
          r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseRow(tableLines[0] ?? '');
        const rows = tableLines
          .slice(2)
          .filter((r) => !/^[\s|:-]+$/.test(r))
          .map(parseRow);
        out.push(
          <table key={key++} className="md-table">
            <thead>
              <tr>{headers.map((h, idx) => <th key={idx}>{renderInline(h)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>{r.map((c, cIdx) => <td key={cIdx}>{renderInline(c)}</td>)}</tr>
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
        out.push(<ul key={key++}>{items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}</ul>);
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

function makeTab(filePath: string | null): EditorTab {
  const local = isLocalPath(filePath);
  let content = '';
  if (filePath && !local) {
    try {
      content = kernel.vfs.readFile(filePath);
    } catch {
      content = '';
    }
  }
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    filePath,
    content,
    savedContent: content,
    preview: Boolean(filePath?.toLowerCase().endsWith('.md')),
    loadingLocal: local,
  };
}

export function Editor({ win, vfsVersion }: EditorProps) {
  const [tabs, setTabs] = useState<EditorTab[]>(() => [makeTab(win.launchArgs?.filePath ?? null)]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0]?.id ?? '');
  const [wrap, setWrap] = useState(true);
  const [showOpen, setShowOpen] = useState(false);
  const [showSaveAs, setShowSaveAs] = useState(false);
  const [saveAsInput, setSaveAsInput] = useState(
    win.launchArgs?.filePath ?? '/home/user/Documents/note.md',
  );
  const cmRef = useRef<CodeMirrorHandle>(null);

  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];
  const isDirty = activeTab ? activeTab.content !== activeTab.savedContent : false;
  const activeName = activeTab?.filePath
    ? isLocalPath(activeTab.filePath)
      ? basenameLocalPath(activeTab.filePath)
      : basename(activeTab.filePath)
    : 'Untitled';
  const isMarkdown = (activeTab?.filePath ?? saveAsInput).toLowerCase().endsWith('.md');
  const runnableCmd =
    activeTab?.filePath && !isLocalPath(activeTab.filePath)
      ? getRunCommand(activeTab.filePath)
      : null;
  const theme = kernel.getSnapshot().settings.theme;

  useEffect(() => {
    const pending = tabs.filter((t) => t.loadingLocal && isLocalPath(t.filePath));
    if (pending.length === 0) return;
    let cancelled = false;
    for (const tab of pending) {
      void readLocalTextFile(tab.filePath!)
        .then((text) => {
          if (cancelled) return;
          setTabs((prev) =>
            prev.map((t) =>
              t.id === tab.id
                ? { ...t, content: text, savedContent: text, loadingLocal: false }
                : t,
            ),
          );
        })
        .catch((err) => {
          if (cancelled) return;
          setTabs((prev) =>
            prev.map((t) => (t.id === tab.id ? { ...t, loadingLocal: false } : t)),
          );
          kernel.notify(
            'Read failed',
            err instanceof Error ? err.message : String(err),
            'error',
            'editor',
          );
        });
    }
    return () => {
      cancelled = true;
    };
  }, [tabs]);

  useEffect(() => {
    kernel.setWindowTitle(win.id, `${isDirty ? '• ' : ''}${activeName} — Notes & Code`);
  }, [activeName, isDirty, win.id]);

  const updateActiveTab = (patch: Partial<EditorTab>) => {
    if (!activeTab) return;
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, ...patch } : t)));
  };

  const textFiles = useMemo(() => {
    return kernel.vfs
      .walk('/home/user')
      .filter(
        (n) =>
          n.type === 'file' &&
          !n.path.startsWith('/home/user/.trash') &&
          !n.content?.startsWith('data:'),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vfsVersion, showOpen]);

  const saveTab = async (targetPath?: string) => {
    if (!activeTab) return;
    const dest = targetPath ?? activeTab.filePath;
    if (!dest) {
      setShowSaveAs(true);
      setSaveAsInput('/home/user/Documents/note.txt');
      return;
    }
    if (isLocalPath(dest)) {
      try {
        await writeLocalTextFile(dest, activeTab.content);
        updateActiveTab({ savedContent: activeTab.content });
        kernel.notify('Saved to PC', `Wrote ${basenameLocalPath(dest)} directly to disk.`, 'success', 'editor');
      } catch (err) {
        kernel.notify('Save failed', err instanceof Error ? err.message : String(err), 'error', 'editor');
      }
      return;
    }
    const norm = normalizePath(dest);
    await kernel.vfs.writeFile(norm, activeTab.content);
    updateActiveTab({ filePath: norm, savedContent: activeTab.content });
    setShowSaveAs(false);
    kernel.notify('Saved', `Wrote ${norm}`, 'success', 'editor');
  };

  const openInTab = (path: string) => {
    const existing = tabs.find((t) => t.filePath === path);
    if (existing) {
      setActiveId(existing.id);
      setShowOpen(false);
      return;
    }
    const next = makeTab(path);
    setTabs((prev) => [...prev, next]);
    setActiveId(next.id);
    setShowOpen(false);
  };

  const newTab = () => {
    const next = makeTab(null);
    setTabs((prev) => [...prev, next]);
    setActiveId(next.id);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      if (prev.length === 1) {
        const blank = makeTab(null);
        setActiveId(blank.id);
        return [blank];
      }
      const next = prev.filter((t) => t.id !== id);
      if (activeId === id) {
        setActiveId(next[Math.max(0, next.length - 1)].id);
      }
      return next;
    });
  };

  const runInLinux = async () => {
    if (!activeTab?.filePath) return;
    const cmd = getRunCommand(activeTab.filePath);
    if (!cmd) return;
    if (isDirty) {
      await saveTab(activeTab.filePath);
    }
    if (kernel.linux.isRunning()) {
      await kernel.linux.syncVfsToGuest(true);
    }
    kernel.openApp('terminal', { tab: 'linux' });
    kernel.linux.runCommand(cmd);
    kernel.notify('Running in Linux', basename(activeTab.filePath), 'info', 'terminal');
  };

  const exportToHost = () => {
    if (!activeTab) return;
    const blob = new Blob([activeTab.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeTab.filePath
      ? isLocalPath(activeTab.filePath)
        ? basenameLocalPath(activeTab.filePath)
        : basename(activeTab.filePath)
      : 'akos-note.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const content = activeTab?.content ?? '';
  const linesCount = content === '' ? 1 : content.split('\n').length;
  const wordsCount = content.trim() === '' ? 0 : content.trim().split(/\s+/).length;

  return (
    <div
      className="editor"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void saveTab();
        }
      }}
    >
      <div className="editor__tabs">
        {tabs.map((tab) => {
          const dirty = tab.content !== tab.savedContent;
          const label = tab.filePath
            ? isLocalPath(tab.filePath)
              ? basenameLocalPath(tab.filePath)
              : basename(tab.filePath)
            : 'Untitled';
          return (
            <div
              key={tab.id}
              className={`editor__tab ${tab.id === activeTab?.id ? 'editor__tab--active' : ''}`}
              onClick={() => setActiveId(tab.id)}
            >
              <span>{dirty ? `• ${label}` : label}</span>
              <button
                type="button"
                className="editor__tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                aria-label={`Close ${label}`}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button type="button" className="editor__tab-add" onClick={newTab} title="New tab">
          <Plus size={13} />
        </button>
      </div>

      <div className="editor__toolbar">
        <button type="button" className="tool-btn" onClick={newTab}>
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
        <button type="button" className="tool-btn tool-btn--primary" onClick={() => void saveTab()}>
          <Save size={14} />
          <span>Save</span>
        </button>
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            setSaveAsInput(activeTab?.filePath ?? joinPath('/home/user/Documents', 'untitled.md'));
            setShowSaveAs((v) => !v);
            setShowOpen(false);
          }}
        >
          <span>Save As</span>
        </button>
        {!activeTab?.preview && (
          <button
            type="button"
            className="tool-btn"
            onClick={() => cmRef.current?.openSearch()}
            title="Find & Replace (Ctrl+F)"
          >
            <Search size={13} />
            <span>Find</span>
          </button>
        )}
        {runnableCmd && (
          <button
            type="button"
            className="tool-btn tool-btn--run"
            onClick={() => void runInLinux()}
            title="Save, sync, and execute inside the Linux VM"
          >
            <Play size={13} />
            <span>Run in Linux</span>
          </button>
        )}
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
            className={`tool-btn ${activeTab?.preview ? 'tool-btn--active' : ''}`}
            onClick={() => updateActiveTab({ preview: !activeTab?.preview })}
          >
            {activeTab?.preview ? <PenLine size={14} /> : <Eye size={14} />}
            <span>{activeTab?.preview ? 'Edit' : 'Preview'}</span>
          </button>
        )}
        <button type="button" className="tool-btn" onClick={exportToHost} title="Download to PC">
          <Download size={14} />
        </button>
      </div>

      {showOpen && (
        <div className="editor__drawer">
          <div className="editor__drawer-title">Open in tab from /home/user</div>
          <div className="editor__file-list">
            {textFiles.map((f) => (
              <button
                key={f.path}
                type="button"
                className="editor__file-item"
                onClick={() => openInTab(f.path)}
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
            if (saveAsInput.trim()) void saveTab(saveAsInput.trim());
          }}
        >
          <input
            type="text"
            value={saveAsInput}
            onChange={(e) => setSaveAsInput(e.target.value)}
            placeholder="/home/user/Documents/file.md"
            autoFocus
          />
          <button type="submit" className="btn btn--primary">Save</button>
          <button type="button" className="btn btn--ghost" onClick={() => setShowSaveAs(false)}>Cancel</button>
        </form>
      )}

      <div className="editor__body">
        {activeTab?.preview ? (
          <MarkdownPreview source={content} />
        ) : (
          <CodeMirrorEditor
            ref={cmRef}
            value={content}
            fileName={activeName}
            theme={theme}
            wrap={wrap}
            onChange={(next) => updateActiveTab({ content: next })}
            onSave={() => void saveTab()}
          />
        )}
      </div>

      <footer className="editor__status">
        <span className="mono">
          {activeTab?.filePath ?? 'Unsaved buffer'}
          {isDirty ? ' (modified)' : ''}
        </span>
        <span className="muted">
          Ln {linesCount} · {wordsCount} words · {content.length} chars · CodeMirror 6
        </span>
      </footer>
    </div>
  );
}
