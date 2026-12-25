import { describe, expect, it } from 'vitest';
import { deleteGuestPath, type Fs9pLike } from '../linuxVm';

const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;

function createMockV86Fs9p() {
  const inodes: Record<number, { mode: number; size: number; children?: Map<string, number> }> = {
    0: { mode: S_IFDIR | 0o755, size: 0, children: new Map() },
  };
  let nextId = 1;

  const ensureDir = (name: string, parentid: number) => {
    const id = nextId++;
    inodes[id] = { mode: S_IFDIR | 0o755, size: 0, children: new Map() };
    inodes[parentid].children!.set(name, id);
    return id;
  };
  const ensureFile = (name: string, parentid: number) => {
    const id = nextId++;
    inodes[id] = { mode: S_IFREG | 0o644, size: 5 };
    inodes[parentid].children!.set(name, id);
    return id;
  };

  const fs9p: Fs9pLike = {
    inodes,
    SearchPath(path: string) {
      const parts = path.split('/').filter(Boolean);
      let id = 0;
      let parentid = -1;
      for (const part of parts) {
        const childId = inodes[id]?.children?.get(part);
        if (childId === undefined) return { id: -1, parentid: id, name: part };
        parentid = id;
        id = childId;
      }
      // Match v86 0.5.494 bug where SearchPath() returns `name: undefined` for existing nodes
      return { id, parentid, name: undefined };
    },
    CreateDirectory: ensureDir,
    GetChildren(parentid: number) {
      return [...(inodes[parentid]?.children?.keys() ?? [])];
    },
    Unlink(parentid: number, name: string) {
      const childId = inodes[parentid]?.children?.get(name);
      if (childId === undefined) throw new Error(`Missing ${name}`);
      if ((inodes[childId].mode & S_IFDIR) === S_IFDIR && (inodes[childId].children?.size ?? 0) > 0) {
        return -39;
      }
      inodes[parentid].children!.delete(name);
      return 0;
    },
  };

  return { fs9p, ensureDir, ensureFile };
}

describe('deleteGuestPath (v86 0.5.494 9P workaround)', () => {
  it('deletes a file even when SearchPath returns name: undefined', () => {
    const { fs9p, ensureDir, ensureFile } = createMockV86Fs9p();
    const h = ensureDir('home', 0);
    const u = ensureDir('user', h);
    const d = ensureDir('Desktop', u);
    ensureFile('note.txt', d);

    expect(deleteGuestPath(fs9p, '/home/user/Desktop/note.txt')).toBe(true);
    expect(fs9p.SearchPath('/home/user/Desktop/note.txt').id).toBe(-1);
  });

  it('deletes empty and nested non-empty directories bottom-up', () => {
    const { fs9p, ensureDir, ensureFile } = createMockV86Fs9p();
    const h = ensureDir('home', 0);
    const u = ensureDir('user', h);
    const d = ensureDir('Desktop', u);
    const empty = ensureDir('empty', d);
    expect(empty).toBeGreaterThan(0);

    const testDir = ensureDir('test', d);
    const nested = ensureDir('sub', testDir);
    ensureFile('a.txt', nested);

    expect(deleteGuestPath(fs9p, '/home/user/Desktop/empty')).toBe(true);
    expect(fs9p.SearchPath('/home/user/Desktop/empty').id).toBe(-1);

    expect(deleteGuestPath(fs9p, '/home/user/Desktop/test')).toBe(true);
    expect(fs9p.SearchPath('/home/user/Desktop/test').id).toBe(-1);
    expect(fs9p.GetChildren(d)).toEqual([]);
  });

  it('returns false safely for root or missing paths', () => {
    const { fs9p } = createMockV86Fs9p();
    expect(deleteGuestPath(fs9p, '/')).toBe(false);
    expect(deleteGuestPath(fs9p, '/home/user/Desktop/nope')).toBe(false);
  });
});
