import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Code2,
  Columns2,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  Globe,
  Hash,
  History,
  PanelLeft,
  PenLine,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Terminal as TerminalIcon,
  WrapText,
  X,
} from 'lucide-react';

const LinuxConsole = lazy(() =>
  import('../components/LinuxConsole').then((m) => ({ default: m.LinuxConsole })),
);
import { CodeMirrorEditor, type CodeMirrorHandle } from '../components/CodeMirrorEditor';
import { detectLanguageLabel } from '../components/codeLanguages';
import { ConfirmModal } from '../components/ConfirmModal';
import { DiffModal } from '../components/DiffModal';
import { computeLineDiff } from './editor/diff';
import { EditorTreeBranch } from './editor/EditorTreeBranch';
import { MarkdownPreview } from './editor/MarkdownPreview';
import { markdownToStandaloneHtml } from '../kernel/htmlExport';
import { kernel } from '../kernel/kernel';
import {
  basenameLocalPath,
  isLocalPath,
  readLocalTextFile,
  writeLocalTextFile,
} from '../kernel/localMount';
import {
  listFileRevisions,
  renameFileRevisions,
  saveFileRevision,
  type FileRevision,
} from '../kernel/revisions';
import type { WindowState } from '../kernel/types';
import { basename, dirname, downloadBlob, joinPath, normalizePath } from '../kernel/vfs';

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
const EDITOR_TABS_KEY = 'akos_editor_tabs_v1';
const EDITOR_PREFS_KEY = 'akos_editor_prefs_v1';
const EDITOR_RECENT_KEY = 'akos_editor_recent_v1';
const LARGE_FILE_BYTES = 200 * 1024;

interface EditorPrefs {
  wrap: boolean;
  showLineNumbers: boolean;
  tabSize: 2 | 4;
}

function loadEditorPrefs(): EditorPrefs {
  try {
    const raw = window.localStorage.getItem(EDITOR_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<EditorPrefs>;
      return {
        wrap: typeof parsed.wrap === 'boolean' ? parsed.wrap : true,
        showLineNumbers: typeof parsed.showLineNumbers === 'boolean' ? parsed.showLineNumbers : true,
        tabSize: parsed.tabSize === 4 ? 4 : 2,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { wrap: true, showLineNumbers: true, tabSize: 2 };
}

function loadRecentFiles(): string[] {
  try {
    const raw = window.localStorage.getItem(EDITOR_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((p): p is string => typeof p === 'string' && !isLocalPath(p)).slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

interface SavedEditorTabs {
  paths: string[];
  activePath: string | null;
}

function loadInitialEditorTabs(launchPath: string | null): { tabs: EditorTab[]; activeId: string } {
  const initialTabs: EditorTab[] = [];
  let savedActivePath: string | null = null;

  try {
    const raw = window.localStorage.getItem(EDITOR_TABS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedEditorTabs;
      if (Array.isArray(parsed.paths)) {
        for (const p of parsed.paths.slice(0, 12)) {
          if (typeof p === 'string' && !isLocalPath(p) && kernel.vfs.exists(p)) {
            if (!initialTabs.some((t) => t.filePath === p)) {
              initialTabs.push(makeTab(p));
            }
          }
        }
      }
      if (typeof parsed.activePath === 'string') savedActivePath = parsed.activePath;
    }
  } catch {
    // Ignore storage errors
  }

  if (launchPath) {
    const existing = initialTabs.find((t) => t.filePath === launchPath);
    if (existing) return { tabs: initialTabs, activeId: existing.id };
    const launched = makeTab(launchPath);
    return { tabs: [...initialTabs, launched], activeId: launched.id };
  }

  if (initialTabs.length > 0) {
    const active = initialTabs.find((t) => t.filePath === savedActivePath) ?? initialTabs[0];
    return { tabs: initialTabs, activeId: active.id };
  }

  const blank = makeTab(null);
  return { tabs: [blank], activeId: blank.id };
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

export function Editor({ win, vfsVersion }: EditorProps) {
  const initState = useMemo(() => loadInitialEditorTabs(win.launchArgs?.filePath ?? null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [tabs, setTabs] = useState<EditorTab[]>(initState.tabs);
  const [activeId, setActiveId] = useState<string>(initState.activeId);
  const [prefs, setPrefs] = useState<EditorPrefs>(() => loadEditorPrefs());
  const [recentFiles, setRecentFiles] = useState<string[]>(() => loadRecentFiles());
  const wrap = prefs.wrap;
  const showLineNumbers = prefs.showLineNumbers;
  const tabSize = prefs.tabSize;
  const updatePrefs = (patch: Partial<EditorPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(EDITOR_PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };
  const launchFolder =
    win.launchArgs?.cwd && !isLocalPath(win.launchArgs.cwd) ? win.launchArgs.cwd : null;
  const [workspaceRoot, setWorkspaceRoot] = useState<string>(launchFolder ?? '/home/user');
  // VS Code behavior: single-file (or bare) launch opens clean with NO file tree;
  // opening a folder ("Open in Editor") opens the file tree scoped to that folder.
  const [showSidebar, setShowSidebar] = useState<boolean>(() => Boolean(launchFolder));
  const [showTerminal, setShowTerminal] = useState(false);
  const [termHeight, setTermHeight] = useState(210);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() =>
    launchFolder
      ? new Set([launchFolder])
      : new Set([
          '/home/user',
          '/home/user/Desktop',
          '/home/user/Documents',
          '/home/user/Documents/projects',
        ]),
  );
  const [selectedDir, setSelectedDir] = useState(launchFolder ?? '/home/user/Documents');
  const lastLaunchCwdRef = useRef<string | undefined>(win.launchArgs?.cwd);
  const lastTermCwdRef = useRef<string | null>(null);
  const [createKind, setCreateKind] = useState<'file' | 'folder' | null>(null);
  const [newEntryName, setNewEntryName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [revisions, setRevisions] = useState<FileRevision[]>([]);
  const [diffRevId, setDiffRevId] = useState<string | null>(null);
  const [showQuickOpen, setShowQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [quickIdx, setQuickIdx] = useState(0);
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
  const [confirmCloseWindow, setConfirmCloseWindow] = useState(false);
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

  const pendingLocalSig = tabs
    .filter((t) => t.loadingLocal && isLocalPath(t.filePath))
    .map((t) => `${t.id}:${t.filePath}`)
    .join('\0');

  useEffect(() => {
    if (!pendingLocalSig) return;
    const pending = tabs.filter((t) => t.loadingLocal && isLocalPath(t.filePath));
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingLocalSig]);

  useEffect(() => {
    const cwd = win.launchArgs?.cwd;
    if (!cwd || isLocalPath(cwd) || cwd === lastLaunchCwdRef.current) return;
    lastLaunchCwdRef.current = cwd;
    setWorkspaceRoot(cwd);
    setSelectedDir(cwd);
    setExpandedDirs((prev) => new Set(prev).add(cwd));
    setShowSidebar(true);
  }, [win.launchArgs?.cwd]);

  const toggleIntegratedTerminal = useCallback(() => {
    setShowTerminal((prev) => {
      const next = !prev;
      if (next) {
        const curFile = tabs.find((t) => t.id === activeId)?.filePath;
        const targetDir =
          workspaceRoot !== '/home/user'
            ? workspaceRoot
            : curFile && !isLocalPath(curFile) && curFile.startsWith('/home/user/')
              ? dirname(curFile)
              : '/home/user';
        if (lastTermCwdRef.current !== targetDir) {
          lastTermCwdRef.current = targetDir;
          kernel.linux.changeDirectory(targetDir);
        }
      }
      return next;
    });
  }, [activeId, tabs, workspaceRoot]);

  const handleTermResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = termHeight;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => {
      const dy = startY - ev.clientY;
      setTermHeight(Math.max(120, Math.min(440, startH + dy)));
    };
    const onUp = () => {
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // Already released
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  useEffect(() => {
    const titleLabel =
      !activeTab?.filePath && workspaceRoot !== '/home/user'
        ? basename(workspaceRoot)
        : activeName;
    kernel.setWindowTitle(win.id, `${isDirty ? '• ' : ''}${titleLabel} — Notes & Code`);
  }, [activeName, activeTab?.filePath, isDirty, win.id, workspaceRoot]);

  // Persist open VFS tab paths only when tab list or active path changes (never per keystroke)
  const tabPathsSig = tabs.map((t) => (t.filePath && !isLocalPath(t.filePath) ? t.filePath : '')).join('\0');
  useEffect(() => {
    try {
      const vfsPaths = tabPathsSig ? tabPathsSig.split('\0').filter(Boolean) : [];
      const payload: SavedEditorTabs = {
        paths: vfsPaths,
        activePath: activeTab?.filePath && !isLocalPath(activeTab.filePath) ? activeTab.filePath : null,
      };
      window.localStorage.setItem(EDITOR_TABS_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }, [tabPathsSig, activeTab?.filePath]);

  // Reload revision list when History drawer opens or active file changes
  useEffect(() => {
    if (!showHistory || !activeTab?.filePath || isLocalPath(activeTab.filePath)) {
      setRevisions([]);
      return;
    }
    let cancelled = false;
    void listFileRevisions(normalizePath(activeTab.filePath)).then((list) => {
      if (!cancelled) setRevisions(list);
    });
    return () => {
      cancelled = true;
    };
  }, [showHistory, activeTab?.filePath, lastAutosaved]);

  // Warn before unloading browser tab when any buffer has unsaved changes
  const anyDirty = tabs.some((t) => t.content !== t.savedContent);
  const anyDirtyRef = useRef(anyDirty);
  useEffect(() => {
    anyDirtyRef.current = anyDirty;
  }, [anyDirty]);
  useEffect(() => {
    return kernel.registerCloseGuard(win.id, () => {
      if (!anyDirtyRef.current) return true;
      setConfirmCloseWindow(true);
      return false;
    });
  }, [win.id]);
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
        void saveFileRevision(targetPath, snapshotContent);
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

  const renamingPathRef = useRef(renamingPath);
  const renameDraftRef = useRef(renameDraft);
  const selectedDirRef = useRef(selectedDir);
  const activeIdRef = useRef(activeId);
  renamingPathRef.current = renamingPath;
  renameDraftRef.current = renameDraft;
  selectedDirRef.current = selectedDir;
  activeIdRef.current = activeId;

  const toggleDir = useCallback((path: string) => {
    setSelectedDir(path);
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const kind = createKind;
    const raw = newEntryName.trim().replace(/[\\/]/g, '-');
    setCreateKind(null);
    setNewEntryName('');
    if (!raw || !kind) return;
    const dest = joinPath(selectedDir, raw);
    if (kind === 'folder') {
      await kernel.vfs.mkdir(dest, true);
      setExpandedDirs((prev) => new Set(prev).add(selectedDir).add(dest));
      setSelectedDir(dest);
      kernel.notify('Folder created', dest, 'success', 'editor');
      return;
    }
    if (!kernel.vfs.exists(dest)) {
      await kernel.vfs.writeFile(dest, raw.toLowerCase().endsWith('.md') ? `# ${raw.replace(/\.md$/i, '')}\n\n` : '');
    }
    setExpandedDirs((prev) => new Set(prev).add(selectedDir));
    openInTab(dest);
  };

  const startTreeRename = useCallback((path: string, currentName: string) => {
    setRenamingPath(path);
    setRenameDraft(currentName);
  }, []);

  const cancelTreeRename = useCallback(() => {
    setRenamingPath(null);
  }, []);

  const commitTreeRename = useCallback(async () => {
    const oldPath = renamingPathRef.current;
    if (!oldPath) return;
    const raw = renameDraftRef.current.trim().replace(/[\\/]/g, '-');
    setRenamingPath(null);
    if (!raw || raw === basename(oldPath)) return;
    const nextPath = joinPath(dirname(oldPath), raw);
    try {
      await kernel.vfs.rename(oldPath, nextPath);
      await renameFileRevisions(oldPath, nextPath);
      kernel.pushUndo({ kind: 'rename', from: oldPath, to: nextPath, label: basename(oldPath) });
      setTabs((prev) =>
        prev.map((t) => {
          if (t.filePath === oldPath) return { ...t, filePath: nextPath };
          if (t.filePath?.startsWith(`${oldPath}/`)) {
            return { ...t, filePath: nextPath + t.filePath.slice(oldPath.length) };
          }
          return t;
        }),
      );
      if (selectedDirRef.current === oldPath) setSelectedDir(nextPath);
      kernel.notify('Renamed', `${basename(oldPath)} → ${raw}`, 'success', 'editor');
    } catch (err) {
      kernel.notify('Rename failed', err instanceof Error ? err.message : String(err), 'error', 'editor');
    }
  }, []);

  const trashFromTree = useCallback(async (targetPath: string) => {
    try {
      const moved = await kernel.vfs.moveToTrash(targetPath);
      kernel.pushUndo({
        kind: 'trash',
        trashPath: moved.path,
        originalPath: targetPath,
        label: basename(targetPath),
      });
      setTabs((prev) => {
        const remaining = prev.filter(
          (t) => t.filePath !== targetPath && !t.filePath?.startsWith(`${targetPath}/`),
        );
        if (remaining.length === 0) {
          const blank = makeTab(null);
          setActiveId(blank.id);
          return [blank];
        }
        if (!remaining.some((t) => t.id === activeIdRef.current)) {
          setActiveId(remaining[0].id);
        }
        return remaining;
      });
      kernel.notify('Moved to Recycle Bin', `${basename(targetPath)} (Ctrl+Z in Files to undo)`, 'info', 'editor');
    } catch (err) {
      kernel.notify('Delete failed', err instanceof Error ? err.message : String(err), 'error', 'editor');
    }
  }, []);

  const handleCommitTreeRename = useCallback(() => {
    void commitTreeRename();
  }, [commitTreeRename]);

  const handleTrashFromTree = useCallback(
    (path: string) => {
      void trashFromTree(path);
    },
    [trashFromTree],
  );

  const updateActiveTab = (patch: Partial<EditorTab>) => {
    if (!activeTab) return;
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, ...patch } : t)));
  };

  const textFiles = useMemo(() => {
    if (!showOpen && !showQuickOpen) return [];
    return kernel.vfs
      .walk('/home/user')
      .filter(
        (n) =>
          n.type === 'file' &&
          !n.path.startsWith('/home/user/.trash') &&
          !n.hasBlob &&
          !n.content?.startsWith('data:'),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vfsVersion, showOpen, showQuickOpen]);

  const quickResults = useMemo(() => {
    if (!showQuickOpen) return [];
    const q = quickQuery.trim().toLowerCase();
    const list = q
      ? textFiles.filter((f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
      : textFiles;
    return list.slice(0, 14);
  }, [showQuickOpen, quickQuery, textFiles]);

  const activeDiffRev = showHistory && diffRevId ? revisions.find((r) => r.id === diffRevId) ?? null : null;
  const activeDiffLines = useMemo(
    () => (activeDiffRev ? computeLineDiff(activeDiffRev.content, activeTab?.content ?? '') : []),
    [activeDiffRev, activeTab?.content],
  );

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
    await saveFileRevision(norm, activeTab.content);
    if (showHistory) {
      setRevisions(await listFileRevisions(norm));
    }
    updateActiveTab({ filePath: norm, savedContent: activeTab.content });
    setShowSaveAs(false);
    kernel.notify('Saved', `Wrote ${norm}`, 'success', 'editor');
  };

  const recordRecent = useCallback((filePath: string) => {
    if (!filePath || isLocalPath(filePath)) return;
    setRecentFiles((prev) => {
      const next = [filePath, ...prev.filter((p) => p !== filePath)].slice(0, 8);
      try {
        window.localStorage.setItem(EDITOR_RECENT_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const openInTab = useCallback((path: string) => {
    recordRecent(path);
    setTabs((prev) => {
      const existing = prev.find((t) => t.filePath === path);
      if (existing) {
        setActiveId(existing.id);
        return prev;
      }
      const next = makeTab(path);
      setActiveId(next.id);
      return [...prev, next];
    });
    setShowOpen(false);
  }, [recordRecent]);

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
    // Wrap command so LinuxVmManager emits a clean exit-code notification via hidden OSC 9
    const wrapped = `( ${cmd} ); printf '\\033]9;AKOS_''EXIT:%s\\007' "$?"`;
    kernel.linux.runCommand(wrapped);
    kernel.notify('Running in Linux', basename(activeTab.filePath), 'info', 'terminal');
  };

  const exportToHost = () => {
    if (!activeTab) return;
    const blob = new Blob([activeTab.content], { type: 'text/plain;charset=utf-8' });
    const filename = activeTab.filePath
      ? isLocalPath(activeTab.filePath)
        ? basenameLocalPath(activeTab.filePath)
        : basename(activeTab.filePath)
      : 'akos-note.txt';
    downloadBlob(blob, filename);
  };

  const content = activeTab?.content ?? '';
  const isLargeFile = content.length > LARGE_FILE_BYTES;
  const langLabel = detectLanguageLabel(activeName);
  const linesCount = content === '' ? 1 : content.split('\n').length;
  const wordsCount = content.trim() === '' ? 0 : content.trim().split(/\s+/).length;

  const closeOtherTabs = () => {
    if (!activeTab) return;
    const hasDirtyOthers = tabs.some((t) => t.id !== activeTab.id && t.content !== t.savedContent);
    if (hasDirtyOthers) {
      kernel.notify('Unsaved tabs kept', 'Save or close modified tabs individually first.', 'warning', 'editor');
      setTabs((prev) => prev.filter((t) => t.id === activeTab.id || t.content !== t.savedContent));
      return;
    }
    setTabs([activeTab]);
  };

  return (
    <div
      className="editor"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void saveTab();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
          e.preventDefault();
          setQuickQuery('');
          setQuickIdx(0);
          setShowQuickOpen((v) => !v);
        } else if (e.ctrlKey && e.key === '`') {
          e.preventDefault();
          toggleIntegratedTerminal();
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
              title={tab.filePath ?? 'Unsaved buffer'}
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
        {tabs.length > 1 && (
          <button
            type="button"
            className="editor__tab-add"
            onClick={closeOtherTabs}
            title="Close other saved tabs"
            aria-label="Close other saved tabs"
          >
            <X size={12} />
          </button>
        )}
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
        <button
          type="button"
          className={`tool-btn ${showQuickOpen ? 'tool-btn--active' : ''}`}
          onClick={() => {
            setQuickQuery('');
            setQuickIdx(0);
            setShowQuickOpen((v) => !v);
          }}
          title="Quick open file (Ctrl+P)"
        >
          <Search size={13} />
          <span>Go</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${isDirty ? 'tool-btn--primary' : ''}`}
          onClick={() => void saveTab()}
          title="Save active file (Ctrl+S)"
        >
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
        {activeTab?.filePath && !isLocalPath(activeTab.filePath) && /\.html?$/i.test(activeTab.filePath) && (
          <>
            <button
              type="button"
              className="tool-btn tool-btn--primary"
              onClick={() => {
                void saveTab().then(() => {
                  kernel.openApp('browser', { filePath: activeTab.filePath! });
                });
              }}
              title="Live multi-file preview in AKOS Browser (bundles relative CSS/JS/images & auto-reloads on save)"
            >
              <Globe size={13} />
              <span>Preview</span>
            </button>
            <button
              type="button"
              className="tool-btn"
              onClick={() => kernel.openApp('playground', { filePath: activeTab.filePath! })}
              title="Preview this HTML file inside Web Playground"
            >
              <Code2 size={13} />
              <span>Playground</span>
            </button>
          </>
        )}
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            const base = activeName.replace(/\.[^.]+$/, '') || 'note';
            const htmlDoc = markdownToStandaloneHtml(base, content);
            downloadBlob(new Blob([htmlDoc], { type: 'text/html;charset=utf-8' }), `${base}.html`);
            kernel.notify('Exported HTML', `Downloaded ${base}.html.`, 'success', 'editor');
          }}
          title="Export this note as a standalone offline .html page"
        >
          <Download size={13} />
          <span>HTML</span>
        </button>
        <button
          type="button"
          className="tool-btn"
          onClick={() => setShowDiff(true)}
          title="Compare two files side by side"
        >
          <ArrowLeftRight size={13} />
          <span>Compare</span>
        </button>
        <div className="explorer__spacer" />
        {activeTab?.filePath && !isLocalPath(activeTab.filePath) && (
          <button
            type="button"
            className={`tool-btn ${showHistory ? 'tool-btn--active' : ''}`}
            onClick={() => {
              setShowHistory((v) => !v);
              setShowOpen(false);
              setShowSaveAs(false);
            }}
            title="View file revision history"
          >
            <History size={13} />
            <span>History</span>
          </button>
        )}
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
          className={`tool-btn ${showLineNumbers ? 'tool-btn--active' : ''}`}
          onClick={() => updatePrefs({ showLineNumbers: !showLineNumbers })}
          title="Toggle line numbers"
          aria-label="Toggle line numbers"
          aria-pressed={showLineNumbers}
        >
          <Hash size={13} />
        </button>
        <button
          type="button"
          className="tool-btn"
          onClick={() => updatePrefs({ tabSize: tabSize === 2 ? 4 : 2 })}
          title={`Indentation: ${tabSize} spaces (click to switch)`}
          aria-label={`Tab size ${tabSize} spaces`}
        >
          <span className="mono">{tabSize}sp</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${wrap ? 'tool-btn--active' : ''}`}
          onClick={() => updatePrefs({ wrap: !wrap })}
          title="Toggle line wrap"
          aria-label="Toggle line wrap"
          aria-pressed={wrap}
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
        <button
          type="button"
          className={`tool-btn ${showTerminal ? 'tool-btn--active' : ''}`}
          onClick={toggleIntegratedTerminal}
          title="Toggle integrated Alpine Linux terminal (Ctrl+`)"
          aria-pressed={showTerminal}
        >
          <TerminalIcon size={13} />
          <span>Terminal</span>
        </button>
        <button type="button" className="tool-btn" onClick={exportToHost} title="Download to PC">
          <Download size={14} />
        </button>
      </div>

      {isLargeFile && (
        <div className="editor__large-banner" role="status">
          <span>
            Large file ({Math.round(content.length / 1024)} KB) — disabling wrap or autosave keeps typing responsive.
          </span>
          {wrap && (
            <button type="button" className="tool-btn" onClick={() => updatePrefs({ wrap: false })}>
              Disable Wrap
            </button>
          )}
          {autosave && !isLocalPath(activeTab?.filePath) && (
            <button type="button" className="tool-btn" onClick={toggleAutosave}>
              Pause Autosave
            </button>
          )}
        </div>
      )}

      {showOpen && (
        <div className="editor__drawer">
          {recentFiles.filter((p) => kernel.vfs.exists(p)).length > 0 && (
            <>
              <div className="editor__drawer-title">Recent Files</div>
              <div className="editor__file-list" style={{ marginBottom: 8 }}>
                {recentFiles
                  .filter((p) => kernel.vfs.exists(p))
                  .map((p) => (
                    <button
                      key={`rec-${p}`}
                      type="button"
                      className="editor__file-item"
                      onClick={() => openInTab(p)}
                    >
                      <span>{basename(p)}</span>
                      <span className="muted mono">{p}</span>
                    </button>
                  ))}
              </div>
            </>
          )}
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

      {showQuickOpen && (
        <form
          className="editor__drawer editor__quick-open"
          onSubmit={(e) => {
            e.preventDefault();
            const chosen = quickResults[quickIdx];
            if (chosen) {
              openInTab(chosen.path);
              setShowQuickOpen(false);
            }
          }}
        >
          <div className="editor__drawer-title">Quick Open (Ctrl+P) — type filename or path</div>
          <input
            type="text"
            className="akos-modal__input"
            value={quickQuery}
            autoFocus
            placeholder="e.g. Welcome.md or projects/hello.js"
            onChange={(e) => {
              setQuickQuery(e.target.value);
              setQuickIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setShowQuickOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setQuickIdx((i) => Math.min(Math.max(0, quickResults.length - 1), i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setQuickIdx((i) => Math.max(0, i - 1));
              }
            }}
          />
          <div className="editor__file-list">
            {quickResults.length === 0 ? (
              <div className="muted small">No matching text files in /home/user.</div>
            ) : (
              quickResults.map((f, idx) => (
                <button
                  key={f.path}
                  type="button"
                  className={`editor__file-item ${idx === quickIdx ? 'editor__file-item--active' : ''}`}
                  onClick={() => {
                    openInTab(f.path);
                    setShowQuickOpen(false);
                  }}
                >
                  <span>{f.name}</span>
                  <span className="muted mono">{f.path}</span>
                </button>
              ))
            )}
          </div>
        </form>
      )}

      {showHistory && (
        <div className="editor__drawer">
          <div className="editor__drawer-title">
            Revision History — {activeTab?.filePath}
          </div>
          {revisions.length === 0 ? (
            <div className="muted small">
              No saved revisions yet. Edit and save this file to capture snapshots.
            </div>
          ) : (
            <div className="editor__file-list">
              {revisions.map((rev) => (
                <div key={rev.id} className="editor__file-item">
                  <span>
                    {new Date(rev.savedAt).toLocaleString()}
                    <span className="muted mono"> · {rev.size} B</span>
                  </span>
                  <span style={{ display: 'inline-flex', gap: 6 }}>
                    <button
                      type="button"
                      className={`tool-btn ${diffRevId === rev.id ? 'tool-btn--active' : ''}`}
                      onClick={() => setDiffRevId((cur) => (cur === rev.id ? null : rev.id))}
                    >
                      <span>{diffRevId === rev.id ? 'Hide Diff' : 'Diff'}</span>
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      onClick={() => {
                        updateActiveTab({ content: rev.content });
                        setShowHistory(false);
                        setDiffRevId(null);
                        kernel.notify('Revision restored', 'Press Save (or wait for Autosave) to keep it.', 'info', 'editor');
                      }}
                    >
                      <RotateCcw size={11} />
                      <span>Restore</span>
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
          {activeDiffRev && (
            <div className="editor__diff" aria-label="Revision diff preview">
              {activeDiffLines.map((line, i) => (
                <div key={i} className={`diff-line diff-line--${line.kind}`}>
                  <span className="diff-sign">
                    {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                  </span>
                  <span>{line.text || '\u00a0'}</span>
                </div>
              ))}
            </div>
          )}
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
              <span title={`Folder root: ${workspaceRoot} (new items create in ${selectedDir})`}>
                {basename(workspaceRoot) || 'Home'}
              </span>
              <span className="editor-tree__head-btns">
                {workspaceRoot !== '/home/user' && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Show all of /home/user"
                    onClick={() => {
                      setWorkspaceRoot('/home/user');
                      setSelectedDir('/home/user');
                    }}
                  >
                    <FolderOpen size={13} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  title={`New file in ${selectedDir}`}
                  onClick={() => {
                    setCreateKind('file');
                    setNewEntryName('note.md');
                  }}
                >
                  <FilePlus2 size={13} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={`New folder in ${selectedDir}`}
                  onClick={() => {
                    setCreateKind('folder');
                    setNewEntryName('new-folder');
                  }}
                >
                  <FolderPlus size={13} />
                </button>
              </span>
            </div>
            {createKind && (
              <form className="editor-tree__new" onSubmit={(e) => void handleQuickCreate(e)}>
                <input
                  type="text"
                  value={newEntryName}
                  onChange={(e) => setNewEntryName(e.target.value)}
                  placeholder={createKind === 'folder' ? 'folder-name' : 'file.md'}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setCreateKind(null);
                  }}
                />
              </form>
            )}
            <div className="editor-tree__list">
              <EditorTreeBranch
                dirPath={workspaceRoot}
                depth={0}
                expanded={expandedDirs}
                activePath={activeTab?.filePath ?? null}
                selectedDir={selectedDir}
                renamingPath={renamingPath}
                renameDraft={renameDraft}
                vfsVersion={vfsVersion}
                onToggleDir={toggleDir}
                onOpenFile={openInTab}
                onStartRename={startTreeRename}
                onRenameDraftChange={setRenameDraft}
                onCommitRename={handleCommitTreeRename}
                onCancelRename={cancelTreeRename}
                onTrashNode={handleTrashFromTree}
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
                  showLineNumbers={showLineNumbers}
                  tabSize={tabSize}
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
              showLineNumbers={showLineNumbers}
              tabSize={tabSize}
              onChange={(next) => updateActiveTab({ content: next })}
              onSave={() => void saveTab()}
            />
          )}
        </div>
      </div>

      {showTerminal && (
        <section
          className="editor__terminal"
          style={{ height: termHeight }}
          aria-label="Integrated terminal"
        >
          <div
            className="editor__term-resize"
            onPointerDown={handleTermResizeStart}
            title="Drag to resize terminal panel"
          />
          <div className="editor__term-head">
            <TerminalIcon size={12} />
            <span>TERMINAL · Alpine Linux</span>
            <div className="explorer__spacer" />
            <button
              type="button"
              className="icon-btn"
              title="Open in standalone Terminal window"
              aria-label="Pop out terminal"
              onClick={() => kernel.openApp('terminal', { tab: 'linux' })}
            >
              <ExternalLink size={12} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Close terminal panel (Ctrl+`)"
              aria-label="Close integrated terminal"
              onClick={() => setShowTerminal(false)}
            >
              <X size={13} />
            </button>
          </div>
          <div className="editor__term-body">
            <Suspense
              fallback={
                <div className="app-loading app-loading--dark" role="status">
                  <span className="app-loading__dot" />
                  <span>Loading Linux console…</span>
                </div>
              }
            >
              <LinuxConsole fontSize={12} systemTheme={theme} />
            </Suspense>
          </div>
        </section>
      )}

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
        <span className="muted editor__meta">
          {langLabel} · {tabSize}sp · Ln {linesCount} · {wordsCount}w · {content.length}c
        </span>
      </footer>

      {showDiff && (
        <DiffModal
          initialLeft={
            activeTab?.filePath && !isLocalPath(activeTab.filePath) ? activeTab.filePath : undefined
          }
          onClose={() => setShowDiff(false)}
        />
      )}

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
      {confirmCloseWindow && (
        <ConfirmModal
          title="Discard unsaved changes?"
          body="One or more open tabs have unsaved edits. Closing this Editor window will discard them."
          confirmLabel="Discard & Close"
          onCancel={() => setConfirmCloseWindow(false)}
          onConfirm={() => {
            setConfirmCloseWindow(false);
            anyDirtyRef.current = false;
            kernel.closeWindow(win.id);
          }}
        />
      )}
    </div>
  );
}
