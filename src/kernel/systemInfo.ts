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

export function formatRamCompact(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)}G`;
  return `${Math.max(1, Math.round(mb))}M`;
}

/**
 * Measures real browser main-thread busy percentage over a rolling window using
 * PerformanceObserver ('longtask') when available plus 500ms event-loop timer drift.
 * Never invents simulated CPU numbers.
 */
export function createMainThreadCpuSampler(
  onSample: (pct: number) => void,
  windowMs = 2000,
): () => void {
  if (typeof window === 'undefined' || typeof performance === 'undefined') {
    return () => {};
  }

  let longTaskMs = 0;
  let driftMs = 0;
  let windowStart = performance.now();
  let lastTick = performance.now();
  let stopped = false;

  let observer: PerformanceObserver | null = null;
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      observer = new PerformanceObserver((list) => {
        if (document.hidden) return;
        for (const entry of list.getEntries()) {
          longTaskMs += entry.duration;
        }
      });
      observer.observe({ type: 'longtask', buffered: false });
    } catch {
      observer = null;
    }
  }

  const tickId = window.setInterval(() => {
    if (stopped) return;
    const now = performance.now();
    const elapsedTick = now - lastTick;
    lastTick = now;
    if (document.hidden) {
      longTaskMs = 0;
      driftMs = 0;
      windowStart = now;
      return;
    }
    if (elapsedTick > 500) {
      driftMs += elapsedTick - 500;
    }
    const windowElapsed = now - windowStart;
    if (windowElapsed >= windowMs) {
      const busy = Math.max(longTaskMs, driftMs);
      const pct = Math.min(100, Math.max(0, Math.round((busy / windowElapsed) * 100)));
      longTaskMs = 0;
      driftMs = 0;
      windowStart = now;
      onSample(pct);
    }
  }, 500);

  return () => {
    stopped = true;
    window.clearInterval(tickId);
    observer?.disconnect();
  };
}
