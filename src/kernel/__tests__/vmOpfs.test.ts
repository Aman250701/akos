import { describe, expect, it } from 'vitest';
import { EXPECTED_MEM_MB, EXPECTED_V86_VERSION } from '../vmSnapshot';
import { getOpfsVmStateInfo, isOpfsMetaCompatible, type OpfsVmStateMeta } from '../vmOpfs';

describe('vmOpfs helpers', () => {
  const validMeta: OpfsVmStateMeta = {
    schemaVersion: 1,
    distro: 'alpine',
    v86Version: EXPECTED_V86_VERSION,
    memMb: EXPECTED_MEM_MB,
    savedAt: Date.now(),
    rawBytes: 80_000_000,
    storedBytes: 42_000_000,
    compressed: true,
  };

  it('validates OPFS VM state metadata compatibility strictly', () => {
    expect(isOpfsMetaCompatible(validMeta)).toBe(true);
    expect(isOpfsMetaCompatible({ ...validMeta, schemaVersion: 2 })).toBe(false);
    expect(isOpfsMetaCompatible({ ...validMeta, v86Version: '0.4.0' })).toBe(false);
    expect(isOpfsMetaCompatible({ ...validMeta, memMb: 512 })).toBe(false);
    expect(isOpfsMetaCompatible({ ...validMeta, rawBytes: 0 })).toBe(false);
    expect(isOpfsMetaCompatible(null)).toBe(false);
  });

  it('reports unsupported safely in non-OPFS environments like Node/Vitest', async () => {
    const info = await getOpfsVmStateInfo();
    expect(info.supported).toBe(false);
    expect(info.exists).toBe(false);
  });
});
