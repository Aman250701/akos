import { beforeEach, describe, expect, it } from 'vitest';
import { TypedEventBus } from '../eventBus';
import type { KernelEventMap } from '../types';
import {
  TRASH_DIR,
  VirtualFileSystem,
  basename,
  dirname,
  guessMimeType,
  joinPath,
  normalizePath,
  vfsContentToBlob,
} from '../vfs';

describe('VFS path helpers', () => {
  it('normalizes relative, dot, double-slash, and trailing-slash paths', () => {
    expect(normalizePath('/home/user//Desktop/')).toBe('/home/user/Desktop');
    expect(normalizePath('notes.txt', '/home/user/Documents')).toBe('/home/user/Documents/notes.txt');
    expect(normalizePath('../Pictures/./a.png', '/home/user/Documents')).toBe('/home/user/Pictures/a.png');
    expect(normalizePath('/../../../../etc')).toBe('/etc');
    expect(normalizePath('/')).toBe('/');
  });

  it('computes dirname, basename, joinPath, and MIME types', () => {
    expect(dirname('/home/user/Desktop/Welcome.md')).toBe('/home/user/Desktop');
    expect(dirname('/etc')).toBe('/');
    expect(dirname('/')).toBe('/');
    expect(basename('/home/user/Desktop/Welcome.md')).toBe('Welcome.md');
    expect(basename('/')).toBe('/');
    expect(joinPath('/home/user', 'Documents', 'projects/app')).toBe('/home/user/Documents/projects/app');
    expect(guessMimeType('track.mp3')).toBe('audio/mpeg');
    expect(guessMimeType('clip.mp4')).toBe('video/mp4');
    expect(guessMimeType('archive.zip')).toBe('application/zip');
    expect(guessMimeType('vector.svg')).toBe('image/svg+xml');
  });
});

describe('VirtualFileSystem CRUD, move/copy, Trash, and snapshots', () => {
  let bus: TypedEventBus<KernelEventMap>;
  let vfs: VirtualFileSystem;

  beforeEach(async () => {
    bus = new TypedEventBus<KernelEventMap>();
    vfs = new VirtualFileSystem(bus);
    await vfs.init(); // Falls back cleanly to in-memory store in Node
  });

  it('seeds default directories and files', () => {
    expect(vfs.exists('/home/user/Desktop/Welcome.md')).toBe(true);
    expect(vfs.exists(TRASH_DIR)).toBe(true);
    expect(vfs.readdir('/home/user').map((n) => n.name)).toContain('Documents');
  });

  it('writes, reads, appends, and auto-creates missing parent directories', async () => {
    const events: string[] = [];
    bus.on('vfs:change', (e) => events.push(`${e.op}:${e.path}`));

    await vfs.writeFile('/home/user/Documents/deep/dir/hello.txt', 'hello');
    expect(vfs.readFile('/home/user/Documents/deep/dir/hello.txt')).toBe('hello');
    await vfs.appendFile('/home/user/Documents/deep/dir/hello.txt', ' world');
    expect(vfs.readFile('/home/user/Documents/deep/dir/hello.txt')).toBe('hello world');
    expect(events).toContain('write:/home/user/Documents/deep/dir/hello.txt');
  });

  it('prevents removing root or non-empty directories without recursive flag', async () => {
    await vfs.mkdir('/tmp/nonempty', true);
    await vfs.writeFile('/tmp/nonempty/a.txt', 'x');
    await expect(vfs.delete('/')).rejects.toThrow();
    await expect(vfs.delete('/tmp/nonempty', false)).rejects.toThrow();
    await vfs.delete('/tmp/nonempty', true);
    expect(vfs.exists('/tmp/nonempty')).toBe(false);
  });

  it('moves and copies directories recursively and blocks self-nesting', async () => {
    await vfs.mkdir('/tmp/src/sub', true);
    await vfs.writeFile('/tmp/src/sub/file.txt', 'payload');

    await expect(vfs.rename('/tmp/src', '/tmp/src/sub/bad')).rejects.toThrow();
    await expect(vfs.copy('/tmp/src', '/tmp/src/sub/bad')).rejects.toThrow();

    await vfs.copy('/tmp/src', '/tmp/copied');
    expect(vfs.readFile('/tmp/copied/sub/file.txt')).toBe('payload');

    await vfs.rename('/tmp/copied', '/tmp/moved');
    expect(vfs.exists('/tmp/copied')).toBe(false);
    expect(vfs.readFile('/tmp/moved/sub/file.txt')).toBe('payload');
  });

  it('soft-deletes to Recycle Bin, handles name collisions, restores, and empties Trash', async () => {
    const original = '/home/user/Desktop/trash-me.txt';
    await vfs.writeFile(original, 'first');
    await vfs.moveToTrash(original);
    expect(vfs.exists(original)).toBe(false);

    // Create a second file with the same name and trash it too (collision handling)
    await vfs.writeFile(original, 'second');
    const secondTrash = await vfs.moveToTrash(original);
    expect(secondTrash.name).toBe('trash-me.txt-1');

    const restored = await vfs.restoreFromTrash(joinPath(TRASH_DIR, 'trash-me.txt'));
    expect(restored.path).toBe(original);
    expect(vfs.readFile(original)).toBe('first');

    const removed = await vfs.emptyTrash();
    expect(removed).toBe(1);
    expect(vfs.exists(secondTrash.path)).toBe(false);
  });

  it('exports and imports JSON snapshots and decodes SVG/base64 blobs', async () => {
    await vfs.writeFile('/tmp/snap.txt', 'snapshot-data');
    const snap = vfs.exportSnapshot();
    await vfs.reset();
    expect(vfs.exists('/tmp/snap.txt')).toBe(false);

    await vfs.importSnapshot(snap);
    expect(vfs.readFile('/tmp/snap.txt')).toBe('snapshot-data');

    const svgBlob = vfsContentToBlob({
      name: 'a.svg',
      mimeType: 'image/svg+xml',
      content: `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg></svg>')}`,
    });
    expect(await svgBlob.text()).toBe('<svg></svg>');
  });

  it('stores binary base64 payloads in lazy blob store without keeping them in node.content', async () => {
    const raw = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const b64 = btoa(String.fromCharCode(...raw));
    const node = await vfs.writeFile('/home/user/Pictures/pixel.png', `data:image/png;base64,${b64}`);
    expect(node.hasBlob).toBe(true);
    expect(node.content).toBeUndefined();
    expect(node.size).toBe(raw.byteLength);

    const blob = await vfs.readBlob('/home/user/Pictures/pixel.png');
    expect(blob).not.toBeNull();
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(raw);

    await vfs.copy('/home/user/Pictures/pixel.png', '/home/user/Pictures/pixel-copy.png');
    const copyBlob = await vfs.readBlob('/home/user/Pictures/pixel-copy.png');
    expect(new Uint8Array(await copyBlob!.arrayBuffer())).toEqual(raw);

    await vfs.rename('/home/user/Pictures/pixel-copy.png', '/home/user/Pictures/pixel-moved.png');
    expect(await vfs.readBlob('/home/user/Pictures/pixel-copy.png')).toBeNull();
    expect(new Uint8Array(await (await vfs.readBlob('/home/user/Pictures/pixel-moved.png'))!.arrayBuffer())).toEqual(raw);

    const snap = await vfs.exportSnapshotAsync();
    const exportedNode = snap.nodes.find((n) => n.path === '/home/user/Pictures/pixel.png');
    expect(exportedNode?.content?.startsWith('data:image/png;base64,')).toBe(true);

    await vfs.delete('/home/user/Pictures/pixel-moved.png');
    expect(await vfs.readBlob('/home/user/Pictures/pixel-moved.png')).toBeNull();
  });

  it('emits prevPath on rename events so Linux 9P sync deletes ghost files', async () => {
    const localBus = new TypedEventBus<KernelEventMap>();
    const localVfs = new VirtualFileSystem(localBus);
    await localVfs.init();
    const events: Array<{ path: string; prevPath?: string; op: string }> = [];
    localBus.on('vfs:change', (evt) => events.push(evt));

    await localVfs.writeFile('/home/user/Desktop/old.txt', 'hello');
    await localVfs.rename('/home/user/Desktop/old.txt', '/home/user/Desktop/new.txt');

    const renameEvt = events.find((e) => e.op === 'rename');
    expect(renameEvt).toEqual({
      op: 'rename',
      path: '/home/user/Desktop/new.txt',
      prevPath: '/home/user/Desktop/old.txt',
    });
  });
});
