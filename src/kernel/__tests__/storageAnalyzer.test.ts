import { describe, expect, it } from 'vitest';
import { TypedEventBus } from '../eventBus';
import { analyzeVfsStorage } from '../storageAnalyzer';
import type { KernelEventMap } from '../types';
import { VirtualFileSystem } from '../vfs';

describe('analyzeVfsStorage', () => {
  it('groups VFS files accurately by top-level bucket sorted descending', async () => {
    const bus = new TypedEventBus<KernelEventMap>();
    const vfs = new VirtualFileSystem(bus);
    await vfs.init();
    await vfs.writeFile('/home/user/Pictures/big.txt', 'a'.repeat(400));
    await vfs.writeFile('/home/user/Documents/note.md', 'b'.repeat(120));
    await vfs.writeFile('/home/user/.trash/old.txt', 'c'.repeat(50));

    const res = analyzeVfsStorage(vfs);
    expect(res.totalBytes).toBeGreaterThanOrEqual(570);
    const pic = res.buckets.find((b) => b.id === 'pictures');
    const doc = res.buckets.find((b) => b.id === 'documents');
    const trash = res.buckets.find((b) => b.id === 'trash');
    expect(pic?.bytes).toBeGreaterThanOrEqual(400);
    expect(doc?.bytes).toBeGreaterThanOrEqual(120);
    expect(trash?.bytes).toBeGreaterThanOrEqual(50);
    for (let i = 1; i < res.buckets.length; i++) {
      expect(res.buckets[i - 1].bytes).toBeGreaterThanOrEqual(res.buckets[i].bytes);
    }
  });
});
