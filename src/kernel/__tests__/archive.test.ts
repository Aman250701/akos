import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { extractZipNode, inspectZipNode, sanitizeZipEntryPath } from '../archive';
import { TypedEventBus } from '../eventBus';
import type { KernelEventMap } from '../types';
import { VirtualFileSystem } from '../vfs';

describe('archive helpers', () => {
  it('blocks zip-slip and unsafe entry paths', () => {
    expect(sanitizeZipEntryPath('folder/file.txt')).toBe('folder/file.txt');
    expect(sanitizeZipEntryPath('./sub/a.js')).toBe('sub/a.js');
    expect(sanitizeZipEntryPath('../etc/passwd')).toBeNull();
    expect(sanitizeZipEntryPath('a/../../b')).toBeNull();
    expect(sanitizeZipEntryPath('/etc/passwd')).toBeNull();
    expect(sanitizeZipEntryPath('C:\\Windows\\system32')).toBeNull();
    expect(sanitizeZipEntryPath('bad\0name.txt')).toBeNull();
    expect(sanitizeZipEntryPath('')).toBeNull();
  });

  it('inspects and safely extracts zip entries into VFS', async () => {
    const bus = new TypedEventBus<KernelEventMap>();
    const vfs = new VirtualFileSystem(bus);
    await vfs.init();

    const zip = new JSZip();
    zip.file('hello.txt', 'hello akos');
    zip.file('sub/index.html', '<h1>Hi</h1>');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const node = await vfs.writeBlob(
      '/home/user/Downloads/demo.zip',
      new Blob([copy], { type: 'application/zip' }),
    );

    const summary = await inspectZipNode(vfs, node);
    expect(summary.fileCount).toBe(2);
    expect(summary.entries.map((e) => e.name)).toEqual(['sub', 'hello.txt', 'sub/index.html']);

    const extracted = await extractZipNode(vfs, node, '/home/user/Downloads/demo');
    expect(extracted.extractedCount).toBe(2);
    expect(extracted.skippedCount).toBe(0);
    expect(vfs.readFile('/home/user/Downloads/demo/hello.txt')).toBe('hello akos');
    expect(vfs.readFile('/home/user/Downloads/demo/sub/index.html')).toBe('<h1>Hi</h1>');
  });
});
