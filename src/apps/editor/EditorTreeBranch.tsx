import { memo, useMemo } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Pencil,
  Trash2,
} from 'lucide-react';
import { kernel } from '../../kernel/kernel';

interface TreeNodeProps {
  dirPath: string;
  depth: number;
  expanded: Set<string>;
  activePath: string | null;
  selectedDir: string;
  renamingPath: string | null;
  renameDraft: string;
  vfsVersion: number;
  onToggleDir: (path: string) => void;
  onOpenFile: (path: string) => void;
  onStartRename: (path: string, currentName: string) => void;
  onRenameDraftChange: (val: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onTrashNode: (path: string) => void;
}

export const EditorTreeBranch = memo(function EditorTreeBranch({
  dirPath,
  depth,
  expanded,
  activePath,
  selectedDir,
  renamingPath,
  renameDraft,
  vfsVersion,
  onToggleDir,
  onOpenFile,
  onStartRename,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onTrashNode,
}: TreeNodeProps) {
  const children = useMemo(() => {
    void vfsVersion;
    try {
      return kernel.vfs
        .readdir(dirPath)
        .filter(
          (n) =>
            !n.path.startsWith('/home/user/.trash') &&
            (n.type === 'directory' || (!n.hasBlob && !n.content?.startsWith('data:'))),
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
        const isActive = (!isDir && node.path === activePath) || (isDir && node.path === selectedDir);
        const isRenaming = renamingPath === node.path;
        return (
          <div key={node.path}>
            <div
              className={`editor-tree__row ${isActive ? 'editor-tree__row--active' : ''}`}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
            >
              {isRenaming ? (
                <input
                  type="text"
                  className="editor-tree__rename-input"
                  value={renameDraft}
                  autoFocus
                  onChange={(e) => onRenameDraftChange(e.target.value)}
                  onBlur={onCommitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onCommitRename();
                    if (e.key === 'Escape') onCancelRename();
                  }}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className={`editor-tree__item ${!isDir && node.path === activePath ? 'editor-tree__item--active' : ''}`}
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
                  <span className="editor-tree__actions">
                    <button
                      type="button"
                      className="editor-tree__act"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartRename(node.path, node.name);
                      }}
                      title="Rename"
                      aria-label={`Rename ${node.name}`}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="editor-tree__act editor-tree__act--danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTrashNode(node.path);
                      }}
                      title="Move to Recycle Bin"
                      aria-label={`Trash ${node.name}`}
                    >
                      <Trash2 size={11} />
                    </button>
                  </span>
                </>
              )}
            </div>
            {isDir && isOpen && (
              <EditorTreeBranch
                dirPath={node.path}
                depth={depth + 1}
                expanded={expanded}
                activePath={activePath}
                selectedDir={selectedDir}
                renamingPath={renamingPath}
                renameDraft={renameDraft}
                vfsVersion={vfsVersion}
                onToggleDir={onToggleDir}
                onOpenFile={onOpenFile}
                onStartRename={onStartRename}
                onRenameDraftChange={onRenameDraftChange}
                onCommitRename={onCommitRename}
                onCancelRename={onCancelRename}
                onTrashNode={onTrashNode}
              />
            )}
          </div>
        );
      })}
    </>
  );
});
