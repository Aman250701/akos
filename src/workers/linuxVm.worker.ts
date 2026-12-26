import type { V86 } from 'v86';
import {
  collectGuestTree,
  deleteGuestPath,
  ensureGuestDir,
  type Fs9pLike,
} from '../kernel/guestFs9p';
import type {
  GuestFsPullResult,
  GuestFsPushEntry,
  GuestFsSyncResult,
  GuestFsWriteResult,
  WorkerEvent,
  WorkerRequest,
} from '../kernel/linuxVmProtocol';

const scope = self as unknown as {
  postMessage(msg: WorkerEvent, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
};

let emulator: V86 | null = null;
let ignoreGuestWrites = false;
let serialQueue: number[] = [];
let serialTimer: ReturnType<typeof setTimeout> | null = null;

function post(msg: WorkerEvent, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    scope.postMessage(msg, transfer);
  } else {
    scope.postMessage(msg);
  }
}

function getFs9p(emu: V86): Fs9pLike | null {
  return (emu as unknown as { fs9p?: Fs9pLike }).fs9p ?? null;
}

function flushSerial(): void {
  serialTimer = null;
  if (serialQueue.length === 0) return;
  const bytes = Uint8Array.from(serialQueue);
  serialQueue = [];
  post({ type: 'serial-out', bytes }, [bytes.buffer]);
}

function queueSerialByte(byte: number): void {
  serialQueue.push(byte & 0xff);
  if (serialQueue.length >= 2048) {
    if (serialTimer !== null) {
      clearTimeout(serialTimer);
      serialTimer = null;
    }
    flushSerial();
    return;
  }
  if (serialTimer === null) {
    serialTimer = setTimeout(flushSerial, 12);
  }
}

async function handleStart(msg: Extract<WorkerRequest, { type: 'start' }>): Promise<void> {
  if (emulator) {
    try {
      await emulator.destroy();
    } catch {
      // Ignore teardown errors
    }
    emulator = null;
  }

  try {
    const { V86: V86Ctor } = await import('v86');
    const emu = new V86Ctor(msg.options);
    emulator = emu;

    emu.add_listener('download-progress', (evt) => {
      post({
        type: 'download-progress',
        fileName: evt.file_name,
        loaded: evt.loaded,
        total: evt.total,
        lengthComputable: evt.lengthComputable,
      });
    });

    emu.add_listener('download-error', (evt) => {
      post({ type: 'download-error', fileName: evt.file_name });
    });

    emu.add_listener('serial0-output-byte', (byte) => {
      queueSerialByte(byte);
    });

    emu.add_listener('9p-attach', () => {
      post({ type: '9p-attach' });
    });

    emu.add_listener('9p-write-end', () => {
      if (ignoreGuestWrites) return;
      post({ type: '9p-write-end' });
    });

    emu.add_listener('emulator-loaded', async () => {
      if (emulator !== emu) return;
      if (msg.snapshotBuffer) {
        try {
          await emu.restore_state(msg.snapshotBuffer);
          await emu.run();
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          try {
            await emu.destroy();
          } catch {
            // Ignore cleanup errors
          }
          if (emulator === emu) emulator = null;
          post({ type: 'restore-failed', usedOpfs: msg.usedOpfs, message });
          return;
        }
      }
      if (emulator !== emu) return;
      post({ type: 'ready', usedSnapshot: msg.usedSnapshot, usedOpfs: msg.usedOpfs });
    });
  } catch (err) {
    emulator = null;
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
}

async function handleSyncFull(
  homeRoot: string,
  subdirs: string[],
  entries: GuestFsPushEntry[],
): Promise<GuestFsSyncResult> {
  const emu = emulator;
  const fs9p = emu ? getFs9p(emu) : null;
  if (!emu || !fs9p) return { count: 0, files: [], dirs: [], failures: [] };

  ignoreGuestWrites = true;
  let count = 0;
  try {
    ensureGuestDir(fs9p, homeRoot);
    for (const sub of subdirs) {
      ensureGuestDir(fs9p, `${homeRoot}/${sub}`);
    }
    const validFiles = new Set<string>();
    const validDirs = new Set<string>();
    const failures: string[] = [];

    for (const entry of entries) {
      if (entry.isDir) {
        ensureGuestDir(fs9p, entry.path);
        validDirs.add(entry.path);
        continue;
      }
      const parentDir = entry.path.slice(0, entry.path.lastIndexOf('/')) || '/';
      ensureGuestDir(fs9p, parentDir);
      try {
        await emu.create_file(entry.path, entry.bytes ?? new Uint8Array(0));
        validFiles.add(entry.path);
        count += 1;
      } catch {
        failures.push(entry.path.split('/').pop() || entry.path);
      }
    }

    const currentTree = collectGuestTree(fs9p, homeRoot);
    for (const guestFile of currentTree.files.keys()) {
      if (!validFiles.has(guestFile)) {
        try {
          deleteGuestPath(fs9p, guestFile);
        } catch {
          // Ignore delete errors
        }
      }
    }
    for (const guestDir of [...currentTree.dirs].sort((a, b) => b.length - a.length)) {
      if (guestDir === homeRoot) continue;
      if (!validDirs.has(guestDir)) {
        try {
          deleteGuestPath(fs9p, guestDir);
        } catch {
          // Ignore delete errors
        }
      }
    }

    const finalTree = collectGuestTree(fs9p, homeRoot);
    return {
      count,
      files: [...finalTree.files.entries()],
      dirs: [...finalTree.dirs],
      failures,
    };
  } finally {
    ignoreGuestWrites = false;
  }
}

async function handlePush(
  homeRoot: string,
  targetPath: string,
  isDelete: boolean,
  entries: GuestFsPushEntry[],
): Promise<GuestFsWriteResult> {
  const emu = emulator;
  const fs9p = emu ? getFs9p(emu) : null;
  if (!emu || !fs9p) return { files: [], dirs: [], firstError: null };

  ignoreGuestWrites = true;
  let firstError: string | null = null;
  try {
    if (isDelete) {
      try {
        deleteGuestPath(fs9p, targetPath);
      } catch (err) {
        firstError = err instanceof Error ? err.message : String(err);
      }
    } else {
      for (const entry of entries) {
        if (entry.isDir) {
          ensureGuestDir(fs9p, entry.path);
        } else {
          const parentDir = entry.path.slice(0, entry.path.lastIndexOf('/')) || '/';
          ensureGuestDir(fs9p, parentDir);
          try {
            await emu.create_file(entry.path, entry.bytes ?? new Uint8Array(0));
          } catch (err) {
            firstError =
              firstError ??
              `Failed to sync ${entry.path}: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
      }
    }
    const tree = collectGuestTree(fs9p, homeRoot);
    return {
      files: [...tree.files.entries()],
      dirs: [...tree.dirs],
      firstError,
    };
  } finally {
    ignoreGuestWrites = false;
  }
}

async function handlePull(
  homeRoot: string,
  knownFilesEntries: Array<[string, string]>,
  pendingDeletes: string[],
): Promise<{ result: GuestFsPullResult; transfer: Transferable[] }> {
  const emu = emulator;
  const fs9p = emu ? getFs9p(emu) : null;
  if (!emu || !fs9p) {
    return {
      result: { hasHome: false, dirs: [], files: [], changedFiles: [], pullFailures: [] },
      transfer: [],
    };
  }

  const knownFiles = new Map(knownFilesEntries);
  const isPendingDelete = (p: string): boolean => {
    for (const del of pendingDeletes) {
      if (p === del || p.startsWith(`${del}/`)) return true;
    }
    return false;
  };

  const nextTree = collectGuestTree(fs9p, homeRoot);
  if (!nextTree.dirs.has(homeRoot)) {
    return {
      result: { hasHome: false, dirs: [], files: [], changedFiles: [], pullFailures: [] },
      transfer: [],
    };
  }

  const changedFiles: Array<{ path: string; sig: string; bytes: Uint8Array }> = [];
  const pullFailures: string[] = [];
  const transfer: Transferable[] = [];

  for (const [path, sig] of nextTree.files.entries()) {
    if (isPendingDelete(path)) continue;
    if (knownFiles.get(path) === sig) continue;
    try {
      const raw = await emu.read_file(path);
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      changedFiles.push({ path, sig, bytes: copy });
      transfer.push(copy.buffer);
    } catch {
      pullFailures.push(path.split('/').pop() || path);
    }
  }

  return {
    result: {
      hasHome: true,
      dirs: [...nextTree.dirs],
      files: [...nextTree.files.entries()],
      changedFiles,
      pullFailures,
    },
    transfer,
  };
}

scope.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'start':
        await handleStart(msg);
        break;
      case 'stop': {
        if (serialTimer !== null) {
          clearTimeout(serialTimer);
          serialTimer = null;
        }
        serialQueue = [];
        const emu = emulator;
        emulator = null;
        if (emu) {
          try {
            await emu.destroy();
          } catch {
            // Ignore cleanup errors
          }
        }
        post({ type: 'rpc-ok', id: msg.id, result: true });
        break;
      }
      case 'serial-in':
        emulator?.serial0_send(msg.data);
        break;
      case 'save-state': {
        if (!emulator) throw new Error('VM is not running.');
        const state = await emulator.save_state();
        post({ type: 'rpc-ok', id: msg.id, result: state }, [state]);
        break;
      }
      case 'fs-sync-full': {
        const res = await handleSyncFull(msg.homeRoot, msg.subdirs, msg.entries);
        post({ type: 'rpc-ok', id: msg.id, result: res });
        break;
      }
      case 'fs-push': {
        const res = await handlePush(msg.homeRoot, msg.path, msg.isDelete, msg.entries);
        post({ type: 'rpc-ok', id: msg.id, result: res });
        break;
      }
      case 'fs-pull': {
        const { result, transfer } = await handlePull(
          msg.homeRoot,
          msg.knownFiles,
          msg.pendingDeletes,
        );
        post({ type: 'rpc-ok', id: msg.id, result }, transfer);
        break;
      }
      case 'guest-write-file': {
        const emu = emulator;
        const fs9p = emu ? getFs9p(emu) : null;
        if (!emu || !fs9p) throw new Error('VM is not running.');
        ignoreGuestWrites = true;
        try {
          const parentDir = msg.path.slice(0, msg.path.lastIndexOf('/')) || '/';
          ensureGuestDir(fs9p, parentDir);
          await emu.create_file(msg.path, msg.bytes);
          post({ type: 'rpc-ok', id: msg.id, result: true });
        } finally {
          ignoreGuestWrites = false;
        }
        break;
      }
      case 'guest-read-file': {
        const emu = emulator;
        const fs9p = emu ? getFs9p(emu) : null;
        if (!emu || !fs9p) {
          post({ type: 'rpc-ok', id: msg.id, result: null });
          break;
        }
        const found = fs9p.SearchPath(msg.path);
        if (!found || found.id < 0) {
          post({ type: 'rpc-ok', id: msg.id, result: null });
          break;
        }
        const raw = await emu.read_file(msg.path);
        const copy = new Uint8Array(raw.byteLength);
        copy.set(raw);
        post({ type: 'rpc-ok', id: msg.id, result: copy }, [copy.buffer]);
        break;
      }
      case 'guest-delete-path': {
        const emu = emulator;
        const fs9p = emu ? getFs9p(emu) : null;
        if (fs9p) {
          ignoreGuestWrites = true;
          try {
            deleteGuestPath(fs9p, msg.path);
          } finally {
            ignoreGuestWrites = false;
          }
        }
        post({ type: 'rpc-ok', id: msg.id, result: true });
        break;
      }
    }
  } catch (err) {
    if ('id' in msg && typeof msg.id === 'number') {
      post({
        type: 'rpc-err',
        id: msg.id,
        message: err instanceof Error ? err.message : String(err),
      });
    } else {
      post({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
