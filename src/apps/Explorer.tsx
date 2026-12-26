import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Download,
  DownloadCloud,
  FilePlus2,
  FileSearch,
  FolderPlus,
  HardDrive,
  Home,
  Image as ImageIcon,
  Laptop,
  LayoutGrid,
  List,
  Monitor,
  PanelRight,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Star,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { ArchiveModal } from '../components/ArchiveModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { ContextMenu } from '../components/ContextMenu';
import { ExplorerPreviewPane } from '../components/ExplorerPreviewPane';
import { UrlImportModal } from '../components/UrlImportModal';
import { FileTypeIcon } from '../components/AppIcon';
import { isAudioFile, isImageFile, isPdfFile, isVideoFile } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import { getStarredPaths, isStarredPath, toggleStarredPath } from '../kernel/starred';
import {
  LOCAL_ROOT_PATH,
  basenameLocalPath,
  createLocalFile,
  createLocalFolder,
  deleteLocalEntry,
  dirnameLocalPath,
  downloadLocalFileToHost,
  getLocalMountInfo,
  getPendingLocalFolderName,
  isLocalMountSupported,
  isLocalPath,
  joinLocalPath,
  listLocalDir,
  mountLocalFolder,
  preloadPendingLocalFolder,
  reconnectLocalFolder,
  subscribeLocalMount,
  unmountLocalFolder,
  type LocalMountInfo,
} from '../kernel/localMount';
import type { ContextMenuEntry, VfsNode, WindowState } from '../kernel/types';
import {
  TRASH_DIR,
  basename,
  dirname,
  downloadFolderAsZip,
  downloadVfsNodeToHostAsync,
  formatBytes,
  importHostFilesToVfs,
  joinPath,
} from '../kernel/vfs';

interface ExplorerProps {
  win: WindowState;
  vfsVersion: number;
}

const AKOS_DRAG_MIME = 'application/x-akos-paths';

const SIDEBAR_ITEMS = [
  { label: 'Desktop', path: '/home/user/Desktop', icon: Monitor },
  { label: 'Documents', path: '/home/user/Documents', icon: Home },
  { label: 'Pictures', path: '/home/user/Pictures', icon: ImageIcon },
  { label: 'Downloads', path: '/home/user/Downloads', icon: Download },
  { label: 'Home', path: '/home/user', icon: Home },
  { label: 'Root (/)', path: '/', icon: HardDrive },
  { label: 'Linux Mount', path: '/mnt/linux', icon: Server },
  { label: 'Recycle Bin', path: TRASH_DIR, icon: Trash2 },
];

export function Explorer({ win, vfsVersion }: ExplorerProps) {
  const initialDir = win.launchArgs?.cwd ?? '/home/user';
  const [history, setHistory] = useState<string[]>([initialDir]);
  const [histIdx, setHistIdx] = useState(0);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [sortKey, setSortKey] = useState<'name' | 'size' | 'date'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [filter, setFilter] = useState('');
  const [contentSearch, setContentSearch] = useState(false);
  const [showUrlImport, setShowUrlImport] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [lastSelectedPath, setLastSelectedPath] = useState<string | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [confirmLocalDelete, setConfirmLocalDelete] = useState<string[] | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [archiveNode, setArchiveNode] = useState<VfsNode | null>(null);
  const [starred, setStarred] = useState<string[]>(() => getStarredPaths());
  const [localMount, setLocalMount] = useState<LocalMountInfo | null>(() => getLocalMountInfo());
  const [pendingLocalName, setPendingLocalName] = useState<string | null>(() =>
    getPendingLocalFolderName(),
  );
  const [localEntries, setLocalEntries] = useState<VfsNode[]>([]);
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localTick, setLocalTick] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const cwd = history[histIdx] ?? '/home/user';
  const inLocal = isLocalPath(cwd);
  const inVirtual = cwd === 'virtual:starred' || cwd === 'virtual:recent';
  const inTrash = !inLocal && !inVirtual && (cwd === TRASH_DIR || cwd.startsWith(`${TRASH_DIR}/`));
  const clipboard = kernel.getSnapshot().clipboard;

  useEffect(() => {
    void preloadPendingLocalFolder();
    return subscribeLocalMount(() => {
      const info = getLocalMountInfo();
      setLocalMount(info);
      setPendingLocalName(getPendingLocalFolderName());
      if (!info) {
        setLocalEntries([]);
        setLocalError(null);
      }
    });
  }, []);

  useEffect(() => {
    if (inLocal && !localMount) {
      setHistory(['/home/user']);
      setHistIdx(0);
      return;
    }
    if (!inLocal) return;
    let cancelled = false;
    setLocalLoading(true);
    setLocalError(null);
    void listLocalDir(cwd)
      .then((list) => {
        if (!cancelled) {
          setLocalEntries(list);
          setLocalLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLocalEntries([]);
          setLocalError(err instanceof Error ? err.message : String(err));
          setLocalLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, inLocal, localMount, localTick]);

  const entries = useMemo<VfsNode[]>(() => {
    let base: VfsNode[];
    if (cwd === 'virtual:starred') {
      base = starred
        .map((p) => kernel.vfs.stat(p))
        .filter((n): n is VfsNode => Boolean(n));
    } else if (cwd === 'virtual:recent') {
      try {
        base = kernel.vfs
          .walk('/home/user')
          .filter((n) => n.type === 'file' && !n.path.startsWith(`${TRASH_DIR}/`))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 25);
      } catch {
        return [];
      }
    } else if (inLocal) {
      base = localEntries;
    } else {
      try {
        base = kernel.vfs
          .readdir(cwd)
          .filter((item) => !(cwd === TRASH_DIR && item.name === '.manifest.json'));
      } catch {
        return [];
      }
    }
    const q = filter.trim().toLowerCase();
    const filtered = !q
      ? base
      : contentSearch && !inLocal
        ? kernel.vfs
            .walk(inVirtual ? '/home/user' : cwd)
            .filter((item) => {
              if (item.path.startsWith(`${TRASH_DIR}/`) && !inTrash) return false;
              if (item.name.toLowerCase().includes(q)) return true;
              if (item.type === 'file' && !item.hasBlob && item.size <= 512 * 1024) {
                return (item.content ?? '').toLowerCase().includes(q);
              }
              return false;
            })
        : base.filter((item) => item.name.toLowerCase().includes(q));
    const mul = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      if (sortKey === 'size') {
        return (a.size - b.size) * mul || a.name.localeCompare(b.name);
      }
      if (sortKey === 'date') {
        return (a.updatedAt - b.updatedAt) * mul || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * mul;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, inLocal, inVirtual, inTrash, localEntries, vfsVersion, filter, contentSearch, sortKey, sortDir, starred]);

  const toggleSort = (nextKey: 'name' | 'size' | 'date') => {
    if (sortKey === nextKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'name' ? 'asc' : 'desc');
    }
  };

  const navigate = (nextPath: string) => {
    if (nextPath === cwd) return;
    const isVirt = nextPath === 'virtual:starred' || nextPath === 'virtual:recent';
    if (!isVirt && !isLocalPath(nextPath) && !kernel.vfs.exists(nextPath)) return;
    const nextHist = history.slice(0, histIdx + 1);
    nextHist.push(nextPath);
    setHistory(nextHist);
    setHistIdx(nextHist.length - 1);
    setSelectedPaths([]);
    setLastSelectedPath(null);
    setRenamingPath(null);
    setFilter('');
    const titleBase =
      nextPath === 'virtual:starred'
        ? 'Starred'
        : nextPath === 'virtual:recent'
          ? 'Recent'
          : isLocalPath(nextPath)
            ? basenameLocalPath(nextPath)
            : basename(nextPath) === '/'
              ? 'Root'
              : basename(nextPath);
    kernel.setWindowTitle(win.id, `${titleBase} — File Explorer`);
  };

  const handleMountLocal = async () => {
    if (!isLocalMountSupported()) {
      kernel.notify(
        'Browser unsupported',
        'Mounting a real PC folder uses the File System Access API (Chrome, Edge, Chromium over HTTPS or localhost). You can still drag files in or click Import.',
        'warning',
        'explorer',
      );
      return;
    }
    try {
      const info = await mountLocalFolder();
      if (info) {
        kernel.notify(
          'PC folder mounted',
          `Browsing ${info.name}. Edits save directly back to disk.`,
          'success',
          'explorer',
        );
        navigate(info.rootPath);
      }
    } catch (err) {
      kernel.notify('Mount failed', err instanceof Error ? err.message : String(err), 'error', 'explorer');
    }
  };

  const goBack = () => {
    if (histIdx > 0) setHistIdx(histIdx - 1);
  };
  const goForward = () => {
    if (histIdx < history.length - 1) setHistIdx(histIdx + 1);
  };
  const goUp = () => {
    if (inLocal) {
      if (cwd !== LOCAL_ROOT_PATH) navigate(dirnameLocalPath(cwd));
    } else if (cwd !== '/') {
      navigate(dirname(cwd));
    }
  };

  const selectItem = (e: React.MouseEvent, node: VfsNode) => {
    e.stopPropagation();
    if (e.shiftKey && lastSelectedPath) {
      const a = entries.findIndex((item) => item.path === lastSelectedPath);
      const b = entries.findIndex((item) => item.path === node.path);
      if (a >= 0 && b >= 0) {
        const [start, end] = a < b ? [a, b] : [b, a];
        setSelectedPaths(entries.slice(start, end + 1).map((item) => item.path));
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSelectedPaths((prev) =>
        prev.includes(node.path) ? prev.filter((p) => p !== node.path) : [...prev, node.path],
      );
    } else {
      setSelectedPaths([node.path]);
    }
    setLastSelectedPath(node.path);
  };

  const createFolder = async () => {
    if (inLocal) {
      const names = new Set(localEntries.map((n) => n.name));
      let idx = 1;
      let candidate = 'New Folder';
      while (names.has(candidate)) {
        idx += 1;
        candidate = `New Folder ${idx}`;
      }
      try {
        await createLocalFolder(cwd, candidate);
        setLocalTick((t) => t + 1);
        kernel.notify('Folder created', `Created ${candidate} on disk.`, 'success', 'explorer');
      } catch (err) {
        kernel.notify('Create failed', err instanceof Error ? err.message : String(err), 'error', 'explorer');
      }
      return;
    }
    let idx = 1;
    let candidate = joinPath(cwd, 'New Folder');
    while (kernel.vfs.exists(candidate)) {
      idx += 1;
      candidate = joinPath(cwd, `New Folder ${idx}`);
    }
    await kernel.vfs.mkdir(candidate, true);
    setSelectedPaths([candidate]);
    setRenamingPath(candidate);
    setRenameValue(basename(candidate));
  };

  const createFile = async () => {
    if (inLocal) {
      const names = new Set(localEntries.map((n) => n.name));
      let idx = 1;
      let candidate = 'untitled.txt';
      while (names.has(candidate)) {
        idx += 1;
        candidate = `untitled-${idx}.txt`;
      }
      try {
        await createLocalFile(cwd, candidate);
        setLocalTick((t) => t + 1);
        kernel.notify('File created', `Created ${candidate} on disk.`, 'success', 'explorer');
      } catch (err) {
        kernel.notify('Create failed', err instanceof Error ? err.message : String(err), 'error', 'explorer');
      }
      return;
    }
    let idx = 1;
    let candidate = joinPath(cwd, 'untitled.txt');
    while (kernel.vfs.exists(candidate)) {
      idx += 1;
      candidate = joinPath(cwd, `untitled-${idx}.txt`);
    }
    await kernel.vfs.writeFile(candidate, '');
    setSelectedPaths([candidate]);
    setRenamingPath(candidate);
    setRenameValue(basename(candidate));
  };

  const commitRename = async () => {
    if (!renamingPath) return;
    const trimmed = renameValue.trim();
    const oldPath = renamingPath;
    setRenamingPath(null);
    if (!trimmed || trimmed.includes('/') || trimmed === basename(oldPath)) return;
    try {
      const next = await kernel.vfs.rename(oldPath, joinPath(dirname(oldPath), trimmed));
      kernel.pushUndo({ kind: 'rename', from: oldPath, to: next.path, label: basename(oldPath) });
      setSelectedPaths([next.path]);
    } catch (err) {
      kernel.notify('Rename failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const deletePaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    if (inLocal) {
      setConfirmLocalDelete(paths);
      return;
    }
    try {
      for (const p of paths) {
        if (inTrash) {
          await kernel.vfs.deleteFromTrash(p);
        } else if (p.startsWith('/home/user/') && p !== TRASH_DIR) {
          const moved = await kernel.vfs.moveToTrash(p);
          kernel.pushUndo({ kind: 'trash', trashPath: moved.path, originalPath: p, label: basename(p) });
        } else {
          await kernel.vfs.delete(p, true);
        }
      }
      setSelectedPaths([]);
      kernel.notify(
        inTrash ? 'Deleted permanently' : 'Moved to Recycle Bin',
        `${paths.length} item${paths.length === 1 ? '' : 's'} ${inTrash ? 'removed' : 'moved to Recycle Bin'}.`,
        'info',
        'explorer',
      );
    } catch (err) {
      kernel.notify('Delete failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const restoreNode = async (node: VfsNode) => {
    try {
      const restored = await kernel.vfs.restoreFromTrash(node.path);
      setSelectedPaths([]);
      kernel.notify('Restored', `Restored to ${restored.path}`, 'success', 'explorer');
    } catch (err) {
      kernel.notify('Restore failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const emptyTrash = async () => {
    const count = await kernel.vfs.emptyTrash();
    setSelectedPaths([]);
    kernel.notify(
      'Recycle Bin emptied',
      count > 0 ? `Permanently removed ${count} item${count === 1 ? '' : 's'}.` : 'Already empty.',
      'info',
      'explorer',
    );
  };

  const restoreAllTrash = async () => {
    const list = kernel.vfs.readdir(TRASH_DIR).filter((n) => n.name !== '.manifest.json');
    for (const item of list) {
      await kernel.vfs.restoreFromTrash(item.path);
    }
    setSelectedPaths([]);
    kernel.notify('Restored all', `Restored ${list.length} item${list.length === 1 ? '' : 's'}.`, 'success', 'explorer');
  };

  const importFiles = async (fileList: FileList | File[]) => {
    const count = await importHostFilesToVfs(kernel.vfs, cwd, fileList);
    if (count === 0) return;
    kernel.notify(
      'Imported files',
      `Copied ${count} file${count === 1 ? '' : 's'} into ${cwd}`,
      'success',
      'explorer',
    );
  };

  const confirmDeleteLocal = async (paths: string[]) => {
    try {
      for (const p of paths) {
        await deleteLocalEntry(p);
      }
      setSelectedPaths([]);
      setLocalTick((t) => t + 1);
      kernel.notify(
        'Deleted from disk',
        `Removed ${paths.length} item${paths.length === 1 ? '' : 's'} from your PC folder.`,
        'info',
        'explorer',
      );
    } catch (err) {
      kernel.notify('Delete failed', err instanceof Error ? err.message : String(err), 'error', 'explorer');
    }
  };

  const openNode = (node: VfsNode) => {
    if (node.type === 'directory') {
      navigate(node.path);
    } else if (isLocalPath(node.path)) {
      const lower = node.path.toLowerCase();
      if (isImageFile(lower) || isAudioFile(lower) || isVideoFile(lower) || isPdfFile(lower)) {
        kernel.openApp('gallery', { filePath: node.path });
      } else {
        kernel.openApp('editor', { filePath: node.path });
      }
    } else if (/\.zip$/i.test(node.name)) {
      setArchiveNode(node);
    } else {
      kernel.openPath(node.path);
    }
  };

  const handleDragStartItem = (e: React.DragEvent, node: VfsNode) => {
    const paths = selectedPaths.includes(node.path) ? selectedPaths : [node.path];
    e.dataTransfer.setData(AKOS_DRAG_MIME, JSON.stringify(paths));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnDir = async (e: React.DragEvent, targetDir: string) => {
    setDropTargetDir(null);
    setDragOver(false);
    const internal = e.dataTransfer.getData(AKOS_DRAG_MIME);
    if (internal) {
      e.preventDefault();
      e.stopPropagation();
      try {
        const paths = JSON.parse(internal) as string[];
        await kernel.movePathsToDir(paths, targetDir);
        setSelectedPaths([]);
      } catch {
        // Ignore malformed drag payload
      }
      return;
    }
    if (e.dataTransfer.files?.length) {
      e.preventDefault();
      e.stopPropagation();
      const count = await importHostFilesToVfs(kernel.vfs, targetDir, e.dataTransfer.files);
      kernel.notify(
        'Imported files',
        `Copied ${count} file${count === 1 ? '' : 's'} into ${targetDir}`,
        'success',
        'explorer',
      );
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedPaths.length > 0 && !inTrash && !inLocal) {
      e.preventDefault();
      kernel.setClipboard('copy', selectedPaths);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && selectedPaths.length > 0 && !inTrash && !inLocal) {
      e.preventDefault();
      kernel.setClipboard('cut', selectedPaths);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !inTrash && !inLocal) {
      e.preventDefault();
      void kernel.pasteClipboard(cwd);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSelectedPaths(entries.map((item) => item.path));
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inLocal) {
      e.preventDefault();
      void kernel.undoLastFileOp();
    } else if (e.key === 'Delete' && selectedPaths.length > 0) {
      e.preventDefault();
      void deletePaths(selectedPaths);
    } else if (
      e.key === ' ' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      selectedPaths.length > 0 &&
      (e.target as HTMLElement).tagName !== 'BUTTON'
    ) {
      e.preventDefault();
      setShowPreview((p) => !p);
    } else if (e.key === 'F2' && selectedPaths.length === 1 && !inTrash && !inLocal) {
      e.preventDefault();
      const target = selectedPaths[0];
      setRenamingPath(target);
      setRenameValue(basename(target));
    }
  };

  const openNodeMenu = (e: React.MouseEvent, node: VfsNode) => {
    e.preventDefault();
    e.stopPropagation();
    const activePaths = selectedPaths.includes(node.path) ? selectedPaths : [node.path];
    if (!selectedPaths.includes(node.path)) setSelectedPaths([node.path]);
    if (inLocal) {
      setMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          { id: 'open', label: 'Open', onSelect: () => openNode(node) },
          ...(node.type === 'file'
            ? [
                {
                  id: 'download-local',
                  label: 'Download Copy',
                  onSelect: () => void downloadLocalFileToHost(node.path),
                },
              ]
            : []),
          {
            id: 'delete-local',
            label: activePaths.length > 1 ? `Delete ${activePaths.length} from Disk` : 'Delete from Disk',
            danger: true,
            dividerBefore: true,
            onSelect: () => setConfirmLocalDelete(activePaths),
          },
        ],
      });
      return;
    }
    if (inTrash) {
      setMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          { id: 'restore', label: 'Restore', onSelect: () => void restoreNode(node) },
          {
            id: 'del-perm',
            label: 'Delete Permanently',
            danger: true,
            dividerBefore: true,
            onSelect: () => void deletePaths(activePaths),
          },
        ],
      });
      return;
    }
    const items: ContextMenuEntry[] = [
      { id: 'open', label: 'Open', onSelect: () => openNode(node) },
      {
        id: 'star',
        label: isStarredPath(node.path) ? 'Remove from Starred' : 'Add to Starred',
        onSelect: () => setStarred(toggleStarredPath(node.path)),
      },
      ...(node.type === 'file'
        ? [
            ...(/\.zip$/i.test(node.name)
              ? [
                  {
                    id: 'inspect-zip',
                    label: 'Inspect / Extract ZIP',
                    onSelect: () => setArchiveNode(node),
                  },
                ]
              : []),
            ...(/\.html?$/i.test(node.name)
              ? [
                  {
                    id: 'open-playground',
                    label: 'Open in Playground',
                    onSelect: () => kernel.openApp('playground', { filePath: node.path }),
                  },
                ]
              : []),
            ...(!/\.(png|jpg|jpeg|webp|gif|pdf|zip|gz|tgz|wasm|bin|mp3|mp4|webm|ogg)$/i.test(node.name)
              ? [
                  {
                    id: 'compare-file',
                    label: 'Compare with…',
                    onSelect: () =>
                      window.dispatchEvent(
                        new CustomEvent('akos:open-diff', { detail: { left: node.path } }),
                      ),
                  },
                ]
              : []),
            {
              id: 'download',
              label: 'Download to PC',
              onSelect: () => {
                void downloadVfsNodeToHostAsync(kernel.vfs, node).then(() => {
                  kernel.notify('Downloaded', `Saved ${node.name} to your computer.`, 'success', 'explorer');
                });
              },
            },
          ]
        : [
            {
              id: 'download-zip',
              label: 'Download as ZIP',
              onSelect: () => {
                void downloadFolderAsZip(kernel.vfs, node.path).then((count) => {
                  kernel.notify(
                    'ZIP downloaded',
                    `Packed ${count} file${count === 1 ? '' : 's'} into ${node.name}.zip.`,
                    'success',
                    'explorer',
                  );
                });
              },
            },
          ]),
      {
        id: 'copy',
        label: activePaths.length > 1 ? `Copy (${activePaths.length})` : 'Copy',
        shortcut: 'Ctrl+C',
        dividerBefore: true,
        onSelect: () => kernel.setClipboard('copy', activePaths),
      },
      {
        id: 'cut',
        label: activePaths.length > 1 ? `Cut (${activePaths.length})` : 'Cut',
        shortcut: 'Ctrl+X',
        onSelect: () => kernel.setClipboard('cut', activePaths),
      },
      ...(node.type === 'directory'
        ? [
            {
              id: 'open-editor',
              label: 'Open in Editor',
              onSelect: () => kernel.openApp('editor', { cwd: node.path }),
            },
          ]
        : []),
      {
        id: 'term',
        label: 'Open in Terminal',
        dividerBefore: node.type === 'file',
        onSelect: () =>
          kernel.openApp('terminal', { cwd: node.type === 'directory' ? node.path : cwd }),
      },
      {
        id: 'rename',
        label: 'Rename',
        onSelect: () => {
          setRenamingPath(node.path);
          setRenameValue(node.name);
        },
      },
      {
        id: 'duplicate',
        label: 'Duplicate',
        onSelect: () => {
          const copyName =
            node.type === 'file' ? `copy-${node.name}` : `${node.name}-copy`;
          void kernel.vfs.copy(node.path, joinPath(cwd, copyName));
        },
      },
      {
        id: 'delete',
        label: activePaths.length > 1 ? `Move ${activePaths.length} to Trash` : 'Move to Recycle Bin',
        danger: true,
        dividerBefore: true,
        onSelect: () => void deletePaths(activePaths),
      },
    ];
    setMenu({ x: e.clientX, y: e.clientY, entries: items });
  };

  const openBgMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        { id: 'nf', label: 'New File', onSelect: () => void createFile() },
        { id: 'nd', label: 'New Folder', onSelect: () => void createFolder() },
        ...(clipboard && clipboard.paths.length > 0 && !inTrash
          ? [
              {
                id: 'paste',
                label: `Paste (${clipboard.paths.length})`,
                shortcut: 'Ctrl+V',
                dividerBefore: true,
                onSelect: () => void kernel.pasteClipboard(cwd),
              },
            ]
          : []),
        {
          id: 'imp',
          label: 'Import from Computer…',
          dividerBefore: true,
          onSelect: () => fileInputRef.current?.click(),
        },
        {
          id: 'open-editor-bg',
          label: 'Open Folder in Editor',
          dividerBefore: true,
          onSelect: () => kernel.openApp('editor', { cwd }),
        },
        {
          id: 'term',
          label: 'Open Terminal Here',
          onSelect: () => kernel.openApp('terminal', { cwd }),
        },
      ],
    });
  };

  const crumbs = inLocal
    ? cwd
        .slice('local:'.length)
        .split('/')
        .filter(Boolean)
    : cwd === '/'
      ? []
      : cwd.split('/').filter(Boolean);
  const selectedNodes = entries.filter((n) => selectedPaths.includes(n.path));
  const selectedNode = selectedNodes.length === 1 ? selectedNodes[0] : null;

  return (
    <div
      className={`explorer ${dragOver ? 'explorer--drop' : ''}`}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onDragOver={(e) => {
        if (inLocal) return;
        if (
          !e.dataTransfer.types.includes('Files') &&
          !e.dataTransfer.types.includes(AKOS_DRAG_MIME)
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer.types.includes('Files') && !dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (inLocal) return;
        e.stopPropagation();
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
          setDropTargetDir(null);
        }
      }}
      onDrop={(e) => {
        if (!inLocal) void handleDropOnDir(e, cwd);
      }}
    >
      <aside className="explorer__sidebar">
        <div className="explorer__sidebar-title">Places</div>
        <button
          type="button"
          className={`explorer__place ${cwd === 'virtual:starred' ? 'explorer__place--active' : ''}`}
          onClick={() => navigate('virtual:starred')}
        >
          <Star size={15} />
          <span>Starred</span>
        </button>
        <button
          type="button"
          className={`explorer__place ${cwd === 'virtual:recent' ? 'explorer__place--active' : ''}`}
          onClick={() => navigate('virtual:recent')}
        >
          <Clock size={15} />
          <span>Recent</span>
        </button>
        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = cwd === item.path;
          const isDrop = dropTargetDir === item.path;
          return (
            <button
              key={item.path}
              type="button"
              data-akos-drop-dir={item.path}
              className={`explorer__place ${active ? 'explorer__place--active' : ''} ${isDrop ? 'explorer__place--drop' : ''}`}
              onClick={() => navigate(item.path)}
              onDragOver={(e) => {
                if (
                  e.dataTransfer.types.includes(AKOS_DRAG_MIME) ||
                  e.dataTransfer.types.includes('Files')
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropTargetDir((prev) => (prev === item.path ? prev : item.path));
                }
              }}
              onDragLeave={() => setDropTargetDir((prev) => (prev === item.path ? null : prev))}
              onDrop={(e) => void handleDropOnDir(e, item.path)}
            >
              <Icon size={15} />
              <span>{item.label}</span>
            </button>
          );
        })}

        <div className="explorer__sidebar-sep" />
        <div className="explorer__sidebar-title">Local PC</div>
        {localMount && (
          <div className="explorer__local-row">
            <button
              type="button"
              className={`explorer__place ${inLocal ? 'explorer__place--active' : ''}`}
              onClick={() => navigate(localMount.rootPath)}
              title={`Browse mounted PC folder: ${localMount.name}`}
            >
              <Laptop size={15} />
              <span>{localMount.name}</span>
            </button>
            <button
              type="button"
              className="explorer__unmount-btn"
              onClick={() => {
                unmountLocalFolder();
                if (inLocal) navigate('/home/user');
                kernel.notify('Folder unmounted', `Disconnected ${localMount.name}.`, 'info', 'explorer');
              }}
              title="Unmount PC folder"
              aria-label="Unmount PC folder"
            >
              <X size={12} />
            </button>
          </div>
        )}
        {!localMount && pendingLocalName && (
          <button
            type="button"
            className="explorer__place"
            onClick={() => {
              void reconnectLocalFolder()
                .then((info) => {
                  if (info) {
                    kernel.notify(
                      'Folder reconnected',
                      `Reconnected to ${info.name}.`,
                      'success',
                      'explorer',
                    );
                    navigate(info.rootPath);
                  }
                })
                .catch((err) => {
                  kernel.notify(
                    'Reconnect failed',
                    err instanceof Error ? err.message : String(err),
                    'error',
                    'explorer',
                  );
                });
            }}
            title={`Restore access to ${pendingLocalName}`}
          >
            <RotateCcw size={15} />
            <span>Reconnect {pendingLocalName}</span>
          </button>
        )}
        <button
          type="button"
          className="explorer__place"
          onClick={() => void handleMountLocal()}
          title={
            isLocalMountSupported()
              ? 'Open a real folder from your computer directly inside AKOS'
              : 'Requires Chrome, Edge, or Chromium with File System Access API'
          }
        >
          <FolderPlus size={15} />
          <span>{localMount ? 'Switch Folder…' : 'Mount PC Folder…'}</span>
        </button>
      </aside>

      <div className="explorer__main">
        <div className="explorer__toolbar">
          <div className="explorer__nav-btns">
            <button type="button" className="icon-btn" onClick={goBack} disabled={histIdx === 0} title="Back">
              <ArrowLeft size={15} />
            </button>
            <button type="button" className="icon-btn" onClick={goForward} disabled={histIdx >= history.length - 1} title="Forward">
              <ArrowRight size={15} />
            </button>
            <button type="button" className="icon-btn" onClick={goUp} disabled={inLocal ? cwd === LOCAL_ROOT_PATH : cwd === '/'} title="Up">
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setFilter('');
                if (inLocal) setLocalTick((t) => t + 1);
              }}
              title="Refresh"
            >
              <RefreshCw size={14} />
            </button>
          </div>

          <div className="explorer__breadcrumbs">
            {inLocal ? (
              <>
                <button type="button" onClick={() => navigate(LOCAL_ROOT_PATH)}>
                  {localMount?.name ?? 'Local PC'}
                </button>
                {crumbs.map((part, idx) => {
                  const target = joinLocalPath(LOCAL_ROOT_PATH, crumbs.slice(0, idx + 1).join('/'));
                  return (
                    <span key={target} className="explorer__crumb">
                      <ChevronRight size={12} />
                      <button type="button" onClick={() => navigate(target)}>{part}</button>
                    </span>
                  );
                })}
              </>
            ) : (
              <>
                <button type="button" onClick={() => navigate('/')}>/</button>
                {crumbs.map((part, idx) => {
                  const target = '/' + crumbs.slice(0, idx + 1).join('/');
                  return (
                    <span key={target} className="explorer__crumb">
                      <ChevronRight size={12} />
                      <button type="button" onClick={() => navigate(target)}>{part}</button>
                    </span>
                  );
                })}
              </>
            )}
          </div>

          <div className="explorer__search">
            <Search size={13} />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={contentSearch ? 'Search contents…' : 'Filter…'}
              aria-label={contentSearch ? 'Search file contents' : 'Filter folder contents'}
            />
            {!inLocal && (
              <button
                type="button"
                className={`icon-btn ${contentSearch ? 'icon-btn--active' : ''}`}
                style={{ width: 20, height: 20, padding: 0 }}
                onClick={() => setContentSearch((v) => !v)}
                title={contentSearch ? 'Searching file names & contents (grep)' : 'Click to also search inside file contents'}
                aria-label="Toggle content search"
                aria-pressed={contentSearch}
              >
                <FileSearch size={12} />
              </button>
            )}
          </div>
        </div>

        <div className="explorer__actions">
          {inTrash ? (
            <>
              <button type="button" className="tool-btn" disabled={entries.length === 0} onClick={() => void restoreAllTrash()}>
                <RotateCcw size={14} />
                <span>Restore All</span>
              </button>
              <button type="button" className="tool-btn tool-btn--danger" disabled={entries.length === 0} onClick={() => setConfirmEmptyTrash(true)}>
                <Trash2 size={14} />
                <span>Empty Trash</span>
              </button>
              {selectedNode && (
                <button type="button" className="tool-btn tool-btn--primary" onClick={() => void restoreNode(selectedNode)}>
                  <RotateCcw size={14} />
                  <span>Restore</span>
                </button>
              )}
              {selectedPaths.length > 0 && (
                <button type="button" className="tool-btn tool-btn--danger" onClick={() => void deletePaths(selectedPaths)}>
                  <Trash2 size={14} />
                  <span>Delete Forever</span>
                </button>
              )}
            </>
          ) : (
            <>
              <button type="button" className="tool-btn" onClick={() => void createFolder()}>
                <FolderPlus size={14} />
                <span>Folder</span>
              </button>
              <button type="button" className="tool-btn" onClick={() => void createFile()}>
                <FilePlus2 size={14} />
                <span>File</span>
              </button>
              {!inLocal && (
                <>
                  <button type="button" className="tool-btn" onClick={() => fileInputRef.current?.click()} title="Import files from your PC into AKOS">
                    <Upload size={14} />
                    <span>Import</span>
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => setShowUrlImport(true)}
                    title="Import a raw file or ZIP archive from a public URL or GitHub"
                  >
                    <DownloadCloud size={14} />
                    <span>URL</span>
                  </button>
                </>
              )}
              {!inLocal && kernel.getSnapshot().undoCount > 0 && (
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => void kernel.undoLastFileOp()}
                  title="Undo last file move, rename, or trash (Ctrl+Z)"
                >
                  <Undo2 size={14} />
                  <span>Undo</span>
                </button>
              )}
              {!inLocal && clipboard && clipboard.paths.length > 0 && (
                <button type="button" className="tool-btn tool-btn--primary" onClick={() => void kernel.pasteClipboard(cwd)} title={`Paste ${clipboard.paths.length} item(s)`}>
                  <ClipboardPaste size={14} />
                  <span>Paste ({clipboard.paths.length})</span>
                </button>
              )}
              {selectedNode && selectedNode.type === 'file' && (
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => {
                    if (inLocal) {
                      void downloadLocalFileToHost(selectedNode.path);
                    } else {
                      void downloadVfsNodeToHostAsync(kernel.vfs, selectedNode).then(() => {
                        kernel.notify('Downloaded', `Saved ${selectedNode.name} to your computer.`, 'success', 'explorer');
                      });
                    }
                  }}
                >
                  <Download size={14} />
                  <span>Download</span>
                </button>
              )}
              {!inLocal && selectedNode && selectedNode.type === 'directory' && (
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => {
                    void downloadFolderAsZip(kernel.vfs, selectedNode.path).then((count) => {
                      kernel.notify(
                        'ZIP downloaded',
                        `Packed ${count} file${count === 1 ? '' : 's'} into ${selectedNode.name}.zip.`,
                        'success',
                        'explorer',
                      );
                    });
                  }}
                >
                  <Download size={14} />
                  <span>ZIP</span>
                </button>
              )}
              {selectedPaths.length > 0 && (
                <button type="button" className="tool-btn tool-btn--danger" onClick={() => void deletePaths(selectedPaths)}>
                  <Trash2 size={14} />
                  <span>{selectedPaths.length > 1 ? `Trash (${selectedPaths.length})` : 'Trash'}</span>
                </button>
              )}
            </>
          )}
          <div className="explorer__spacer" />
          <div className="explorer__sort" role="group" aria-label="Sort items">
            <ArrowUpDown size={12} className="muted" aria-hidden="true" />
            <select
              className="explorer__sort-select"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as 'name' | 'size' | 'date')}
              aria-label="Sort by"
            >
              <option value="name">Name</option>
              <option value="size">Size</option>
              <option value="date">Modified</option>
            </select>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              title={`Sort ${sortDir === 'asc' ? 'ascending' : 'descending'} — click to reverse`}
              aria-label={`Reverse sort order (currently ${sortDir === 'asc' ? 'ascending' : 'descending'})`}
            >
              {sortDir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
            </button>
          </div>
          <div className="seg-toggle">
            <button type="button" className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} title="Grid view" aria-label="Grid view" aria-pressed={view === 'grid'}>
              <LayoutGrid size={14} />
            </button>
            <button type="button" className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} title="List view" aria-label="List view" aria-pressed={view === 'list'}>
              <List size={14} />
            </button>
          </div>
          <button
            type="button"
            className={`icon-btn ${showPreview ? 'icon-btn--active' : ''}`}
            onClick={() => setShowPreview((p) => !p)}
            title="Toggle preview pane"
            aria-label="Toggle preview pane"
            aria-pressed={showPreview}
          >
            <PanelRight size={14} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void importFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        <div
          data-akos-drop-dir={inLocal ? undefined : cwd}
          className={`explorer__content explorer__content--${view}`}
          onClick={() => setSelectedPaths([])}
          onContextMenu={inLocal ? undefined : openBgMenu}
        >
          {localLoading ? (
            <div className="explorer__empty">Loading local PC folder…</div>
          ) : localError ? (
            <div className="explorer__empty">Could not read local folder: {localError}</div>
          ) : entries.length === 0 ? (
            <div className="explorer__empty">
              {filter
                ? 'No matching items in this directory.'
                : inTrash
                  ? 'Recycle Bin is empty.'
                  : 'This folder is empty. Drop files here or use File / Folder above.'}
            </div>
          ) : view === 'grid' ? (
            <div className="explorer__grid">
              {entries.map((node) => {
                const selected = selectedPaths.includes(node.path);
                const isRenaming = renamingPath === node.path;
                const isDrop = dropTargetDir === node.path;
                return (
                  <div
                    key={node.path}
                    draggable={!isRenaming}
                    data-akos-drop-dir={node.type === 'directory' ? node.path : undefined}
                    className={`explorer-tile ${selected ? 'explorer-tile--selected' : ''} ${isDrop ? 'explorer-tile--drop' : ''}`}
                    onDragStart={(e) => handleDragStartItem(e, node)}
                    onDragOver={(e) => {
                      if (node.type !== 'directory') return;
                      if (
                        e.dataTransfer.types.includes(AKOS_DRAG_MIME) ||
                        e.dataTransfer.types.includes('Files')
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetDir((prev) => (prev === node.path ? prev : node.path));
                      }
                    }}
                    onDragLeave={() => setDropTargetDir((prev) => (prev === node.path ? null : prev))}
                    onDrop={(e) => {
                      if (node.type === 'directory') void handleDropOnDir(e, node.path);
                    }}
                    onClick={(e) => selectItem(e, node)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      openNode(node);
                    }}
                    onContextMenu={(e) => openNodeMenu(e, node)}
                  >
                    <FileTypeIcon node={node} size={node.type === 'directory' ? 44 : 34} />
                    {isRenaming ? (
                      <input
                        className="rename-input"
                        value={renameValue}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={() => void commitRename()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename();
                          if (e.key === 'Escape') setRenamingPath(null);
                        }}
                      />
                    ) : (
                      <span className="explorer-tile__name">{node.name}</span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="sort-th" onClick={() => toggleSort('name')}>
                      <span>Name</span>
                      {sortKey === 'name' && (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  </th>
                  <th>Type</th>
                  <th>
                    <button type="button" className="sort-th" onClick={() => toggleSort('size')}>
                      <span>Size</span>
                      {sortKey === 'size' && (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="sort-th" onClick={() => toggleSort('date')}>
                      <span>Modified</span>
                      {sortKey === 'date' && (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries.map((node) => {
                  const selected = selectedPaths.includes(node.path);
                  const isRenaming = renamingPath === node.path;
                  return (
                    <tr
                      key={node.path}
                      draggable={!isRenaming}
                      data-akos-drop-dir={node.type === 'directory' ? node.path : undefined}
                      className={`${selected ? 'row--selected' : ''} ${dropTargetDir === node.path ? 'row--drop' : ''}`}
                      onDragStart={(e) => handleDragStartItem(e, node)}
                      onDragOver={(e) => {
                        if (node.type !== 'directory') return;
                        if (
                          e.dataTransfer.types.includes(AKOS_DRAG_MIME) ||
                          e.dataTransfer.types.includes('Files')
                        ) {
                          e.preventDefault();
                          e.stopPropagation();
                          setDropTargetDir((prev) => (prev === node.path ? prev : node.path));
                        }
                      }}
                      onDragLeave={() => setDropTargetDir((prev) => (prev === node.path ? null : prev))}
                      onDrop={(e) => {
                        if (node.type === 'directory') void handleDropOnDir(e, node.path);
                      }}
                      onClick={(e) => selectItem(e, node)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        openNode(node);
                      }}
                      onContextMenu={(e) => openNodeMenu(e, node)}
                    >
                      <td className="cell-name">
                        <FileTypeIcon node={node} size={16} />
                        {isRenaming ? (
                          <input
                            className="rename-input rename-input--inline"
                            value={renameValue}
                            autoFocus
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onBlur={() => void commitRename()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitRename();
                              if (e.key === 'Escape') setRenamingPath(null);
                            }}
                          />
                        ) : (
                          <span>{node.name}</span>
                        )}
                      </td>
                      <td className="muted">{node.type === 'directory' ? 'Folder' : node.mimeType}</td>
                      <td className="mono muted">{node.type === 'directory' ? '—' : formatBytes(node.size)}</td>
                      <td className="muted">{new Date(node.updatedAt).toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {dragOver && <div className="explorer__drop-overlay">Drop files to import into {cwd}</div>}
        </div>

        <footer className="explorer__status">
          <span>
            {entries.length} item{entries.length === 1 ? '' : 's'}
            {selectedPaths.length > 0 ? ` · ${selectedPaths.length} selected` : ''}
          </span>
          {selectedNode ? (
            <span className="mono">
              {selectedNode.path}
              {selectedNode.type === 'file' ? ` · ${formatBytes(selectedNode.size)}` : ''}
            </span>
          ) : (
            <span className="muted">Ctrl+Click multi-select · Drag between Desktop &amp; Explorer</span>
          )}
        </footer>
      </div>

      {showPreview && (
        <ExplorerPreviewPane
          nodes={selectedNodes}
          onClose={() => setShowPreview(false)}
          onOpen={openNode}
          onInspectZip={(n) => setArchiveNode(n)}
        />
      )}

      {confirmEmptyTrash && (
        <ConfirmModal
          title="Empty Recycle Bin?"
          body="All items inside the Recycle Bin will be permanently deleted."
          confirmLabel="Empty Recycle Bin"
          onCancel={() => setConfirmEmptyTrash(false)}
          onConfirm={() => {
            setConfirmEmptyTrash(false);
            void emptyTrash();
          }}
        />
      )}

      {confirmLocalDelete && (
        <ConfirmModal
          title="Delete from real PC disk?"
          body={`This will permanently delete ${confirmLocalDelete.length} item${confirmLocalDelete.length === 1 ? '' : 's'} from your mounted folder (not the Recycle Bin).`}
          confirmLabel="Delete Permanently"
          onCancel={() => setConfirmLocalDelete(null)}
          onConfirm={() => {
            const targets = confirmLocalDelete;
            setConfirmLocalDelete(null);
            void confirmDeleteLocal(targets);
          }}
        />
      )}

      {showUrlImport && (
        <UrlImportModal
          defaultDir={inLocal || inVirtual || inTrash ? '/home/user/Documents' : cwd}
          onClose={() => setShowUrlImport(false)}
          onImported={(targetPath, kind) => {
            if (kind === 'zip') navigate(targetPath);
          }}
        />
      )}

      {archiveNode && (
        <ArchiveModal
          node={archiveNode}
          onClose={() => setArchiveNode(null)}
          onExtracted={(targetDir) => navigate(targetDir)}
        />
      )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} entries={menu.entries} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}
