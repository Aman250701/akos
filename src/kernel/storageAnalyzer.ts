import type { VirtualFileSystem } from './vfs';

export interface StorageBucket {
  id: string;
  label: string;
  bytes: number;
  count: number;
  color: string;
}

const BUCKET_DEFS: Array<{ id: string; label: string; prefix: string; color: string }> = [
  { id: 'pictures', label: 'Pictures', prefix: '/home/user/Pictures', color: '#38bdf8' },
  { id: 'documents', label: 'Documents', prefix: '/home/user/Documents', color: '#818cf8' },
  { id: 'downloads', label: 'Downloads', prefix: '/home/user/Downloads', color: '#34d399' },
  { id: 'desktop', label: 'Desktop', prefix: '/home/user/Desktop', color: '#fbbf24' },
  { id: 'trash', label: 'Recycle Bin', prefix: '/home/user/.trash', color: '#fb7185' },
  { id: 'system', label: 'System (/etc)', prefix: '/etc', color: '#94a3b8' },
];

export function analyzeVfsStorage(vfs: VirtualFileSystem): {
  buckets: StorageBucket[];
  totalBytes: number;
} {
  const map = new Map<string, StorageBucket>();
  for (const d of BUCKET_DEFS) {
    map.set(d.id, { id: d.id, label: d.label, bytes: 0, count: 0, color: d.color });
  }
  const other: StorageBucket = {
    id: 'other',
    label: 'Other',
    bytes: 0,
    count: 0,
    color: '#64748b',
  };

  let totalBytes = 0;
  for (const node of vfs.walk('/')) {
    if (node.type !== 'file') continue;
    totalBytes += node.size;
    const matched = BUCKET_DEFS.find(
      (d) => node.path === d.prefix || node.path.startsWith(`${d.prefix}/`),
    );
    const bucket = matched ? map.get(matched.id)! : other;
    bucket.bytes += node.size;
    bucket.count += 1;
  }

  const buckets = [...map.values(), other]
    .filter((b) => b.bytes > 0 || b.count > 0)
    .sort((a, b) => b.bytes - a.bytes);

  return { buckets, totalBytes };
}
