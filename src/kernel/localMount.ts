import type { VfsNode } from './types';
import { downloadBlob, guessMimeType } from './vfs';

export const LOCAL_PREFIX = 'local:';
export const LOCAL_ROOT_PATH = 'local:/';

interface LocalHandleBase {
  kind: 'file' | 'directory';
  name: string;
}

interface LocalWritable {
  write(data: string | Blob | ArrayBuffer): Promise<void>;
  close(): Promise<void>;
}

interface LocalFileHandle extends LocalHandleBase {
  kind: 'file';
  getFile(): Promise<File>;
  createWritable(): Promise<LocalWritable>;
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

interface LocalDirHandle extends LocalHandleBase {
  kind: 'directory';
  values(): AsyncIterable<LocalHandleBase>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<LocalDirHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<LocalFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

type DirectoryPickerFn = (options?: {
  mode?: 'read' | 'readwrite';
}) => Promise<LocalDirHandle>;

export interface LocalMountInfo {
  name: string;
  rootPath: string;
}

const HANDLE_DB_NAME = 'akos_local_mount_v1';
const HANDLE_STORE = 'handles';
const ROOT_KEY = 'root';

let mountedRoot: { name: string; handle: LocalDirHandle } | null = null;
let pendingHandle: LocalDirHandle | null = null;
let pendingLoadStarted = false;
const dirHandles = new Map<string, LocalDirHandle>();
const fileHandles = new Map<string, LocalFileHandle>();
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const cb of listeners) cb();
}

let handleDbPromise: Promise<IDBDatabase> | null = null;

function openHandleDb(): Promise<IDBDatabase> {
  if (handleDbPromise) return handleDbPromise;
  handleDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      handleDbPromise = null;
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        handleDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      handleDbPromise = null;
      reject(req.error ?? new Error('Failed to open handle DB'));
    };
  });
  return handleDbPromise;
}

async function saveRootHandle(handle: LocalDirHandle | null): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      const store = tx.objectStore(HANDLE_STORE);
      if (handle) store.put(handle, ROOT_KEY);
      else store.delete(ROOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage failures (private mode / unsupported structured clone)
  }
}

async function loadSavedRootHandle(): Promise<LocalDirHandle | null> {
  try {
    const db = await openHandleDb();
    const handle = await new Promise<LocalDirHandle | null>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get(ROOT_KEY);
      req.onsuccess = () => resolve((req.result as LocalDirHandle | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    return handle;
  } catch {
    return null;
  }
}

export async function preloadPendingLocalFolder(): Promise<void> {
  if (pendingLoadStarted || mountedRoot || !isLocalMountSupported()) return;
  pendingLoadStarted = true;
  const saved = await loadSavedRootHandle();
  if (saved && !mountedRoot) {
    pendingHandle = saved;
    emitChange();
  }
}

export function getPendingLocalFolderName(): string | null {
  if (mountedRoot || !pendingHandle) return null;
  return pendingHandle.name;
}

export async function reconnectLocalFolder(): Promise<LocalMountInfo | null> {
  if (!pendingHandle) return null;
  const handle = pendingHandle;
  if (handle.queryPermission && handle.requestPermission) {
    let state = await handle.queryPermission({ mode: 'readwrite' });
    if (state !== 'granted') {
      state = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (state !== 'granted') {
      const readState = await handle.requestPermission({ mode: 'read' });
      if (readState !== 'granted') {
        throw new Error('Permission to access the previous folder was denied.');
      }
    }
  }
  dirHandles.clear();
  fileHandles.clear();
  mountedRoot = { name: handle.name, handle };
  pendingHandle = null;
  dirHandles.set(LOCAL_ROOT_PATH, handle);
  emitChange();
  return getLocalMountInfo();
}

export function subscribeLocalMount(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function isLocalMountSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: DirectoryPickerFn }).showDirectoryPicker ===
      'function'
  );
}

export function isLocalPath(path: string | null | undefined): boolean {
  return Boolean(path && path.startsWith(LOCAL_PREFIX));
}

export function getLocalMountInfo(): LocalMountInfo | null {
  if (!mountedRoot) return null;
  return { name: mountedRoot.name, rootPath: LOCAL_ROOT_PATH };
}

export function joinLocalPath(parent: string, name: string): string {
  const cleanParent = parent === LOCAL_ROOT_PATH ? 'local:/' : parent.replace(/\/+$/, '');
  return cleanParent === LOCAL_ROOT_PATH ? `local:/${name}` : `${cleanParent}/${name}`;
}

export function dirnameLocalPath(path: string): string {
  const rel = path.slice(LOCAL_PREFIX.length).replace(/\/+$/, '');
  const idx = rel.lastIndexOf('/');
  if (idx <= 0) return LOCAL_ROOT_PATH;
  return `${LOCAL_PREFIX}${rel.slice(0, idx)}`;
}

export function basenameLocalPath(path: string): string {
  if (path === LOCAL_ROOT_PATH) return mountedRoot?.name ?? 'Local PC';
  const rel = path.slice(LOCAL_PREFIX.length).replace(/\/+$/, '');
  const idx = rel.lastIndexOf('/');
  return idx >= 0 ? rel.slice(idx + 1) : rel;
}

export async function mountLocalFolder(): Promise<LocalMountInfo | null> {
  if (!isLocalMountSupported()) {
    throw new Error(
      'File System Access API is not supported in this browser. Use Chrome, Edge, or Chromium over HTTPS/localhost.',
    );
  }
  const picker = (window as unknown as { showDirectoryPicker: DirectoryPickerFn }).showDirectoryPicker;
  let handle: LocalDirHandle;
  try {
    handle = await picker({ mode: 'readwrite' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    // Retry read-only if browser denies readwrite picker option
    try {
      handle = await picker({ mode: 'read' });
    } catch (err2) {
      if (err2 instanceof DOMException && err2.name === 'AbortError') return null;
      throw err2;
    }
  }

  dirHandles.clear();
  fileHandles.clear();
  mountedRoot = { name: handle.name, handle };
  pendingHandle = null;
  dirHandles.set(LOCAL_ROOT_PATH, handle);
  void saveRootHandle(handle);
  emitChange();
  return getLocalMountInfo();
}

export function unmountLocalFolder(): void {
  mountedRoot = null;
  pendingHandle = null;
  dirHandles.clear();
  fileHandles.clear();
  void saveRootHandle(null);
  emitChange();
}

async function resolveDirHandle(localPath: string): Promise<LocalDirHandle> {
  if (!mountedRoot) throw new Error('No PC folder is mounted.');
  const cached = dirHandles.get(localPath);
  if (cached) return cached;

  const rel = localPath.slice(LOCAL_PREFIX.length).replace(/^\/+|\/+$/g, '');
  if (!rel) return mountedRoot.handle;

  let current = mountedRoot.handle;
  let acc = LOCAL_ROOT_PATH;
  for (const part of rel.split('/').filter(Boolean)) {
    current = await current.getDirectoryHandle(part);
    acc = joinLocalPath(acc, part);
    dirHandles.set(acc, current);
  }
  return current;
}

async function resolveFileHandle(localPath: string): Promise<LocalFileHandle> {
  const cached = fileHandles.get(localPath);
  if (cached) return cached;
  const dir = await resolveDirHandle(dirnameLocalPath(localPath));
  const name = basenameLocalPath(localPath);
  const handle = await dir.getFileHandle(name);
  fileHandles.set(localPath, handle);
  return handle;
}

async function ensureWritePermission(
  handle: LocalFileHandle | LocalDirHandle,
): Promise<void> {
  if (!handle.queryPermission || !handle.requestPermission) return;
  const state = await handle.queryPermission({ mode: 'readwrite' });
  if (state === 'granted') return;
  const req = await handle.requestPermission({ mode: 'readwrite' });
  if (req !== 'granted') {
    throw new Error('Write permission was denied for the mounted PC folder.');
  }
}

export async function listLocalDir(localPath: string): Promise<VfsNode[]> {
  const dir = await resolveDirHandle(localPath);
  const out: VfsNode[] = [];
  for await (const entry of dir.values()) {
    const childPath = joinLocalPath(localPath, entry.name);
    if (entry.kind === 'directory') {
      dirHandles.set(childPath, entry as LocalDirHandle);
      out.push({
        path: childPath,
        name: entry.name,
        type: 'directory',
        parentPath: localPath,
        size: 0,
        mimeType: 'inode/directory',
        createdAt: 0,
        updatedAt: 0,
        mode: 'drwxr-xr-x',
      });
    } else {
      const fh = entry as LocalFileHandle;
      fileHandles.set(childPath, fh);
      let size = 0;
      let updatedAt = 0;
      let mimeType = guessMimeType(entry.name);
      try {
        const file = await fh.getFile();
        size = file.size;
        updatedAt = file.lastModified;
        if (file.type) mimeType = file.type;
      } catch {
        // Ignore unreadable metadata for locked files
      }
      out.push({
        path: childPath,
        name: entry.name,
        type: 'file',
        parentPath: localPath,
        size,
        mimeType,
        createdAt: updatedAt,
        updatedAt,
        mode: '-rw-r--r--',
      });
    }
  }
  return out.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function readLocalTextFile(localPath: string): Promise<string> {
  const fh = await resolveFileHandle(localPath);
  const file = await fh.getFile();
  return file.text();
}

export async function writeLocalTextFile(localPath: string, content: string): Promise<void> {
  const fh = await resolveFileHandle(localPath);
  await ensureWritePermission(fh);
  const writable = await fh.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function readLocalFileBlob(
  localPath: string,
): Promise<{ blob: Blob; mimeType: string; name: string; size: number }> {
  const fh = await resolveFileHandle(localPath);
  const file = await fh.getFile();
  return {
    blob: file,
    mimeType: file.type || guessMimeType(file.name),
    name: file.name,
    size: file.size,
  };
}

export async function createLocalFolder(parentLocalPath: string, name: string): Promise<string> {
  const dir = await resolveDirHandle(parentLocalPath);
  await ensureWritePermission(dir);
  const child = await dir.getDirectoryHandle(name, { create: true });
  const childPath = joinLocalPath(parentLocalPath, name);
  dirHandles.set(childPath, child);
  return childPath;
}

export async function createLocalFile(parentLocalPath: string, name: string): Promise<string> {
  const dir = await resolveDirHandle(parentLocalPath);
  await ensureWritePermission(dir);
  const child = await dir.getFileHandle(name, { create: true });
  const childPath = joinLocalPath(parentLocalPath, name);
  fileHandles.set(childPath, child);
  return childPath;
}

export async function deleteLocalEntry(localPath: string): Promise<void> {
  const parent = await resolveDirHandle(dirnameLocalPath(localPath));
  await ensureWritePermission(parent);
  await parent.removeEntry(basenameLocalPath(localPath), { recursive: true });
  dirHandles.delete(localPath);
  fileHandles.delete(localPath);
}

export async function downloadLocalFileToHost(localPath: string): Promise<void> {
  const { blob, name } = await readLocalFileBlob(localPath);
  downloadBlob(blob, name);
}
