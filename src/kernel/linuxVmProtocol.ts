import type { V86Options } from 'v86';

export interface GuestFsPushEntry {
  path: string;
  isDir: boolean;
  bytes?: Uint8Array;
}

export interface GuestFsPullResult {
  hasHome: boolean;
  dirs: string[];
  files: Array<[string, string]>;
  changedFiles: Array<{ path: string; sig: string; bytes: Uint8Array }>;
  pullFailures: string[];
}

export interface GuestFsSyncResult {
  count: number;
  files: Array<[string, string]>;
  dirs: string[];
  failures: string[];
}

export interface GuestFsWriteResult {
  files: Array<[string, string]>;
  dirs: string[];
  firstError: string | null;
}

export type WorkerRequest =
  | {
      type: 'start';
      options: V86Options;
      snapshotBuffer?: ArrayBuffer | null;
      usedSnapshot: boolean;
      usedOpfs: boolean;
    }
  | { type: 'stop'; id: number }
  | { type: 'serial-in'; data: string }
  | { type: 'save-state'; id: number }
  | {
      type: 'fs-sync-full';
      id: number;
      homeRoot: string;
      subdirs: string[];
      entries: GuestFsPushEntry[];
    }
  | {
      type: 'fs-push';
      id: number;
      homeRoot: string;
      path: string;
      isDelete: boolean;
      entries: GuestFsPushEntry[];
    }
  | {
      type: 'fs-pull';
      id: number;
      homeRoot: string;
      knownFiles: Array<[string, string]>;
      pendingDeletes: string[];
    }
  | {
      type: 'guest-write-file';
      id: number;
      path: string;
      bytes: Uint8Array;
    }
  | {
      type: 'guest-read-file';
      id: number;
      path: string;
    }
  | {
      type: 'guest-delete-path';
      id: number;
      path: string;
    };

export type WorkerEvent =
  | {
      type: 'download-progress';
      fileName: string;
      loaded: number;
      total: number;
      lengthComputable: boolean;
    }
  | { type: 'download-error'; fileName: string }
  | { type: 'serial-out'; bytes: Uint8Array }
  | { type: '9p-attach' }
  | { type: '9p-write-end' }
  | { type: 'ready'; usedSnapshot: boolean; usedOpfs: boolean }
  | { type: 'restore-failed'; usedOpfs: boolean; message: string }
  | { type: 'error'; message: string }
  | { type: 'rpc-ok'; id: number; result: unknown }
  | { type: 'rpc-err'; id: number; message: string };
