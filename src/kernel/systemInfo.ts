export interface StorageStats {
  supported: boolean;
  usage: number | null;
  quota: number | null;
  persisted: boolean | null;
}

export async function readStorageStats(): Promise<StorageStats> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, usage: null, quota: null, persisted: null };
  }
  let usage: number | null = null;
  let quota: number | null = null;
  let persisted: boolean | null = null;
  try {
    if (navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      usage = typeof est.usage === 'number' ? est.usage : null;
      quota = typeof est.quota === 'number' ? est.quota : null;
    }
  } catch {
    // Ignore estimate errors
  }
  try {
    if (navigator.storage.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignore persisted check errors
  }
  return { supported: true, usage, quota, persisted };
}

export function formatUptime(bootTime: number): string {
  const secs = Math.max(0, Math.floor((Date.now() - bootTime) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export interface BrowserMemoryInfo {
  usedBytes: number;
  totalBytes: number;
  limitBytes: number;
}

export function readBrowserHeapMemory(): BrowserMemoryInfo | null {
  if (typeof performance === 'undefined') return null;
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };
  };
  if (!perf.memory) return null;
  return {
    usedBytes: perf.memory.usedJSHeapSize,
    totalBytes: perf.memory.totalJSHeapSize,
    limitBytes: perf.memory.jsHeapSizeLimit,
  };
}
