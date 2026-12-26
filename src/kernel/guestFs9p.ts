export interface Fs9pInode {
  mode: number;
  size: number;
  mtime?: number;
}

export interface Fs9pLike {
  inodes: Record<number, Fs9pInode>;
  SearchPath(path: string): { id: number; parentid: number; name?: string };
  CreateDirectory(name: string, parentid: number): number;
  GetChildren(parentid: number): string[];
  Unlink(parentid: number, name: string): number;
}

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;

/**
 * Recursively remove a file or directory from v86's in-memory 9P filesystem.
 * Avoids `fs9p.DeleteNode()`, which fails in v86 0.5.494 because `SearchPath()`
 * leaves `name` undefined when the target inode already exists.
 */
export function deleteGuestPath(fs9p: Fs9pLike, targetPath: string): boolean {
  const norm = targetPath.length > 1 ? targetPath.replace(/\/+$/, '') : targetPath;
  if (!norm || norm === '/') return false;
  const found = fs9p.SearchPath(norm);
  if (!found || found.id < 0 || found.parentid < 0) return false;
  const inode = fs9p.inodes[found.id];
  if (!inode) return false;

  if ((inode.mode & S_IFMT) === S_IFDIR) {
    let children: string[];
    try {
      children = fs9p.GetChildren(found.id) ?? [];
    } catch {
      children = [];
    }
    for (const child of children) {
      if (child === '.' || child === '..') continue;
      deleteGuestPath(fs9p, `${norm}/${child}`);
    }
  }

  const name = norm.slice(norm.lastIndexOf('/') + 1);
  if (!name) return false;
  return fs9p.Unlink(found.parentid, name) === 0;
}

export function ensureGuestDir(fs9p: Fs9pLike, dirPath: string): boolean {
  const parts = dirPath.split('/').filter(Boolean);
  let current = '';
  let parentId = 0;
  for (const part of parts) {
    current += `/${part}`;
    const found = fs9p.SearchPath(current);
    if (found && found.id >= 0) {
      parentId = found.id;
    } else {
      parentId = fs9p.CreateDirectory(part, parentId);
    }
  }
  return parentId >= 0;
}

export function collectGuestTree(
  fs9p: Fs9pLike,
  rootPath: string,
  ignorePrefix = `${rootPath}/.trash`,
): { files: Map<string, string>; dirs: Set<string> } {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const root = fs9p.SearchPath(rootPath);
  if (!root || root.id < 0) return { files, dirs };

  const visit = (path: string, id: number) => {
    const inode = fs9p.inodes[id];
    if (!inode) return;
    const kind = inode.mode & S_IFMT;
    if (kind === S_IFDIR) {
      if (ignorePrefix && path.startsWith(ignorePrefix)) return;
      dirs.add(path);
      let children: string[];
      try {
        children = fs9p.GetChildren(id);
      } catch {
        children = [];
      }
      for (const name of children) {
        if (name === '.' || name === '..') continue;
        const childPath = path === '/' ? `/${name}` : `${path}/${name}`;
        const child = fs9p.SearchPath(childPath);
        if (child && child.id >= 0) {
          visit(childPath, child.id);
        }
      }
    } else if (kind === S_IFREG) {
      files.set(path, `${inode.size}:${inode.mtime ?? 0}`);
    }
  };

  visit(rootPath, root.id);
  return { files, dirs };
}
