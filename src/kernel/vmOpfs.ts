import { logDiagnostic } from './diagnosticsLog';
import { EXPECTED_MEM_MB, EXPECTED_V86_VERSION, isGzipBytes } from './vmSnapshot';

export const OPFS_DIR_NAME = 'akos-vm';
export const OPFS_STATE_FILE = 'alpine-3.25-user-state.bin.gz';
export const OPFS_META_FILE = 'alpine-3.25-user-state.meta.json';

export interface OpfsVmStateMeta {
  schemaVersion: number;
  distro: 'alpine';
  v86Version: string;
  memMb: number;
  savedAt: number;
  rawBytes: number;
  storedBytes: number;
  compressed: boolean;
}

export interface OpfsVmStateInfo {
  supported: boolean;
  exists: boolean;
  savedAt: number | null;
  rawBytes: number;
  storedBytes: number;
}

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.storage) &&
    typeof navigator.storage.getDirectory === 'function'
  );
}

export function isOpfsMetaCompatible(
  meta: OpfsVmStateMeta | null | undefined,
  expectedV86 = EXPECTED_V86_VERSION,
  expectedMemMb = EXPECTED_MEM_MB,
): boolean {
  if (!meta) return false;
  return (
    meta.schemaVersion === 1 &&
    meta.distro === 'alpine' &&
    meta.v86Version === expectedV86 &&
    meta.memMb === expectedMemMb &&
    meta.rawBytes > 0 &&
    meta.storedBytes > 0
  );
}

async function getOpfsVmDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (!isOpfsSupported()) return null;
  const root = await navigator.storage.getDirectory();
  try {
    return await root.getDirectoryHandle(OPFS_DIR_NAME, { create });
  } catch {
    return null;
  }
}

async function gzipCompressIfAvailable(
  raw: ArrayBuffer,
): Promise<{ blob: Blob; compressed: boolean }> {
  const inputBlob = new Blob([raw]);
  if (typeof CompressionStream === 'undefined') {
    return { blob: inputBlob, compressed: false };
  }
  const stream = inputBlob.stream().pipeThrough(new CompressionStream('gzip'));
  const blob = await new Response(stream).blob();
  return { blob, compressed: true };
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

export async function getOpfsVmStateInfo(): Promise<OpfsVmStateInfo> {
  if (!isOpfsSupported()) {
    return { supported: false, exists: false, savedAt: null, rawBytes: 0, storedBytes: 0 };
  }
  try {
    const dir = await getOpfsVmDir(false);
    if (!dir) {
      return { supported: true, exists: false, savedAt: null, rawBytes: 0, storedBytes: 0 };
    }
    const metaHandle = await dir.getFileHandle(OPFS_META_FILE);
    const metaFile = await metaHandle.getFile();
    const meta = JSON.parse(await metaFile.text()) as OpfsVmStateMeta;
    if (!isOpfsMetaCompatible(meta)) {
      return { supported: true, exists: false, savedAt: null, rawBytes: 0, storedBytes: 0 };
    }
    // Verify state binary file is actually present
    await dir.getFileHandle(OPFS_STATE_FILE);
    return {
      supported: true,
      exists: true,
      savedAt: meta.savedAt,
      rawBytes: meta.rawBytes,
      storedBytes: meta.storedBytes,
    };
  } catch {
    return { supported: true, exists: false, savedAt: null, rawBytes: 0, storedBytes: 0 };
  }
}

export async function saveOpfsVmState(
  rawState: ArrayBuffer,
  onProgress?: (text: string) => void,
): Promise<OpfsVmStateMeta> {
  if (!isOpfsSupported()) {
    throw new Error('Origin Private File System (OPFS) is not supported in this browser.');
  }
  const dir = await getOpfsVmDir(true);
  if (!dir) {
    throw new Error('Could not open OPFS directory for VM persistence.');
  }

  onProgress?.('Compressing Alpine VM state…');
  const { blob, compressed } = await gzipCompressIfAvailable(rawState);

  // Write binary data first, then metadata last so an interrupted write never leaves corrupt meta
  onProgress?.('Writing VM state to OPFS…');
  const stateHandle = await dir.getFileHandle(OPFS_STATE_FILE, { create: true });
  const stateWriter = await stateHandle.createWritable();
  await stateWriter.write(blob);
  await stateWriter.close();

  const meta: OpfsVmStateMeta = {
    schemaVersion: 1,
    distro: 'alpine',
    v86Version: EXPECTED_V86_VERSION,
    memMb: EXPECTED_MEM_MB,
    savedAt: Date.now(),
    rawBytes: rawState.byteLength,
    storedBytes: blob.size,
    compressed,
  };
  const metaHandle = await dir.getFileHandle(OPFS_META_FILE, { create: true });
  const metaWriter = await metaHandle.createWritable();
  await metaWriter.write(JSON.stringify(meta, null, 2));
  await metaWriter.close();

  return meta;
}

export async function loadOpfsVmState(
  onProgress?: (text: string) => void,
): Promise<{ buffer: ArrayBuffer; meta: OpfsVmStateMeta } | null> {
  if (!isOpfsSupported()) return null;
  try {
    const dir = await getOpfsVmDir(false);
    if (!dir) return null;

    const metaHandle = await dir.getFileHandle(OPFS_META_FILE);
    const meta = JSON.parse(await (await metaHandle.getFile()).text()) as OpfsVmStateMeta;
    if (!isOpfsMetaCompatible(meta)) {
      logDiagnostic(
        'vm:opfs-meta',
        `Incompatible OPFS state (v86=${meta?.v86Version}, mem=${meta?.memMb}MB)`,
      );
      return null;
    }

    onProgress?.('Restoring saved Alpine state from OPFS…');
    const stateHandle = await dir.getFileHandle(OPFS_STATE_FILE);
    const file = await stateHandle.getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const buffer = await gunzipIfNeeded(bytes);
    return { buffer, meta };
  } catch (err) {
    // Missing files on fresh browser profile are expected
    const msg = err instanceof Error ? err.message : String(err);
    if (!/not found|NotFoundError/i.test(msg)) {
      logDiagnostic('vm:opfs-load', err);
    }
    return null;
  }
}

export async function clearOpfsVmState(): Promise<void> {
  if (!isOpfsSupported()) return;
  try {
    const dir = await getOpfsVmDir(false);
    if (!dir) return;
    await Promise.allSettled([
      dir.removeEntry(OPFS_STATE_FILE),
      dir.removeEntry(OPFS_META_FILE),
    ]);
  } catch (err) {
    logDiagnostic('vm:opfs-clear', err);
  }
}
