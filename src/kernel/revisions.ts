export interface FileRevision {
  id: string;
  filePath: string;
  content: string;
  savedAt: number;
  size: number;
}

const DB_NAME = 'akos_revisions_v1';
const STORE_NAME = 'revisions';
const MAX_PER_FILE = 15;
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_path', 'filePath', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open revisions DB'));
    };
  });
  return dbPromise;
}

export async function listFileRevisions(filePath: string): Promise<FileRevision[]> {
  try {
    const db = await openDb();
    const list = await new Promise<FileRevision[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const idx = tx.objectStore(STORE_NAME).index('by_path');
      const req = idx.getAll(IDBKeyRange.only(filePath));
      req.onsuccess = () => resolve((req.result as FileRevision[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return list.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function saveFileRevision(filePath: string, content: string): Promise<void> {
  try {
    const existing = await listFileRevisions(filePath);
    if (existing[0]?.content === content) return;

    const rev: FileRevision = {
      id: `${filePath}::${Date.now()}::${Math.random().toString(36).slice(2, 6)}`,
      filePath,
      content,
      savedAt: Date.now(),
      size: new TextEncoder().encode(content).byteLength,
    };

    const toDelete = existing.slice(MAX_PER_FILE - 1).map((r) => r.id);
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(rev);
      for (const id of toDelete) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage failures
  }
}

export async function renameFileRevisions(oldPath: string, newPath: string): Promise<void> {
  try {
    const existing = await listFileRevisions(oldPath);
    if (existing.length === 0) return;
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const rev of existing) {
        store.delete(rev.id);
        store.put({
          ...rev,
          id: `${newPath}::${rev.savedAt}::${Math.random().toString(36).slice(2, 6)}`,
          filePath: newPath,
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage failures
  }
}

export async function clearAllRevisions(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage failures
  }
}
