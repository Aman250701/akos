import type { VfsNode } from './types';
import { guessMimeType, joinPath, normalizePath, type VirtualFileSystem } from './vfs';

export interface ArchiveEntryInfo {
  name: string;
  isDir: boolean;
  size: number;
}

export interface ArchiveSummary {
  entries: ArchiveEntryInfo[];
  fileCount: number;
  totalSize: number;
}

/**
 * Validate and normalize an archive entry path to prevent zip-slip traversal.
 * Returns null for unsafe paths (absolute, drive-prefixed, `..`, or empty).
 */
export function sanitizeZipEntryPath(rawName: string): string | null {
  const normalized = rawName.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized.includes('\0')) return null;
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.some((p) => p === '..' || p === '.')) return null;
  return parts.join('/');
}

async function readNodeBytes(vfs: VirtualFileSystem, node: VfsNode): Promise<ArrayBuffer> {
  if (node.hasBlob) {
    const blob = await vfs.readBlob(node.path);
    if (!blob) throw new Error(`Missing binary payload for ${node.name}`);
    return blob.arrayBuffer();
  }
  const content = vfs.readFile(node.path);
  const b64Match = /^data:[^;]+;base64,(.*)$/s.exec(content);
  if (b64Match) {
    const bin = atob(b64Match[1]);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  return new TextEncoder().encode(content).buffer;
}

export async function inspectZipNode(vfs: VirtualFileSystem, node: VfsNode): Promise<ArchiveSummary> {
  const { default: JSZip } = await import('jszip');
  const buf = await readNodeBytes(vfs, node);
  const zip = await JSZip.loadAsync(buf);
  const entries: ArchiveEntryInfo[] = [];
  let fileCount = 0;
  let totalSize = 0;

  for (const [rawName, entry] of Object.entries(zip.files)) {
    const safe = sanitizeZipEntryPath(rawName);
    if (!safe) continue;
    const rawData = entry as unknown as { _data?: { uncompressedSize?: number } };
    const size = entry.dir ? 0 : Number(rawData._data?.uncompressedSize ?? 0);
    entries.push({ name: safe, isDir: entry.dir, size });
    if (!entry.dir) {
      fileCount += 1;
      totalSize += size;
    }
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return { entries, fileCount, totalSize };
}

export async function extractZipNode(
  vfs: VirtualFileSystem,
  node: VfsNode,
  destDir: string,
  selectedNames?: Set<string>,
): Promise<{ extractedCount: number; skippedCount: number; targetDir: string }> {
  const { default: JSZip } = await import('jszip');
  const buf = await readNodeBytes(vfs, node);
  const zip = await JSZip.loadAsync(buf);
  const safeRoot = normalizePath(destDir);
  await vfs.mkdir(safeRoot, true);

  let extractedCount = 0;
  let skippedCount = 0;

  for (const [rawName, entry] of Object.entries(zip.files)) {
    const safeRel = sanitizeZipEntryPath(rawName);
    if (!safeRel) {
      skippedCount += 1;
      continue;
    }
    if (selectedNames && !entry.dir && !selectedNames.has(safeRel)) {
      continue;
    }
    const targetPath = joinPath(safeRoot, safeRel);
    if (!targetPath.startsWith(safeRoot === '/' ? '/' : `${safeRoot}/`)) {
      skippedCount += 1;
      continue;
    }
    if (entry.dir) {
      if (!selectedNames) await vfs.mkdir(targetPath, true);
      continue;
    }
    const mimeType = guessMimeType(safeRel);
    const isText =
      mimeType.startsWith('text/') ||
      /\.(json|js|mjs|ts|tsx|jsx|css|html|htm|md|svg|xml|yaml|yml|toml|py|sh|c|h|rs|go|csv)$/i.test(
        safeRel,
      );
    if (isText) {
      const text = await entry.async('string');
      await vfs.writeFile(targetPath, text, { mimeType });
    } else {
      const u8 = await entry.async('uint8array');
      const copy = new Uint8Array(u8.byteLength);
      copy.set(u8);
      await vfs.writeBlob(targetPath, new Blob([copy], { type: mimeType }), { mimeType });
    }
    extractedCount += 1;
  }

  return { extractedCount, skippedCount, targetDir: safeRoot };
}
