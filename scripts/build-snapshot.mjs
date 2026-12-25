import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vmDir = join(root, 'public', 'vm');

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const v86Version = String(pkg.dependencies?.v86 ?? '').replace(/^[\^~]/, '');

const ALPINE_VERSION = 'v3.25';
const ALPINE_ISO_SIZE = 53477376;
const MEM_MB = 256;

const requiredFiles = [
  'v86.wasm',
  'seabios.bin',
  'vgabios.bin',
  'alpine-vmlinuz-virt',
  'alpine-initramfs-virt',
  'alpine-virt-3.25.1-x86.iso',
];

for (const file of requiredFiles) {
  if (!existsSync(join(vmDir, file))) {
    throw new Error(`Missing public/vm/${file}. Run \`npm run vm:setup\` first.`);
  }
}

function toArrayBuffer(buf) {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\r/g, '');
}

const { V86 } = await import('v86');

console.log(`Booting Alpine ${ALPINE_VERSION} in headless Node (v86 ${v86Version}, ${MEM_MB} MB RAM)...`);
const startTs = Date.now();

function createAsyncMemoryCdrom(bytes) {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return {
    byteLength: buf.byteLength,
    onload: undefined,
    onprogress: undefined,
    load() {
      this.onload && this.onload(Object.create(null));
    },
    get(offset, len, fn) {
      fn(new Uint8Array(buf, offset, len));
    },
    get_and_cache(offset, len, fn) {
      fn(new Uint8Array(buf, offset, len));
    },
    get_from_cache() {
      return undefined;
    },
    set(_offset, _data, fn) {
      fn();
    },
    handle_read() {},
    get_buffer(fn) {
      fn();
    },
    // Match AsyncXHRBuffer.prototype.get_state() so browser async CD-ROM restores cleanly
    // and the 53 MB read-only ISO is not duplicated inside the snapshot.
    get_state() {
      return [[]];
    },
    set_state() {},
  };
}

const isoBytes = readFileSync(join(vmDir, 'alpine-virt-3.25.1-x86.iso'));
const baseOptions = {
  wasm_path: join(vmDir, 'v86.wasm'),
  memory_size: MEM_MB * 1024 * 1024,
  vga_memory_size: 4 * 1024 * 1024,
  bios: { buffer: toArrayBuffer(readFileSync(join(vmDir, 'seabios.bin'))) },
  vga_bios: { buffer: toArrayBuffer(readFileSync(join(vmDir, 'vgabios.bin'))) },
  cdrom: createAsyncMemoryCdrom(isoBytes),
  cmdline:
    'console=ttyS0,115200 modules=loop,squashfs,sd-mod,usb-storage,sr_mod,ata_piix,virtio_net,9pnet_virtio,9p tsc=reliable mitigations=off quiet',
  filesystem: {},
  // Match VirtIO NIC PCI topology without connecting a relay or leasing DHCP
  net_device: { type: 'virtio' },
  disable_keyboard: true,
  disable_mouse: true,
  disable_speaker: true,
};

const emulator = new V86({
  ...baseOptions,
  bzimage: { buffer: toArrayBuffer(readFileSync(join(vmDir, 'alpine-vmlinuz-virt'))) },
  initrd: { buffer: toArrayBuffer(readFileSync(join(vmDir, 'alpine-initramfs-virt'))) },
  autostart: true,
});

let serialTail = '';
let stage = 'boot'; // boot -> login -> prep -> done

const prepCommand = [
  'modprobe virtio_net 9pnet_virtio 9p 2>/dev/null || true',
  'mkdir -p /mnt',
  `printf "http://dl-cdn.alpinelinux.org/alpine/${ALPINE_VERSION}/main\\nhttp://dl-cdn.alpinelinux.org/alpine/${ALPINE_VERSION}/community\\n" > /etc/apk/repositories`,
  'sync',
  'echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true',
  'printf "AKOS_SNAP""_READY\\n"',
].join('; ');

await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => {
    reject(new Error(`Snapshot build timed out in stage "${stage}". Tail:\n${serialTail.slice(-600)}`));
  }, 300_000);

  emulator.add_listener('serial0-output-byte', (byte) => {
    const ch = String.fromCharCode(byte);
    serialTail = (serialTail + ch).slice(-1200);
    const clean = stripAnsi(serialTail);

    if (stage === 'boot' && /localhost login:\s*$/m.test(clean)) {
      stage = 'login';
      console.log(`[${((Date.now() - startTs) / 1000).toFixed(1)}s] Login prompt reached — signing in as root...`);
      setTimeout(() => emulator.serial0_send('root\n'), 150);
    } else if (stage === 'login' && /localhost:~#\s*$/m.test(clean)) {
      stage = 'prep';
      serialTail = '';
      console.log(`[${((Date.now() - startTs) / 1000).toFixed(1)}s] Root shell ready — loading modules & preparing /mnt...`);
      setTimeout(() => emulator.serial0_send(`${prepCommand}\n`), 150);
    } else if (
      stage === 'prep' &&
      /^AKOS_SNAP_READY$/m.test(clean) &&
      /localhost:~#\s*$/m.test(clean)
    ) {
      stage = 'done';
      clearTimeout(timeout);
      console.log(`[${((Date.now() - startTs) / 1000).toFixed(1)}s] Snapshot prep complete.`);
      resolve();
    }
  });
});

// Let serial output settle, then pause and serialize VM state
await new Promise((r) => setTimeout(r, 300));
await emulator.stop();
const rawState = Buffer.from(await emulator.save_state());
await emulator.destroy();

const rawMb = (rawState.byteLength / (1024 * 1024)).toFixed(2);
console.log(`Captured raw state: ${rawMb} MB. Verifying restore with async CD-ROM mock...`);

// Self-verify the captured state restores cleanly against an async-compatible CD-ROM and answers shell input.
const verifyEmu = new V86({
  ...baseOptions,
  cdrom: createAsyncMemoryCdrom(isoBytes),
  autostart: false,
});
await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Snapshot restore self-check timed out')), 30_000);
  let tail = '';
  verifyEmu.add_listener('serial0-output-byte', (byte) => {
    tail = (tail + String.fromCharCode(byte)).slice(-600);
    if (/AKOS_VERIFY_OK/.test(stripAnsi(tail))) {
      clearTimeout(timeout);
      resolve();
    }
  });
  verifyEmu.add_listener('emulator-loaded', async () => {
    try {
      await verifyEmu.restore_state(toArrayBuffer(rawState));
      await verifyEmu.run();
      setTimeout(() => verifyEmu.serial0_send('printf "AKOS_VERIFY""_OK\\n"\n'), 250);
    } catch (err) {
      clearTimeout(timeout);
      reject(err);
    }
  });
});
await verifyEmu.destroy();
console.log('Snapshot restore self-check PASSED. Compressing with gzip (level 6)...');

const sha256 = createHash('sha256').update(rawState).digest('hex');
const gzPath = join(vmDir, 'alpine-3.25-state.bin.gz');
const metaPath = join(vmDir, 'alpine-3.25-state.meta.json');

await pipeline(
  Readable.from([rawState]),
  createGzip({ level: 6 }),
  createWriteStream(gzPath),
);

const gzBuf = readFileSync(gzPath);
const gzMb = (gzBuf.byteLength / (1024 * 1024)).toFixed(2);

const meta = {
  schemaVersion: 1,
  distro: 'alpine',
  alpineVersion: ALPINE_VERSION,
  v86Version,
  memMb: MEM_MB,
  isoSize: ALPINE_ISO_SIZE,
  cdromMode: 'async',
  rawBytes: rawState.byteLength,
  gzBytes: gzBuf.byteLength,
  sha256,
  createdAt: new Date().toISOString(),
  file: 'alpine-3.25-state.bin.gz',
};

writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n');
console.log(`Wrote ${gzPath} (${gzMb} MB gzipped, ${rawMb} MB raw)`);
console.log(`Wrote ${metaPath}`);
console.log(`Total time: ${((Date.now() - startTs) / 1000).toFixed(1)}s`);
process.exit(0);
