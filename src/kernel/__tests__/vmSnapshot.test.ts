import { describe, expect, it } from 'vitest';
import {
  EXPECTED_MEM_MB,
  EXPECTED_V86_VERSION,
  isGzipBytes,
  isSnapshotCompatible,
  type VmSnapshotMeta,
} from '../vmSnapshot';

const VALID_META: VmSnapshotMeta = {
  schemaVersion: 1,
  distro: 'alpine',
  alpineVersion: 'v3.25',
  v86Version: EXPECTED_V86_VERSION,
  memMb: EXPECTED_MEM_MB,
  isoSize: 53477376,
  cdromMode: 'async',
  rawBytes: 1024,
  gzBytes: 512,
  sha256: 'abc123',
  createdAt: '2026-12-25T00:00:00.000Z',
  file: 'alpine-3.25-state.bin.gz',
};

describe('vmSnapshot helpers', () => {
  it('validates snapshot compatibility strictly against v86 version, RAM size, and async CD-ROM mode', () => {
    expect(isSnapshotCompatible(VALID_META)).toBe(true);
    expect(isSnapshotCompatible({ ...VALID_META, v86Version: '0.5.490' })).toBe(false);
    expect(isSnapshotCompatible({ ...VALID_META, memMb: 128 })).toBe(false);
    expect(isSnapshotCompatible({ ...VALID_META, cdromMode: 'sync' })).toBe(false);
    expect(isSnapshotCompatible({ ...VALID_META, cdromMode: undefined })).toBe(false);
    expect(isSnapshotCompatible({ ...VALID_META, schemaVersion: 2 })).toBe(false);
    expect(isSnapshotCompatible(null)).toBe(false);
  });

  it('detects gzip magic bytes accurately', () => {
    expect(isGzipBytes(new Uint8Array([0x1f, 0x8b, 0x08]))).toBe(true);
    expect(isGzipBytes(new Uint8Array([0x00, 0x01, 0x02]))).toBe(false);
    expect(isGzipBytes(new Uint8Array([0x1f]))).toBe(false);
  });
});
