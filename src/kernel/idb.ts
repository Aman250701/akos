const dbCache = new Map<string, Promise<IDBDatabase>>();

export function openIdbCached(
  dbName: string,
  version: number,
  onUpgrade: (db: IDBDatabase) => void,
): Promise<IDBDatabase> {
  const key = `${dbName}@${version}`;
  const existing = dbCache.get(key);
  if (existing) return existing;

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbCache.delete(key);
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(dbName, version);
    req.onupgradeneeded = () => {
      onUpgrade(req.result);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbCache.delete(key);
      };
      resolve(db);
    };
    req.onerror = () => {
      dbCache.delete(key);
      reject(req.error ?? new Error(`Failed to open IndexedDB ${dbName}`));
    };
  });

  dbCache.set(key, promise);
  return promise;
}
