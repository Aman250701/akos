import { extractZipNode } from './archive';
import { guessMimeType, joinPath, normalizePath, type VirtualFileSystem } from './vfs';

export interface UrlImportResult {
  kind: 'file' | 'zip';
  targetPath: string;
  fileCount: number;
  skippedCount: number;
}

export function normalizeImportUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter a URL to import.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  // Convert GitHub blob URLs to raw URLs automatically for convenience
  if (parsed.hostname === 'github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 5 && parts[2] === 'blob') {
      const [owner, repo, , ref, ...rest] = parts;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest.join('/')}`;
    }
  }
  return parsed.toString();
}

function deriveFileName(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const raw = pathname.split('/').filter(Boolean).pop() ?? 'downloaded-file';
    const clean = decodeURIComponent(raw).replace(/[^a-zA-Z0-9._-]/g, '_');
    return clean || 'downloaded-file';
  } catch {
    return 'downloaded-file';
  }
}

export async function importFromUrl(
  vfs: VirtualFileSystem,
  rawUrl: string,
  destDir = '/home/user/Documents',
): Promise<UrlImportResult> {
  const url = normalizeImportUrl(rawUrl);
  const safeDest = normalizePath(destDir);
  await vfs.mkdir(safeDest, true);

  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(
      'Network or CORS error: the remote host blocked browser fetch. Try a raw.githubusercontent.com link or download locally and drag it in.',
    );
  }
  if (!res.ok) {
    throw new Error(`Download failed: HTTP ${res.status} (${res.statusText || 'error'})`);
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  const fileName = deriveFileName(url);
  const isZip = /\.zip(\?|$)/i.test(url) || contentType.includes('application/zip');

  if (isZip) {
    const buf = await res.arrayBuffer();
    const tmpPath = joinPath(safeDest, fileName.endsWith('.zip') ? fileName : `${fileName}.zip`);
    const node = await vfs.writeBlob(tmpPath, new Blob([buf], { type: 'application/zip' }), {
      mimeType: 'application/zip',
    });
    const stem = node.name.replace(/\.zip$/i, '') || 'imported';
    const extractDir = joinPath(safeDest, stem);
    const extracted = await extractZipNode(vfs, node, extractDir);
    return {
      kind: 'zip',
      targetPath: extracted.targetDir,
      fileCount: extracted.extractedCount,
      skippedCount: extracted.skippedCount,
    };
  }

  const targetPath = joinPath(safeDest, fileName);
  const mimeType = contentType.split(';')[0].trim() || guessMimeType(fileName);
  const isText =
    mimeType.startsWith('text/') ||
    /\.(json|js|mjs|ts|tsx|jsx|css|html|htm|md|svg|xml|yaml|yml|toml|py|sh|c|h|rs|go|csv)$/i.test(
      fileName,
    );

  if (isText) {
    const text = await res.text();
    await vfs.writeFile(targetPath, text, { mimeType });
  } else {
    const buf = await res.arrayBuffer();
    await vfs.writeBlob(targetPath, new Blob([buf], { type: mimeType }), { mimeType });
  }

  return { kind: 'file', targetPath, fileCount: 1, skippedCount: 0 };
}
