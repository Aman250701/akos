import { logDiagnostic } from './diagnosticsLog';
import type { TypedEventBus } from './eventBus';
import type { KernelEventMap, MountEntry, VfsNode, VfsNodeType } from './types';

const DB_NAME = 'akos_vfs_v1';
const DB_VERSION = 2;
const STORE_NAME = 'nodes';
const BLOB_STORE = 'blobs';
export const TRASH_DIR = '/home/user/.trash';
const TRASH_MANIFEST_PATH = '/home/user/.trash/.manifest.json';

export interface TrashMetaEntry {
  originalPath: string;
  deletedAt: number;
}

export type TrashManifest = Record<string, TrashMetaEntry>;

export interface VfsSnapshot {
  version: number;
  exportedAt: number;
  nodes: VfsNode[];
}

export interface VfsUsage {
  totalBytes: number;
  fileCount: number;
  dirCount: number;
  quotaBytes: number;
  driver: string;
}

export function normalizePath(input: string, cwd = '/'): string {
  const raw = input.startsWith('/') ? input : `${cwd === '/' ? '' : cwd}/${input}`;
  const parts = raw.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return '/' + stack.join('/');
}

export function dirname(path: string): string {
  const norm = normalizePath(path);
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

export function basename(path: string): string {
  const norm = normalizePath(path);
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return norm.slice(idx + 1);
}

export function joinPath(base: string, ...segments: string[]): string {
  return normalizePath([base, ...segments].join('/'));
}

export function guessMimeType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.txt') || lower.endsWith('.log')) return 'text/plain';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'text/typescript';
  if (lower.endsWith('.css')) return 'text/css';
  if (lower.endsWith('.html')) return 'text/html';
  if (lower.endsWith('.sh')) return 'application/x-sh';
  if (lower.endsWith('.py')) return 'text/x-python';
  if (lower.endsWith('.c') || lower.endsWith('.h')) return 'text/x-c';
  if (lower.endsWith('.rs')) return 'text/x-rust';
  if (lower.endsWith('.go')) return 'text/x-go';
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'text/yaml';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.xml')) return 'application/xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.gz') || lower.endsWith('.tgz')) return 'application/gzip';
  if (lower.endsWith('.wasm')) return 'application/wasm';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return 'application/octet-stream';
}

const TEXT_EXT_RE =
  /\.(txt|md|markdown|json|js|mjs|cjs|ts|tsx|jsx|css|scss|html|htm|xml|svg|sh|bash|zsh|py|c|h|cpp|hpp|rs|go|java|rb|php|sql|yaml|yml|toml|ini|conf|cfg|env|csv|log)$/i;

export function isLikelyTextFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  if (
    file.type === 'application/json' ||
    file.type === 'application/javascript' ||
    file.type === 'application/xml' ||
    file.type === 'image/svg+xml'
  ) {
    return true;
  }
  if (file.type.startsWith('image/') || file.type === 'application/pdf' || file.type === 'application/zip') {
    return false;
  }
  return TEXT_EXT_RE.test(file.name);
}

const BASE64_DATA_URL_RE = /^data:([^;]+);base64,(.*)$/s;

export function isBase64DataUrl(content: string): boolean {
  return BASE64_DATA_URL_RE.test(content);
}

export function dataUrlToBlob(content: string, fallbackMime = 'application/octet-stream'): Blob {
  const base64Match = BASE64_DATA_URL_RE.exec(content);
  if (base64Match) {
    const bin = atob(base64Match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: base64Match[1] || fallbackMime });
  }
  return new Blob([content], { type: fallbackMime });
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const mime = blob.type || 'application/octet-stream';
  return `data:${mime};base64,${btoa(binary)}`;
}

export function vfsContentToBlob(node: Pick<VfsNode, 'content' | 'mimeType' | 'name'>): Blob {
  const content = node.content ?? '';
  if (content.startsWith('data:image/svg+xml;charset=utf-8,')) {
    const svg = decodeURIComponent(content.slice('data:image/svg+xml;charset=utf-8,'.length));
    return new Blob([svg], { type: 'image/svg+xml' });
  }
  if (isBase64DataUrl(content)) {
    return dataUrlToBlob(content, node.mimeType || 'application/octet-stream');
  }
  return new Blob([content], { type: node.mimeType || 'text/plain;charset=utf-8' });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadVfsNodeToHost(node: VfsNode): void {
  if (node.type !== 'file') return;
  downloadBlob(vfsContentToBlob(node), node.name);
}

export async function downloadVfsNodeToHostAsync(
  vfs: VirtualFileSystem,
  node: VfsNode,
): Promise<void> {
  if (node.type !== 'file') return;
  if (node.hasBlob) {
    const blob = await vfs.readBlob(node.path);
    if (blob) {
      downloadBlob(blob, node.name);
      return;
    }
  }
  downloadVfsNodeToHost(node);
}

export async function downloadFolderAsZip(vfs: VirtualFileSystem, dirPath: string): Promise<number> {
  const norm = normalizePath(dirPath);
  const stat = vfs.stat(norm);
  if (!stat || stat.type !== 'directory') {
    throw new Error(`Not a directory: ${norm}`);
  }
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const nodes = vfs.walk(norm);
  let fileCount = 0;

  for (const node of nodes) {
    if (node.path === norm) continue;
    const rel = node.path.slice(norm === '/' ? 1 : norm.length + 1);
    if (!rel) continue;
    if (node.type === 'directory') {
      zip.folder(rel);
    } else {
      const blob = node.hasBlob ? await vfs.readBlob(node.path) : vfsContentToBlob(node);
      const buf = blob ? await blob.arrayBuffer() : new ArrayBuffer(0);
      zip.file(rel, buf);
      fileCount += 1;
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(blob, `${norm === '/' ? 'akos-root' : basename(norm)}.zip`);
  return fileCount;
}

export async function importHostFilesToVfs(
  vfs: VirtualFileSystem,
  targetDir: string,
  fileList: FileList | File[],
): Promise<number> {
  const files = Array.from(fileList);
  for (const file of files) {
    const dest = joinPath(targetDir, file.name);
    if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
      const svgText = await file.text();
      await vfs.writeFile(dest, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`, {
        mimeType: 'image/svg+xml',
      });
    } else if (isLikelyTextFile(file)) {
      const text = await file.text();
      await vfs.writeFile(dest, text, { mimeType: file.type || guessMimeType(file.name) });
    } else {
      // Store binary uploads directly as Blobs in IndexedDB without base64 inflation in RAM
      await vfs.writeBlob(dest, file, { mimeType: file.type || guessMimeType(file.name) });
    }
  }
  return files.length;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function byteLength(str: string): number {
  return new TextEncoder().encode(str).byteLength;
}

const SAMPLE_CARD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="50%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#0b1120"/>
    </linearGradient>
    <radialGradient id="glow1" cx="25%" cy="30%" r="50%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="78%" cy="72%" r="50%">
      <stop offset="0%" stop-color="#818cf8" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#818cf8" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="800" height="500" fill="url(#bg)"/>
  <rect width="800" height="500" fill="url(#glow1)"/>
  <rect width="800" height="500" fill="url(#glow2)"/>
  <path d="M0 360 Q200 290 400 345 T800 315 L800 500 L0 500 Z" fill="#0ea5e9" fill-opacity="0.16"/>
  <path d="M0 405 Q220 350 460 395 T800 375 L800 500 L0 500 Z" fill="#6366f1" fill-opacity="0.22"/>
  <circle cx="610" cy="145" r="54" fill="#e0f2fe" fill-opacity="0.88"/>
  <text x="64" y="138" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="56" font-weight="700" letter-spacing="-1">AKOS</text>
  <text x="66" y="180" fill="#94a3b8" font-family="monospace" font-size="20">Horizon Artwork · /home/user/Pictures/horizon-card.svg</text>
  <text x="66" y="214" fill="#38bdf8" font-family="monospace" font-size="16">Open in Canvas Studio to draw or save as PNG</text>
</svg>`;

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const DEFAULT_MOUNTS: MountEntry[] = [
  {
    mountPoint: '/',
    fsType: 'akos-idbfs',
    source: `IndexedDB::${DB_NAME}`,
    status: 'mounted',
    description: 'Persistent browser virtual filesystem with in-memory write-through cache.',
  },
  {
    mountPoint: '/sys',
    fsType: 'akos-sysfs',
    source: 'kernel://state',
    status: 'mounted',
    description: 'Kernel descriptors, mount table, and runtime metadata.',
  },
  {
    mountPoint: '/mnt/linux',
    fsType: '9p-v86',
    source: 'v86://alpine-3.25',
    status: 'mounted',
    description: 'Live two-way 9P host share bridged to /mnt/home/user inside Alpine Linux 3.25.',
  },
];

export class VirtualFileSystem {
  private nodes = new Map<string, VfsNode>();
  private memBlobs = new Map<string, Blob>();
  private db: IDBDatabase | null = null;
  private driver: 'indexeddb' | 'memory' = 'memory';
  private initialized = false;
  private bus: TypedEventBus<KernelEventMap>;

  constructor(bus: TypedEventBus<KernelEventMap>) {
    this.bus = bus;
  }

  getDriverName(): string {
    return this.driver === 'indexeddb' ? 'IndexedDB (Persistent)' : 'In-Memory Fallback';
  }

  getMounts(): MountEntry[] {
    return DEFAULT_MOUNTS.map((m) => ({ ...m }));
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    try {
      this.db = await this.openDb();
      this.driver = 'indexeddb';
      const stored = await this.loadAllFromDb();
      if (stored.length > 0) {
        const migratedNodes: VfsNode[] = [];
        const migratedBlobs: Array<{ path: string; blob: Blob }> = [];
        for (const node of stored) {
          if (node.type === 'file' && node.content && isBase64DataUrl(node.content)) {
            const blob = dataUrlToBlob(node.content, node.mimeType);
            const slim: VfsNode = { ...node, content: undefined, hasBlob: true, size: blob.size };
            this.nodes.set(slim.path, slim);
            migratedNodes.push(slim);
            migratedBlobs.push({ path: slim.path, blob });
          } else {
            this.nodes.set(node.path, node);
          }
        }
        if (migratedNodes.length > 0) {
          await this.applyDbBatch(migratedNodes, [], migratedBlobs, []);
        }
        // Ensure core directories exist even after partial restores
        if (!this.nodes.has('/')) {
          this.seedDefaults();
          await this.persistAll();
        }
      } else {
        this.seedDefaults();
        await this.persistAll();
      }
    } catch (err) {
      logDiagnostic('vfs:init', err);
      this.driver = 'memory';
      this.seedDefaults();
    }
    this.initialized = true;
  }

  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'path' });
        }
        if (!db.objectStoreNames.contains(BLOB_STORE)) {
          db.createObjectStore(BLOB_STORE, { keyPath: 'path' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    });
  }

  private loadAllFromDb(): Promise<VfsNode[]> {
    return new Promise((resolve, reject) => {
      if (!this.db) {
        resolve([]);
        return;
      }
      const tx = this.db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as VfsNode[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to load VFS'));
    });
  }

  private async getBlobRecord(path: string): Promise<Blob | null> {
    if (!this.db) return this.memBlobs.get(path) ?? null;
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(BLOB_STORE, 'readonly');
      const req = tx.objectStore(BLOB_STORE).get(path);
      req.onsuccess = () => {
        const rec = req.result as { path: string; blob: Blob } | undefined;
        resolve(rec?.blob ?? null);
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to read VFS blob'));
    });
  }

  private async persistNode(node: VfsNode, blobPut?: Blob | null, blobDelete = false): Promise<void> {
    if (!this.db) return;
    await new Promise<void>((resolve, reject) => {
      const storeNames = blobPut !== undefined || blobDelete ? [STORE_NAME, BLOB_STORE] : [STORE_NAME];
      const tx = this.db!.transaction(storeNames, 'readwrite');
      tx.objectStore(STORE_NAME).put(node);
      if (blobPut) {
        tx.objectStore(BLOB_STORE).put({ path: node.path, blob: blobPut });
      } else if (blobDelete) {
        tx.objectStore(BLOB_STORE).delete(node.path);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private async applyDbBatch(
    puts: VfsNode[],
    deletes: string[],
    blobPuts: Array<{ path: string; blob: Blob }> = [],
    blobDeletes: string[] = [],
  ): Promise<void> {
    if (
      !this.db ||
      (puts.length === 0 && deletes.length === 0 && blobPuts.length === 0 && blobDeletes.length === 0)
    ) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const useBlobs = blobPuts.length > 0 || blobDeletes.length > 0;
      const tx = this.db!.transaction(useBlobs ? [STORE_NAME, BLOB_STORE] : [STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const path of deletes) store.delete(path);
      for (const node of puts) store.put(node);
      if (useBlobs) {
        const bStore = tx.objectStore(BLOB_STORE);
        for (const path of blobDeletes) bStore.delete(path);
        for (const entry of blobPuts) bStore.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private async persistAll(blobs?: Array<{ path: string; blob: Blob }>): Promise<void> {
    if (!this.db) return;
    await new Promise<void>((resolve, reject) => {
      const tx = this.db!.transaction([STORE_NAME, BLOB_STORE], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const bStore = tx.objectStore(BLOB_STORE);
      store.clear();
      bStore.clear();
      for (const node of this.nodes.values()) {
        store.put(node);
      }
      if (blobs) {
        for (const entry of blobs) {
          bStore.put(entry);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  private makeNode(
    path: string,
    type: VfsNodeType,
    content?: string,
    mimeType?: string,
  ): VfsNode {
    const now = Date.now();
    const norm = normalizePath(path);
    const body = type === 'file' ? content ?? '' : undefined;
    return {
      path: norm,
      name: basename(norm),
      type,
      parentPath: norm === '/' ? null : dirname(norm),
      size: body !== undefined ? byteLength(body) : 0,
      mimeType: type === 'directory' ? 'inode/directory' : mimeType ?? guessMimeType(norm),
      content: body,
      createdAt: now,
      updatedAt: now,
      mode: type === 'directory' ? 'drwxr-xr-x' : '-rw-r--r--',
    };
  }

  private seedDefaults(): void {
    this.nodes.clear();
    this.memBlobs.clear();
    const dirs = [
      '/',
      '/bin',
      '/etc',
      '/etc/akos',
      '/home',
      '/home/user',
      '/home/user/Desktop',
      '/home/user/Documents',
      '/home/user/Documents/projects',
      '/home/user/Downloads',
      '/home/user/Pictures',
      TRASH_DIR,
      '/mnt',
      '/mnt/linux',
      '/sys',
      '/tmp',
    ];
    for (const dir of dirs) {
      this.nodes.set(dir, this.makeNode(dir, 'directory'));
    }

    const files: Array<{ path: string; content: string; mime?: string }> = [
      {
        path: '/home/user/Desktop/Welcome.md',
        content: `# Welcome to AKOS

You are running **AKOS v0.1.0**, a browser-native operating system with a hybrid microkernel design.

## Try These Right Now
- **File Explorer**: Drag real files from your PC straight into any folder.
- **Terminal**: Run \`neofetch\`, \`tree /home/user\`, \`ps\`, or \`cat Welcome.md | grep AKOS\`.
- **Notes & Code**: Edit this file and hit **Ctrl+S** — changes persist in IndexedDB across refreshes.
- **Canvas Studio**: Open \`/home/user/Pictures/horizon-card.svg\` or sketch and export a PNG.
- **Spotlight Launcher**: Press **Alt+Space** or **Ctrl+K** to search apps and files.
- **Window Snapping**: Drag any window to the left, right, or top edge of the screen.

## Keyboard Shortcuts
| Shortcut | Action |
| --- | --- |
| \`Alt + Space\` / \`Ctrl + K\` | Open Launcher |
| \`Ctrl + Alt + T\` | Open Terminal |
| \`Alt + Tab\` | Cycle Windows |
| \`Ctrl + S\` | Save file in Editor |
`,
      },
      {
        path: '/home/user/Desktop/Roadmap.txt',
        content: `AKOS Development Roadmap
========================

[x] Phase 1 — Core Shell & Window Manager
    - Boot sequence with live kernel init logs
    - Drag, 8-way resize, edge snap, maximize/minimize, z-index focus
    - Floating dock, Spotlight launcher, notifications, dark/light themes

[x] Phase 2 — Persistent VFS & Built-in Apps
    - IndexedDB-backed virtual filesystem with JSON export/reset
    - File Explorer with host drag-and-drop import
    - POSIX-inspired Terminal shell (pipes, redirects, history, tab-complete)
    - Notes & Code Editor (live Markdown preview), Canvas Studio, Calc, Tasks, Settings

[ ] Phase 3 — Real Linux Subsystem (v86 / WASM)
    - Mount Alpine Linux x86 image via v86 in Terminal subsystem tab
    - Snapshot boot (~1-2s) with COOP/COEP SharedArrayBuffer already configured
    - Bridge AKOS VFS <-> Linux guest over 9P at /mnt/linux
`,
      },
      {
        path: '/home/user/Documents/AKOS Architecture.md',
        content: `# AKOS Architecture Overview

\`\`\`
+-----------------------------------------------------------+
|                       Desktop Shell                       |
|  BootScreen · WindowManager · Dock · Launcher · Toasts    |
+-----------------------------------------------------------+
|                        Built-in Apps                      |
|  Explorer · Terminal · Editor · Paint · Calc · Tasks      |
+-----------------------------------------------------------+
|                        AKOS Kernel                        |
|  TypedEventBus (IPC) · ProcessManager · AppRegistry       |
+-----------------------------------------------------------+
|                  Virtual File System (VFS)                |
|  /           -> IndexedDB (persistent write-through)      |
|  /sys        -> Kernel virtual descriptors                |
|  /mnt/linux  -> Reserved 9P bridge for v86 Alpine guest   |
+-----------------------------------------------------------+
\`\`\`

Why Hybrid instead of pure Linux-in-WASM?
- **Instant boot** (<1s) and smooth 60fps desktop interactions
- **Real OS design** under your control (window manager, IPC, VFS, PIDs)
- **Clean upgrade path** to real Linux compute when Phase 3 mounts \`/mnt/linux\`
`,
      },
      {
        path: '/home/user/Documents/notes.txt',
        content: `Quick scratchpad inside /home/user/Documents/notes.txt.
Everything here is persisted in your browser's IndexedDB store.
Try running in Terminal:
  grep -n IndexedDB ~/Documents/notes.txt
`,
      },
      {
        path: '/home/user/Documents/projects/hello.js',
        content: `// Sample script inside AKOS VFS
function greet(name = "AKOS") {
  return \`Hello from \${name}!\`;
}

console.log(greet());
`,
      },
      {
        path: '/home/user/Pictures/horizon-card.svg',
        content: svgToDataUrl(SAMPLE_CARD_SVG),
        mime: 'image/svg+xml',
      },
      {
        path: '/etc/hostname',
        content: 'akos-web\n',
      },
      {
        path: '/etc/os-release',
        content: `NAME="AKOS"
VERSION="0.1.0"
ID=akos
PRETTY_NAME="AKOS 0.1.0 (Browser Microkernel)"
HOME_URL="https://akos-linux.vercel.app/"
KERNEL_ARCH="web-x86_64"
`,
      },
      {
        path: '/bin/README.txt',
        content: `AKOS built-in shell commands are implemented in src/kernel/shell.ts.
Type 'help' inside Terminal for the complete command reference.
`,
      },
      {
        path: '/sys/mounts.json',
        content: JSON.stringify(DEFAULT_MOUNTS, null, 2) + '\n',
      },
      {
        path: '/mnt/linux/README.txt',
        content: `Mount Point: /mnt/linux (9p-v86)

AKOS includes a real x86-to-WASM Alpine Linux 3.25 VM powered by v86.
Open Terminal -> "Alpine Linux" and click "Boot Alpine 3.25" to start it.

All of /home/user (Desktop, Documents, Downloads, Pictures) syncs live
two-way with /mnt/home/user inside Linux (and symlinks under ~/ on boot).
`,
      },
    ];

    for (const file of files) {
      this.nodes.set(file.path, this.makeNode(file.path, 'file', file.content, file.mime));
    }
  }

  stat(path: string, cwd = '/'): VfsNode | null {
    const norm = normalizePath(path, cwd);
    const node = this.nodes.get(norm);
    return node ? { ...node } : null;
  }

  exists(path: string, cwd = '/'): boolean {
    return this.nodes.has(normalizePath(path, cwd));
  }

  readdir(path: string, cwd = '/'): VfsNode[] {
    const norm = normalizePath(path, cwd);
    const dir = this.nodes.get(norm);
    if (!dir || dir.type !== 'directory') {
      throw new Error(`Not a directory: ${norm}`);
    }
    const items: VfsNode[] = [];
    for (const node of this.nodes.values()) {
      if (node.parentPath === norm) {
        items.push({ ...node });
      }
    }
    return items.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  readFile(path: string, cwd = '/'): string {
    const norm = normalizePath(path, cwd);
    const node = this.nodes.get(norm);
    if (!node) throw new Error(`No such file: ${norm}`);
    if (node.type !== 'file') throw new Error(`Is a directory: ${norm}`);
    return node.content ?? '';
  }

  async readBlob(path: string, cwd = '/'): Promise<Blob | null> {
    const norm = normalizePath(path, cwd);
    const node = this.nodes.get(norm);
    if (!node || node.type !== 'file') return null;
    if (node.hasBlob) return this.getBlobRecord(norm);
    return vfsContentToBlob(node);
  }

  async readDataUrl(path: string, cwd = '/'): Promise<string> {
    const norm = normalizePath(path, cwd);
    const node = this.nodes.get(norm);
    if (!node) throw new Error(`No such file: ${norm}`);
    if (node.type !== 'file') throw new Error(`Is a directory: ${norm}`);
    if (node.hasBlob) {
      const blob = await this.getBlobRecord(norm);
      if (!blob) return '';
      return blobToDataUrl(blob);
    }
    return node.content ?? '';
  }

  async writeBlob(
    path: string,
    blob: Blob,
    options?: { cwd?: string; mimeType?: string; silent?: boolean; source?: 'guest' },
  ): Promise<VfsNode> {
    const norm = normalizePath(path, options?.cwd ?? '/');
    const parent = dirname(norm);
    if (!this.nodes.has(parent)) {
      await this.mkdir(parent, true);
    }
    const parentNode = this.nodes.get(parent);
    if (!parentNode || parentNode.type !== 'directory') {
      throw new Error(`Parent is not a directory: ${parent}`);
    }
    const existing = this.nodes.get(norm);
    if (existing && existing.type === 'directory') {
      throw new Error(`Is a directory: ${norm}`);
    }
    const now = Date.now();
    const mime = options?.mimeType ?? (blob.type || guessMimeType(norm));
    const node: VfsNode = {
      path: norm,
      name: basename(norm),
      type: 'file',
      parentPath: norm === '/' ? null : dirname(norm),
      size: blob.size,
      mimeType: mime,
      content: undefined,
      hasBlob: true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      mode: existing?.mode ?? '-rw-r--r--',
    };
    this.nodes.set(norm, node);
    this.memBlobs.set(norm, blob);
    await this.persistNode(node, blob);
    if (!options?.silent) {
      this.bus.emit('vfs:change', { path: norm, op: 'write', source: options?.source });
    }
    return { ...node };
  }

  async writeFile(
    path: string,
    content: string,
    options?: { cwd?: string; mimeType?: string; silent?: boolean; source?: 'guest' },
  ): Promise<VfsNode> {
    // Route base64 binary payloads into the lazy IndexedDB blobs store automatically
    if (isBase64DataUrl(content)) {
      const blob = dataUrlToBlob(content, options?.mimeType ?? guessMimeType(path));
      return this.writeBlob(path, blob, options);
    }

    const norm = normalizePath(path, options?.cwd ?? '/');
    const parent = dirname(norm);
    if (!this.nodes.has(parent)) {
      await this.mkdir(parent, true);
    }
    const parentNode = this.nodes.get(parent);
    if (!parentNode || parentNode.type !== 'directory') {
      throw new Error(`Parent is not a directory: ${parent}`);
    }

    const existing = this.nodes.get(norm);
    if (existing && existing.type === 'directory') {
      throw new Error(`Is a directory: ${norm}`);
    }

    const hadBlob = Boolean(existing?.hasBlob);
    const now = Date.now();
    const node: VfsNode = existing
      ? {
          ...existing,
          content,
          hasBlob: false,
          size: byteLength(content),
          mimeType: options?.mimeType ?? existing.mimeType,
          updatedAt: now,
        }
      : this.makeNode(norm, 'file', content, options?.mimeType);

    this.nodes.set(norm, node);
    if (hadBlob) this.memBlobs.delete(norm);
    await this.persistNode(node, undefined, hadBlob);
    if (!options?.silent) {
      this.bus.emit('vfs:change', { path: norm, op: 'write', source: options?.source });
    }
    return { ...node };
  }

  async appendFile(path: string, content: string, cwd = '/'): Promise<VfsNode> {
    const norm = normalizePath(path, cwd);
    const existing = this.nodes.get(norm);
    if (existing && existing.type === 'directory') {
      throw new Error(`Is a directory: ${norm}`);
    }
    const nextContent = (existing?.content ?? '') + content;
    return this.writeFile(norm, nextContent);
  }

  async mkdir(
    path: string,
    recursive = false,
    cwd = '/',
    options?: { source?: 'guest' },
  ): Promise<VfsNode> {
    const norm = normalizePath(path, cwd);
    if (this.nodes.has(norm)) {
      const existing = this.nodes.get(norm)!;
      if (existing.type === 'directory') {
        if (recursive) return { ...existing };
        throw new Error(`Directory already exists: ${norm}`);
      }
      throw new Error(`File exists: ${norm}`);
    }

    const parent = dirname(norm);
    if (!this.nodes.has(parent)) {
      if (!recursive) throw new Error(`Parent directory does not exist: ${parent}`);
      await this.mkdir(parent, true, '/', options);
    }

    const node = this.makeNode(norm, 'directory');
    this.nodes.set(norm, node);
    await this.persistNode(node);
    this.bus.emit('vfs:change', { path: norm, op: 'mkdir', source: options?.source });
    return { ...node };
  }

  async delete(
    path: string,
    recursive = false,
    cwd = '/',
    options?: { source?: 'guest' },
  ): Promise<void> {
    const norm = normalizePath(path, cwd);
    if (norm === '/') throw new Error('Cannot remove root directory /');
    const node = this.nodes.get(norm);
    if (!node) throw new Error(`No such file or directory: ${norm}`);

    const deletedPaths: string[] = [];
    const blobDeletes: string[] = [];
    if (node.type === 'directory') {
      const prefix = `${norm}/`;
      const descendants = [...this.nodes.keys()].filter((k) => k.startsWith(prefix));
      if (descendants.length > 0 && !recursive) {
        throw new Error(`Directory not empty: ${norm}`);
      }
      for (const d of descendants) {
        if (this.nodes.get(d)?.hasBlob) blobDeletes.push(d);
        this.nodes.delete(d);
        this.memBlobs.delete(d);
        deletedPaths.push(d);
      }
    }

    if (node.hasBlob) blobDeletes.push(norm);
    this.nodes.delete(norm);
    this.memBlobs.delete(norm);
    deletedPaths.push(norm);
    await this.applyDbBatch([], deletedPaths, [], blobDeletes);
    this.bus.emit('vfs:change', { path: norm, op: 'delete', source: options?.source });
  }

  async rename(srcPath: string, dstPath: string, cwd = '/'): Promise<VfsNode> {
    const src = normalizePath(srcPath, cwd);
    const dstRaw = normalizePath(dstPath, cwd);
    if (src === '/') throw new Error('Cannot move root directory /');
    const node = this.nodes.get(src);
    if (!node) throw new Error(`No such file or directory: ${src}`);

    const existingDst = this.nodes.get(dstRaw);
    const dst =
      existingDst && existingDst.type === 'directory' ? joinPath(dstRaw, basename(src)) : dstRaw;

    if (src === dst) return { ...node };
    if (dst.startsWith(`${src}/`)) {
      throw new Error('Cannot move a directory into itself');
    }

    const parent = dirname(dst);
    const parentNode = this.nodes.get(parent);
    if (!parentNode || parentNode.type !== 'directory') {
      throw new Error(`Destination parent not found: ${parent}`);
    }

    const now = Date.now();
    const entriesToMove: Array<[string, VfsNode]> = [];
    if (node.type === 'directory') {
      const prefix = `${src}/`;
      for (const [key, val] of this.nodes.entries()) {
        if (key === src || key.startsWith(prefix)) {
          entriesToMove.push([key, val]);
        }
      }
    } else {
      entriesToMove.push([src, node]);
    }

    const puts: VfsNode[] = [];
    const deletes: string[] = [];
    const blobPuts: Array<{ path: string; blob: Blob }> = [];
    const blobDeletes: string[] = [];
    for (const [oldPath, oldNode] of entriesToMove) {
      const nextPath = oldPath === src ? dst : dst + oldPath.slice(src.length);
      this.nodes.delete(oldPath);
      deletes.push(oldPath);
      if (oldNode.hasBlob) {
        const blob = await this.getBlobRecord(oldPath);
        this.memBlobs.delete(oldPath);
        blobDeletes.push(oldPath);
        if (blob) {
          this.memBlobs.set(nextPath, blob);
          blobPuts.push({ path: nextPath, blob });
        }
      }
      const moved: VfsNode = {
        ...oldNode,
        path: nextPath,
        name: basename(nextPath),
        parentPath: nextPath === '/' ? null : dirname(nextPath),
        updatedAt: now,
      };
      this.nodes.set(nextPath, moved);
      puts.push(moved);
    }
    await this.applyDbBatch(puts, deletes, blobPuts, blobDeletes);

    this.bus.emit('vfs:change', { path: dst, prevPath: src, op: 'rename' });
    return { ...this.nodes.get(dst)! };
  }

  async copy(srcPath: string, dstPath: string, cwd = '/'): Promise<VfsNode> {
    const src = normalizePath(srcPath, cwd);
    const dstRaw = normalizePath(dstPath, cwd);
    const node = this.nodes.get(src);
    if (!node) throw new Error(`No such file or directory: ${src}`);

    const existingDst = this.nodes.get(dstRaw);
    const dst =
      existingDst && existingDst.type === 'directory' ? joinPath(dstRaw, basename(src)) : dstRaw;

    if (node.type === 'file') {
      if (node.hasBlob) {
        const blob = await this.getBlobRecord(src);
        if (blob) return this.writeBlob(dst, blob, { mimeType: node.mimeType });
      }
      return this.writeFile(dst, node.content ?? '', { mimeType: node.mimeType });
    }

    if (dst === src || dst.startsWith(`${src}/`)) {
      throw new Error('Cannot copy a directory into itself');
    }

    await this.mkdir(dst, true);
    const prefix = `${src}/`;
    const children = [...this.nodes.values()]
      .filter((n) => n.path.startsWith(prefix))
      .sort((a, b) => a.path.length - b.path.length);

    for (const child of children) {
      const target = dst + child.path.slice(src.length);
      if (child.type === 'directory') {
        await this.mkdir(target, true);
      } else if (child.hasBlob) {
        const blob = await this.getBlobRecord(child.path);
        if (blob) {
          await this.writeBlob(target, blob, { mimeType: child.mimeType, silent: true });
        }
      } else {
        await this.writeFile(target, child.content ?? '', {
          mimeType: child.mimeType,
          silent: true,
        });
      }
    }

    this.bus.emit('vfs:change', { path: dst, op: 'copy' });
    return { ...this.nodes.get(dst)! };
  }

  walk(rootPath = '/'): VfsNode[] {
    const norm = normalizePath(rootPath);
    const root = this.nodes.get(norm);
    if (!root) return [];
    const prefix = norm === '/' ? '/' : `${norm}/`;
    return [...this.nodes.values()]
      .filter((n) => n.path === norm || n.path.startsWith(prefix))
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((n) => ({ ...n }));
  }

  search(query: string, rootPath = '/'): VfsNode[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return this.walk(rootPath).filter(
      (node) => node.path !== '/' && node.name.toLowerCase().includes(q),
    );
  }

  getUsage(): VfsUsage {
    let totalBytes = 0;
    let fileCount = 0;
    let dirCount = 0;
    for (const node of this.nodes.values()) {
      if (node.type === 'directory') {
        dirCount += 1;
      } else {
        fileCount += 1;
        totalBytes += node.size;
      }
    }
    return {
      totalBytes,
      fileCount,
      dirCount,
      quotaBytes: 50 * 1024 * 1024, // 50 MB soft display quota for VFS
      driver: this.getDriverName(),
    };
  }

  exportSnapshot(): VfsSnapshot {
    return {
      version: 2,
      exportedAt: Date.now(),
      nodes: [...this.nodes.values()].map((n) => ({ ...n })),
    };
  }

  async exportSnapshotAsync(): Promise<VfsSnapshot> {
    const nodes: VfsNode[] = [];
    for (const node of this.nodes.values()) {
      if (node.hasBlob) {
        const blob = await this.getBlobRecord(node.path);
        const content = blob ? await blobToDataUrl(blob) : '';
        nodes.push({ ...node, content, hasBlob: false });
      } else {
        nodes.push({ ...node });
      }
    }
    return {
      version: 2,
      exportedAt: Date.now(),
      nodes,
    };
  }

  async importSnapshot(snapshot: VfsSnapshot): Promise<void> {
    if (!snapshot || !Array.isArray(snapshot.nodes) || snapshot.nodes.length === 0) {
      throw new Error('Invalid AKOS VFS backup file');
    }
    this.nodes.clear();
    this.memBlobs.clear();
    const blobs: Array<{ path: string; blob: Blob }> = [];
    for (const node of snapshot.nodes) {
      if (node && typeof node.path === 'string' && (node.type === 'file' || node.type === 'directory')) {
        const norm = normalizePath(node.path);
        if (node.type === 'file' && node.content && isBase64DataUrl(node.content)) {
          const blob = dataUrlToBlob(node.content, node.mimeType);
          this.memBlobs.set(norm, blob);
          blobs.push({ path: norm, blob });
          this.nodes.set(norm, { ...node, path: norm, content: undefined, hasBlob: true, size: blob.size });
        } else {
          this.nodes.set(norm, { ...node, path: norm });
        }
      }
    }
    if (!this.nodes.has('/')) {
      this.nodes.set('/', this.makeNode('/', 'directory'));
    }
    await this.persistAll(blobs);
    this.bus.emit('vfs:change', { path: '/', op: 'reset' });
  }

  getTrashManifest(): TrashManifest {
    try {
      if (!this.exists(TRASH_MANIFEST_PATH)) return {};
      const parsed = JSON.parse(this.readFile(TRASH_MANIFEST_PATH)) as TrashManifest;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      logDiagnostic('vfs:trashManifest', err);
      return {};
    }
  }

  private async saveTrashManifest(manifest: TrashManifest): Promise<void> {
    await this.writeFile(TRASH_MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', {
      silent: true,
    });
  }

  async moveToTrash(path: string, cwd = '/'): Promise<VfsNode> {
    const norm = normalizePath(path, cwd);
    if (norm === '/' || norm === '/home' || norm === '/home/user' || norm === TRASH_DIR) {
      throw new Error(`Cannot move protected path to Trash: ${norm}`);
    }
    if (norm.startsWith(`${TRASH_DIR}/`)) {
      await this.delete(norm, true);
      throw new Error('Permanently removed item from Trash.');
    }
    if (!this.exists(TRASH_DIR)) {
      await this.mkdir(TRASH_DIR, true);
    }
    const name = basename(norm);
    let trashName = name;
    let counter = 1;
    while (this.exists(joinPath(TRASH_DIR, trashName))) {
      trashName = `${name}-${counter++}`;
    }
    const target = joinPath(TRASH_DIR, trashName);
    const moved = await this.rename(norm, target);
    const manifest = this.getTrashManifest();
    manifest[trashName] = { originalPath: norm, deletedAt: Date.now() };
    await this.saveTrashManifest(manifest);
    return moved;
  }

  async restoreFromTrash(trashPath: string): Promise<VfsNode> {
    const norm = normalizePath(trashPath);
    if (!norm.startsWith(`${TRASH_DIR}/`)) {
      throw new Error(`Not in Trash: ${norm}`);
    }
    const trashName = basename(norm);
    const manifest = this.getTrashManifest();
    const meta = manifest[trashName];
    let dest = meta?.originalPath ?? joinPath('/home/user/Desktop', trashName);
    if (this.exists(dest)) {
      dest = joinPath(dirname(dest), `restored-${Date.now().toString().slice(-4)}-${basename(dest)}`);
    }
    await this.mkdir(dirname(dest), true);
    const restored = await this.rename(norm, dest);
    delete manifest[trashName];
    await this.saveTrashManifest(manifest);
    return restored;
  }

  async deleteFromTrash(trashPath: string): Promise<void> {
    const norm = normalizePath(trashPath);
    const trashName = basename(norm);
    await this.delete(norm, true);
    const manifest = this.getTrashManifest();
    if (manifest[trashName]) {
      delete manifest[trashName];
      await this.saveTrashManifest(manifest);
    }
  }

  async emptyTrash(): Promise<number> {
    if (!this.exists(TRASH_DIR)) return 0;
    const items = this.readdir(TRASH_DIR).filter((n) => n.path !== TRASH_MANIFEST_PATH);
    for (const item of items) {
      await this.delete(item.path, true);
    }
    await this.saveTrashManifest({});
    return items.length;
  }

  async reset(): Promise<void> {
    this.seedDefaults();
    await this.persistAll();
    this.bus.emit('vfs:change', { path: '/', op: 'reset' });
  }
}
