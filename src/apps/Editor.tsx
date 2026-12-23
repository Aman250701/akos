import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  Download,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  PanelLeft,
  PenLine,
  Play,
  Plus,
  Save,
  Search,
  WrapText,
  X,
} from 'lucide-react';
import { CodeMirrorEditor, type CodeMirrorHandle } from '../components/CodeMirrorEditor';
import { ConfirmModal } from '../components/ConfirmModal';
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

type EditorViewMode = 'edit' | 'split' | 'preview';

interface EditorTab {
  id: string;
  filePath: string | null;
  content: string;
  savedContent: string;
  viewMode: EditorViewMode;
  loadingLocal?: boolean;
}

const AUTOSAVE_KEY = 'akos_editor_autosave';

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
  const isMd = Boolean(filePath?.toLowerCase().endsWith('.md'));
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    filePath,
    content,
    savedContent: content,
    viewMode: isMd ? (typeof window !== 'undefined' && window.innerWidth >= 768 ? 'split' : 'preview') : 'edit',
    loadingLocal: local,
  };
}

interface TreeNodeProps {
  dirPath: string;
  depth: number;
  expanded: Set<string>;
  activePath: string | null;
  vfsVersion: number;
  onToggleDir: (path: string) => void;
  onOpenFile: (path: string) => void;
}

function EditorTreeBranch({
  dirPath,
  depth,
  expanded,
  activePath,
  vfsVersion,
  onToggleDir,
  onOpenFile,
}: TreeNodeProps) {
  const children = useMemo(() => {
    void vfsVersion;
    try {
      return kernel.vfs
        .readdir(dirPath)
        .filter(
          (n) =>
            !n.path.startsWith('/home/user/.trash') &&
            (n.type === 'directory' || !n.content?.startsWith('data:')),
        );
    } catch {
      return [];
    }
  }, [dirPath, vfsVersion]);

  return (
    <>
      {children.map((node) => {
        const isDir = node.type === 'directory';
        const isOpen = isDir && expanded.has(node.path);
        const isActive = !isDir && node.path === activePath;
        return (
          <div key={node.path}>
            <button
              type="button"
              className={`editor-tree__item ${isActive ? 'editor-tree__item--active' : ''}`}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              onClick={() => (isDir ? onToggleDir(node.path) : onOpenFile(node.path))}
              title={node.path}
            >
              {isDir ? (
                <>
                  {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  {isOpen ? (
                    <FolderOpen size={13} className="editor-tree__dir-icon" />
                  ) : (
                    <Folder size={13} className="editor-tree__dir-icon" />
                  )}
                </>
              ) : (
                <>
                  <span className="editor-tree__spacer" />
                  <FileText size={13} className="editor-tree__file-icon" />
                </>
              )}
              <span className="editor-tree__label">{node.name}</span>
            </button>
            {isDir && isOpen && (
              <EditorTreeBranch
                dirPath={node.path}
                depth={depth + 1}
                expanded={expanded}
                activePath={activePath}
                vfsVersion={vfsVersion}
                onToggleDir={onToggleDir}
                onOpenFile={onOpenFile}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

export function Editor({ win, vfsVersion }: EditorProps) {
  const [tabs, setTabs] = useState<EditorTab[]>(() => [makeTab(win.launchArgs?.filePath ?? null)]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0]?.id ?? '');
  const [wrap, setWrap] = useState(true);
  const [showSidebar, setShowSidebar] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(
    () =>
      new Set([
        '/home/user',
        '/home/user/Desktop',
        '/home/user/Documents',
        '/home/user/Documents/projects',
      ]),
  );
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [autosave, setAutosave] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(AUTOSAVE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [lastAutosaved, setLastAutosaved] = useState<string | null>(null);
  const [confirmCloseTabId, setConfirmCloseTabId] = useState<string | null>(null);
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

  // Warn before unloading browser tab when any buffer has unsaved changes
  const anyDirty = tabs.some((t) => t.content !== t.savedContent);
  useEffect(() => {
    if (!anyDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [anyDirty]);

  // Persist autosave preference
  const toggleAutosave = () => {
    setAutosave((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTOSAVE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Debounced autosave for VFS files that already have a path
  useEffect(() => {
    if (!autosave || !activeTab) return;
    if (!activeTab.filePath || isLocalPath(activeTab.filePath)) return;
    if (activeTab.content === activeTab.savedContent) return;
    const targetId = activeTab.id;
    const targetPath = normalizePath(activeTab.filePath);
    const snapshotContent = activeTab.content;
    const timer = window.setTimeout(() => {
      void kernel.vfs.writeFile(targetPath, snapshotContent).then(() => {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === targetId && t.content === snapshotContent
              ? { ...t, savedContent: snapshotContent }
              : t,
          ),
        );
        setLastAutosaved(new Date().toTimeString().slice(0, 5));
      });
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autosave, activeTab]);

  const toggleDir = (path: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleQuickCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newFileName.trim().replace(/[\\/]/g, '-');
    setCreatingFile(false);
    setNewFileName('');
    if (!raw) return;
    const dest = joinPath('/home/user/Documents', raw);
    if (!kernel.vfs.exists(dest)) {
      await kernel.vfs.writeFile(dest, raw.toLowerCase().endsWith('.md') ? `# ${raw.replace(/\.md$/i, '')}\n\n` : '');
    }
    setExpandedDirs((prev) => new Set(prev).add('/home/user/Documents'));
    openInTab(dest);
  };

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

  const forceCloseTab = (id: string) => {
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

  const closeTab = (id: string) => {
    const target = tabs.find((t) => t.id === id);
    if (target && target.content !== target.savedContent) {
      setConfirmCloseTabId(id);
      return;
    }
    forceCloseTab(id);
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
        <button
          type="button"
          className={`tool-btn ${showSidebar ? 'tool-btn--active' : ''}`}
          onClick={() => setShowSidebar((v) => !v)}
          title="Toggle file explorer sidebar"
        >
          <PanelLeft size={14} />
        </button>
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
        {activeTab?.viewMode !== 'preview' && (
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
          className={`tool-btn ${autosave ? 'tool-btn--active' : ''}`}
          onClick={toggleAutosave}
          title="Auto-save VFS files 1s after you stop typing"
        >
          <span>{autosave ? 'Autosave On' : 'Autosave'}</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${wrap ? 'tool-btn--active' : ''}`}
          onClick={() => setWrap((w) => !w)}
          title="Toggle line wrap"
        >
          <WrapText size={14} />
        </button>
        {isMarkdown && (
          <div className="seg-toggle" role="group" aria-label="Markdown view mode">
            <button
              type="button"
              className={activeTab?.viewMode === 'edit' ? 'active' : ''}
              onClick={() => updateActiveTab({ viewMode: 'edit' })}
              title="Edit source"
            >
              <PenLine size={12} />
            </button>
            <button
              type="button"
              className={activeTab?.viewMode === 'split' ? 'active' : ''}
              onClick={() => updateActiveTab({ viewMode: 'split' })}
              title="Split editor and preview"
            >
              <Columns2 size={12} />
            </button>
            <button
              type="button"
              className={activeTab?.viewMode === 'preview' ? 'active' : ''}
              onClick={() => updateActiveTab({ viewMode: 'preview' })}
              title="Preview Markdown"
            >
              <Eye size={12} />
            </button>
          </div>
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

      <div className="editor__workspace">
        {showSidebar && (
          <aside className="editor-tree">
            <div className="editor-tree__head">
              <span>Home Files</span>
              <button
                type="button"
                className="icon-btn"
                title="New file in /home/user/Documents"
                onClick={() => {
                  setCreatingFile((v) => !v);
                  setNewFileName('note.md');
                }}
              >
                <FilePlus2 size={13} />
              </button>
            </div>
            {creatingFile && (
              <form className="editor-tree__new" onSubmit={(e) => void handleQuickCreateFile(e)}>
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder="file.md"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setCreatingFile(false);
                  }}
                />
              </form>
            )}
            <div className="editor-tree__list">
              <EditorTreeBranch
                dirPath="/home/user"
                depth={0}
                expanded={expandedDirs}
                activePath={activeTab?.filePath ?? null}
                vfsVersion={vfsVersion}
                onToggleDir={toggleDir}
                onOpenFile={openInTab}
              />
            </div>
          </aside>
        )}

        <div className="editor__body">
          {activeTab?.viewMode === 'preview' ? (
            <MarkdownPreview source={content} />
          ) : activeTab?.viewMode === 'split' && isMarkdown ? (
            <div className="editor__split">
              <div className="editor__split-pane">
                <CodeMirrorEditor
                  ref={cmRef}
                  value={content}
                  fileName={activeName}
                  theme={theme}
                  wrap={wrap}
                  onChange={(next) => updateActiveTab({ content: next })}
                  onSave={() => void saveTab()}
                />
              </div>
              <div className="editor__split-pane editor__split-pane--preview">
                <MarkdownPreview source={content} />
              </div>
            </div>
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
      </div>

      <footer className="editor__status">
        <span className="mono">
          {activeTab?.filePath ?? 'Unsaved buffer'}
          {isDirty
            ? isLocalPath(activeTab?.filePath)
              ? ' (modified · Ctrl+S to save to PC)'
              : ' (modified)'
            : lastAutosaved && autosave && !isLocalPath(activeTab?.filePath)
              ? ` · Autosaved ${lastAutosaved}`
              : ''}
        </span>
        <span className="muted">
          Ln {linesCount} · {wordsCount} words · {content.length} chars · CodeMirror 6
        </span>
      </footer>

      {confirmCloseTabId && (() => {
        const closing = tabs.find((t) => t.id === confirmCloseTabId);
        const closingName = closing?.filePath
          ? isLocalPath(closing.filePath)
            ? basenameLocalPath(closing.filePath)
            : basename(closing.filePath)
          : 'Untitled';
        return (
          <ConfirmModal
            title={`Discard changes in ${closingName}?`}
            body="This tab has unsaved edits. Closing it now will discard those changes."
            confirmLabel="Discard & Close"
            onCancel={() => setConfirmCloseTabId(null)}
            onConfirm={() => {
              const targetId = confirmCloseTabId;
              setConfirmCloseTabId(null);
              forceCloseTab(targetId);
            }}
          />
        );
      })()}
    </div>
  );
}
