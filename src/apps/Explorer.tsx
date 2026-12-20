import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Download,
  FilePlus2,
  FolderPlus,
  HardDrive,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Monitor,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Trash2,
  Upload,
} from 'lucide-react';
import { ContextMenu } from '../components/ContextMenu';
import { FileTypeIcon } from '../components/AppIcon';
import { kernel } from '../kernel/kernel';
import type { ContextMenuEntry, VfsNode, WindowState } from '../kernel/types';
import {
  TRASH_DIR,
  basename,
  dirname,
  downloadFolderAsZip,
  downloadVfsNodeToHost,
  formatBytes,
  importHostFilesToVfs,
  joinPath,
} from '../kernel/vfs';

interface ExplorerProps {
  win: WindowState;
  vfsVersion: number;
}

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
  const [filter, setFilter] = useState('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const cwd = history[histIdx] ?? '/home/user';
  const inTrash = cwd === TRASH_DIR || cwd.startsWith(`${TRASH_DIR}/`);

  const entries = useMemo<VfsNode[]>(() => {
    try {
      const list = kernel.vfs
        .readdir(cwd)
        .filter((item) => !(cwd === TRASH_DIR && item.name === '.manifest.json'));
      const q = filter.trim().toLowerCase();
      return q ? list.filter((item) => item.name.toLowerCase().includes(q)) : list;
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, vfsVersion, filter]);

  const navigate = (nextPath: string) => {
    if (nextPath === cwd) return;
    if (!kernel.vfs.exists(nextPath)) return;
    const nextHist = history.slice(0, histIdx + 1);
    nextHist.push(nextPath);
    setHistory(nextHist);
    setHistIdx(nextHist.length - 1);
    setSelectedPath(null);
    setRenamingPath(null);
    setFilter('');
    kernel.setWindowTitle(win.id, `${basename(nextPath) === '/' ? 'Root' : basename(nextPath)} — File Explorer`);
  };

  const goBack = () => {
    if (histIdx > 0) setHistIdx(histIdx - 1);
  };
  const goForward = () => {
    if (histIdx < history.length - 1) setHistIdx(histIdx + 1);
  };
  const goUp = () => {
    if (cwd !== '/') navigate(dirname(cwd));
  };

  const createFolder = async () => {
    let idx = 1;
    let candidate = joinPath(cwd, 'New Folder');
    while (kernel.vfs.exists(candidate)) {
      idx += 1;
      candidate = joinPath(cwd, `New Folder ${idx}`);
    }
    await kernel.vfs.mkdir(candidate, true);
    setSelectedPath(candidate);
    setRenamingPath(candidate);
    setRenameValue(basename(candidate));
  };

  const createFile = async () => {
    let idx = 1;
    let candidate = joinPath(cwd, 'untitled.txt');
    while (kernel.vfs.exists(candidate)) {
      idx += 1;
      candidate = joinPath(cwd, `untitled-${idx}.txt`);
    }
    await kernel.vfs.writeFile(candidate, '');
    setSelectedPath(candidate);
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
      setSelectedPath(next.path);
    } catch (err) {
      kernel.notify('Rename failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const deleteNode = async (node: VfsNode) => {
    try {
      if (inTrash) {
        await kernel.vfs.deleteFromTrash(node.path);
        kernel.notify('Deleted permanently', `Removed ${node.name}`, 'info', 'explorer');
      } else if (node.path.startsWith('/home/user/') && node.path !== TRASH_DIR) {
        await kernel.vfs.moveToTrash(node.path);
        kernel.notify('Moved to Recycle Bin', `${node.name} can be restored from Recycle Bin.`, 'info', 'explorer');
      } else {
        await kernel.vfs.delete(node.path, true);
        kernel.notify('Deleted', `Removed ${node.name}`, 'info', 'explorer');
      }
      if (selectedPath === node.path) setSelectedPath(null);
    } catch (err) {
      kernel.notify('Delete failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const restoreNode = async (node: VfsNode) => {
    try {
      const restored = await kernel.vfs.restoreFromTrash(node.path);
      setSelectedPath(null);
      kernel.notify('Restored', `Restored to ${restored.path}`, 'success', 'explorer');
    } catch (err) {
      kernel.notify('Restore failed', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const emptyTrash = async () => {
    const count = await kernel.vfs.emptyTrash();
    setSelectedPath(null);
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
    setSelectedPath(null);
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

  const openNode = (node: VfsNode) => {
    if (node.type === 'directory') {
      navigate(node.path);
    } else {
      kernel.openPath(node.path);
    }
  };

  const openNodeMenu = (e: React.MouseEvent, node: VfsNode) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedPath(node.path);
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
            onSelect: () => void deleteNode(node),
          },
        ],
      });
      return;
    }
    const items: ContextMenuEntry[] = [
      { id: 'open', label: 'Open', onSelect: () => openNode(node) },
      ...(node.type === 'file'
        ? [
            {
              id: 'download',
              label: 'Download to PC',
              onSelect: () => {
                downloadVfsNodeToHost(node);
                kernel.notify('Downloaded', `Saved ${node.name} to your computer.`, 'success', 'explorer');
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
        id: 'term',
        label: 'Open in Terminal',
        onSelect: () =>
          kernel.openApp('terminal', { cwd: node.type === 'directory' ? node.path : cwd }),
      },
      {
        id: 'rename',
        label: 'Rename',
        dividerBefore: true,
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
        label: 'Delete',
        danger: true,
        dividerBefore: true,
        onSelect: () => void deleteNode(node),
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
        {
          id: 'imp',
          label: 'Import from Computer…',
          dividerBefore: true,
          onSelect: () => fileInputRef.current?.click(),
        },
        {
          id: 'term',
          label: 'Open Terminal Here',
          dividerBefore: true,
          onSelect: () => kernel.openApp('terminal', { cwd }),
        },
      ],
    });
  };

  const crumbs = cwd === '/' ? [] : cwd.split('/').filter(Boolean);
  const selectedNode = entries.find((n) => n.path === selectedPath) ?? null;

  return (
    <div
      className={`explorer ${dragOver ? 'explorer--drop' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        e.stopPropagation();
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files?.length) return;
        e.preventDefault();
        e.stopPropagation();
        setDragOver(false);
        void importFiles(e.dataTransfer.files);
      }}
    >
      <aside className="explorer__sidebar">
        <div className="explorer__sidebar-title">Places</div>
        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = cwd === item.path;
          return (
            <button
              key={item.path}
              type="button"
              className={`explorer__place ${active ? 'explorer__place--active' : ''}`}
              onClick={() => navigate(item.path)}
            >
              <Icon size={15} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </aside>

      <div className="explorer__main">
        <div className="explorer__toolbar">
          <div className="explorer__nav-btns">
            <button
              type="button"
              className="icon-btn"
              onClick={goBack}
              disabled={histIdx === 0}
              title="Back"
            >
              <ArrowLeft size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={goForward}
              disabled={histIdx >= history.length - 1}
              title="Forward"
            >
              <ArrowRight size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={goUp}
              disabled={cwd === '/'}
              title="Up"
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setFilter('')}
              title="Refresh"
            >
              <RefreshCw size={14} />
            </button>
          </div>

          <div className="explorer__breadcrumbs">
            <button type="button" onClick={() => navigate('/')}>
              /
            </button>
            {crumbs.map((part, idx) => {
              const target = '/' + crumbs.slice(0, idx + 1).join('/');
              return (
                <span key={target} className="explorer__crumb">
                  <ChevronRight size={12} />
                  <button type="button" onClick={() => navigate(target)}>
                    {part}
                  </button>
                </span>
              );
            })}
          </div>

          <div className="explorer__search">
            <Search size={13} />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              aria-label="Filter folder contents"
            />
          </div>
        </div>

        <div className="explorer__actions">
          {inTrash ? (
            <>
              <button
                type="button"
                className="tool-btn"
                disabled={entries.length === 0}
                onClick={() => void restoreAllTrash()}
              >
                <RotateCcw size={14} />
                <span>Restore All</span>
              </button>
              <button
                type="button"
                className="tool-btn tool-btn--danger"
                disabled={entries.length === 0}
                onClick={() => void emptyTrash()}
              >
                <Trash2 size={14} />
                <span>Empty Trash</span>
              </button>
              {selectedNode && (
                <>
                  <button
                    type="button"
                    className="tool-btn tool-btn--primary"
                    onClick={() => void restoreNode(selectedNode)}
                  >
                    <RotateCcw size={14} />
                    <span>Restore</span>
                  </button>
                  <button
                    type="button"
                    className="tool-btn tool-btn--danger"
                    onClick={() => void deleteNode(selectedNode)}
                  >
                    <Trash2 size={14} />
                    <span>Delete Forever</span>
                  </button>
                </>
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
              <button
                type="button"
                className="tool-btn"
                onClick={() => fileInputRef.current?.click()}
                title="Import files from your PC into AKOS"
              >
                <Upload size={14} />
                <span>Import</span>
              </button>
              {selectedNode && selectedNode.type === 'file' && (
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => {
                    downloadVfsNodeToHost(selectedNode);
                    kernel.notify(
                      'Downloaded',
                      `Saved ${selectedNode.name} to your computer.`,
                      'success',
                      'explorer',
                    );
                  }}
                  title="Download selected file to your PC"
                >
                  <Download size={14} />
                  <span>Download</span>
                </button>
              )}
              {selectedNode && selectedNode.type === 'directory' && (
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
                  title="Download selected folder as ZIP"
                >
                  <Download size={14} />
                  <span>ZIP</span>
                </button>
              )}
              {selectedNode && (
                <button
                  type="button"
                  className="tool-btn tool-btn--danger"
                  onClick={() => void deleteNode(selectedNode)}
                >
                  <Trash2 size={14} />
                  <span>Trash</span>
                </button>
              )}
            </>
          )}
          <div className="explorer__spacer" />
          <div className="seg-toggle">
            <button
              type="button"
              className={view === 'grid' ? 'active' : ''}
              onClick={() => setView('grid')}
              title="Grid view"
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              className={view === 'list' ? 'active' : ''}
              onClick={() => setView('list')}
              title="List view"
            >
              <List size={14} />
            </button>
          </div>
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
          className={`explorer__content explorer__content--${view}`}
          onClick={() => setSelectedPath(null)}
          onContextMenu={openBgMenu}
        >
          {entries.length === 0 ? (
            <div className="explorer__empty">
              {filter ? 'No matching items in this directory.' : 'This folder is empty. Drop files here or click File / Folder above.'}
            </div>
          ) : view === 'grid' ? (
            <div className="explorer__grid">
              {entries.map((node) => {
                const selected = selectedPath === node.path;
                const isRenaming = renamingPath === node.path;
                return (
                  <div
                    key={node.path}
                    className={`explorer-tile ${selected ? 'explorer-tile--selected' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPath(node.path);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      openNode(node);
                    }}
                    onContextMenu={(e) => openNodeMenu(e, node)}
                  >
                    <FileTypeIcon node={node} size={34} />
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
                  <th>Name</th>
                  <th>Type</th>
                  <th>Size</th>
                  <th>Modified</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((node) => {
                  const selected = selectedPath === node.path;
                  const isRenaming = renamingPath === node.path;
                  return (
                    <tr
                      key={node.path}
                      className={selected ? 'row--selected' : ''}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedPath(node.path);
                      }}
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
                      <td className="mono muted">
                        {node.type === 'directory' ? '—' : formatBytes(node.size)}
                      </td>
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
          <span>{entries.length} item{entries.length === 1 ? '' : 's'}</span>
          {selectedNode ? (
            <span className="mono">
              {selectedNode.path}
              {selectedNode.type === 'file' ? ` · ${formatBytes(selectedNode.size)}` : ''}
            </span>
          ) : (
            <span className="muted">Tip: Drag real files from your PC into this folder</span>
          )}
        </footer>
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          entries={menu.entries}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
