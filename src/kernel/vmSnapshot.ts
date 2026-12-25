import { logDiagnostic } from './diagnosticsLog';

export const SNAPSHOT_PATH = '/vm/alpine-3.25-state.bin.gz';
export const SNAPSHOT_META_PATH = '/vm/alpine-3.25-state.meta.json';
export const VM_CACHE_NAME = 'akos-vm-assets-v1';

export const EXPECTED_V86_VERSION = '0.5.494';
export const EXPECTED_MEM_MB = 256;

export interface VmSnapshotMeta {
  schemaVersion: number;
  distro: 'alpine';
  alpineVersion: string;
  v86Version: string;
  memMb: number;
  isoSize: number;
  cdromMode?: 'async' | 'sync';
  rawBytes: number;
  gzBytes: number;
  sha256: string;
  createdAt: string;
  file: string;
}

export function isSnapshotCompatible(
  meta: VmSnapshotMeta | null | undefined,
  expectedV86 = EXPECTED_V86_VERSION,
  expectedMemMb = EXPECTED_MEM_MB,
): boolean {
  if (!meta) return false;
  return (
    meta.schemaVersion === 1 &&
    meta.distro === 'alpine' &&
    meta.v86Version === expectedV86 &&
    meta.memMb === expectedMemMb &&
    meta.cdromMode === 'async' &&
    meta.rawBytes > 0
  );
}

export interface SnapshotCacheInfo {
  cached: boolean;
  bytes: number;
  shaShort: string | null;
  cacheName: string;
}

export async function getSnapshotCacheInfo(): Promise<SnapshotCacheInfo> {
  if (typeof caches === 'undefined') {
    return { cached: false, bytes: 0, shaShort: null, cacheName: VM_CACHE_NAME };
  }
  try {
    const cache = await caches.open(VM_CACHE_NAME);
    const keys = await cache.keys();
    let total = 0;
    let shaShort: string | null = null;
    let found = false;
    for (const req of keys) {
      const url = new URL(req.url);
      if (url.pathname !== SNAPSHOT_PATH) continue;
      found = true;
      shaShort = url.searchParams.get('sha');
      const res = await cache.match(req);
      if (res) {
        const buf = await res.arrayBuffer();
        total += buf.byteLength;
      }
    }
    return { cached: found, bytes: total, shaShort, cacheName: VM_CACHE_NAME };
  } catch (err) {
    logDiagnostic('vm:cache-info', err);
    return { cached: false, bytes: 0, shaShort: null, cacheName: VM_CACHE_NAME };
  }
}

export async function clearCachedSnapshot(meta?: VmSnapshotMeta | null): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(VM_CACHE_NAME);
    if (meta?.sha256) {
      await cache.delete(`${SNAPSHOT_PATH}?sha=${meta.sha256.slice(0, 12)}`);
      return;
    }
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((req) => new URL(req.url).pathname === SNAPSHOT_PATH)
        .map((req) => cache.delete(req)),
    );
  } catch (err) {
    logDiagnostic('vm:cache-clear', err);
  }
}

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function fetchSnapshotMeta(): Promise<VmSnapshotMeta | null> {
  try {
    const res = await fetch(SNAPSHOT_META_PATH, { cache: 'no-cache' });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/html')) return null;
    const meta = (await res.json()) as VmSnapshotMeta;
    if (!isSnapshotCompatible(meta)) {
      logDiagnostic(
        'vm:snapshot-meta',
        `Incompatible snapshot metadata (v86=${meta?.v86Version}, mem=${meta?.memMb}MB)`,
      );
      return null;
    }
    return meta;
  } catch {
    return null;
  }
}

async function gunzipIfNeeded(bytes: Uint8Array): Promise<ArrayBuffer> {
  if (!isGzipBytes(bytes)) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream(gzip) unavailable in this browser');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export async function loadCachedSnapshotBuffer(
  meta: VmSnapshotMeta,
  onProgress?: (text: string) => void,
): Promise<{ buffer: ArrayBuffer; fromCache: boolean } | null> {
  try {
    const cacheKey = `${SNAPSHOT_PATH}?sha=${meta.sha256.slice(0, 12)}`;
    const hasCache = typeof caches !== 'undefined';

    if (hasCache) {
      try {
        const cache = await caches.open(VM_CACHE_NAME);
        const cached = await cache.match(cacheKey);
        if (cached) {
          onProgress?.('Restoring cached Alpine snapshot…');
          const gzBytes = new Uint8Array(await cached.arrayBuffer());
          const buffer = await gunzipIfNeeded(gzBytes);
          return { buffer, fromCache: true };
        }
      } catch (err) {
        logDiagnostic('vm:cache-read', err);
      }
    }

    onProgress?.('Downloading Alpine snapshot…');
    const res = await fetch(SNAPSHOT_PATH);
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/html')) return null;

    const total = Number(res.headers.get('content-length') || meta.gzBytes || 0);
    let rawBytes: Uint8Array;

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          if (total > 0) {
            const pct = Math.min(100, Math.round((received / total) * 100));
            onProgress?.(`Downloading Alpine snapshot (${pct}%)…`);
          }
        }
      }
      rawBytes = new Uint8Array(received);
      let offset = 0;
      for (const c of chunks) {
        rawBytes.set(c, offset);
        offset += c.byteLength;
      }
    } else {
      rawBytes = new Uint8Array(await res.arrayBuffer());
    }

    // Cache the compressed bytes for near-instant repeat visits and evict older snapshot SHAs
    if (hasCache && rawBytes.byteLength > 0) {
      try {
        const cache = await caches.open(VM_CACHE_NAME);
        const existingKeys = await cache.keys();
        await Promise.all(
          existingKeys
            .filter((req) => {
              const u = new URL(req.url);
              return u.pathname === SNAPSHOT_PATH && `${u.pathname}${u.search}` !== cacheKey;
            })
            .map((req) => cache.delete(req)),
        );
        const cacheCopy = new Uint8Array(rawBytes.byteLength);
        cacheCopy.set(rawBytes);
        await cache.put(
          cacheKey,
          new Response(cacheCopy, {
            headers: { 'Content-Type': 'application/octet-stream' },
          }),
        );
      } catch (err) {
        logDiagnostic('vm:cache-write', err);
      }
    }

    onProgress?.('Decompressing Alpine snapshot…');
    const buffer = await gunzipIfNeeded(rawBytes);
    return { buffer, fromCache: false };
  } catch (err) {
    logDiagnostic('vm:snapshot-load', err);
    return null;
  }
}
