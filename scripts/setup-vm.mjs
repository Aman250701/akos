import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'vm');

mkdirSync(outDir, { recursive: true });

// Pure-JS ISO 9660 + Rock Ridge extractor (works identically on Linux/macOS/Windows without bsdtar)
function extractFromIso(isoPath, targetPaths) {
  const SECTOR = 2048;
  const fd = openSync(isoPath, 'r');

  const readRange = (offset, length) => {
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, offset);
    return buf;
  };

  const parseDir = (lba, dataLen) => {
    const buf = readRange(lba * SECTOR, dataLen);
    const entries = [];
    let pos = 0;

    while (pos < buf.length) {
      const recLen = buf[pos];
      if (recLen === 0) {
        const nextSector = (Math.floor(pos / SECTOR) + 1) * SECTOR;
        if (nextSector <= pos) break;
        pos = nextSector;
        continue;
      }
      const entryLba = buf.readUInt32LE(pos + 2);
      const entryLen = buf.readUInt32LE(pos + 10);
      const flags = buf[pos + 25];
      const nameLen = buf[pos + 32];
      const rawName = buf.toString('latin1', pos + 33, pos + 33 + nameLen);

      // Parse Rock Ridge NM records in the System Use Area for exact filenames
      let name = rawName.replace(/;1$/, '');
      let suPos = pos + 33 + nameLen + ((nameLen + 1) % 2);
      let rrName = '';
      while (suPos + 4 <= pos + recLen) {
        const sig = buf.toString('latin1', suPos, suPos + 2);
        const suLen = buf[suPos + 2];
        if (suLen < 4 || suPos + suLen > pos + recLen) break;
        if (sig === 'NM' && suLen >= 5) {
          rrName += buf.toString('latin1', suPos + 5, suPos + suLen);
        } else if (sig === 'ST') {
          break;
        }
        suPos += suLen;
      }
      if (rrName) name = rrName;

      if (rawName !== '\x00' && rawName !== '\x01') {
        entries.push({
          name,
          isDir: (flags & 2) !== 0,
          lba: entryLba,
          size: entryLen,
        });
      }
      pos += recLen;
    }
    return entries;
  };

  try {
    const pvd = readRange(16 * SECTOR, SECTOR);
    if (pvd[0] !== 1 || pvd.toString('latin1', 1, 6) !== 'CD001') {
      throw new Error('Invalid ISO 9660 primary volume descriptor');
    }
    const rootLba = pvd.readUInt32LE(156 + 2);
    const rootLen = pvd.readUInt32LE(156 + 10);

    for (const { isoEntry, outPath } of targetPaths) {
      const parts = isoEntry.split('/').filter(Boolean);
      let curLba = rootLba;
      let curLen = rootLen;
      let found = null;

      for (let i = 0; i < parts.length; i++) {
        const entries = parseDir(curLba, curLen);
        const target = parts[i].toLowerCase();
        const match = entries.find((e) => e.name.toLowerCase() === target);
        if (!match) {
          throw new Error(`Entry not found in ISO: ${isoEntry}`);
        }
        if (i === parts.length - 1) {
          found = match;
        } else if (match.isDir) {
          curLba = match.lba;
          curLen = match.size;
        } else {
          throw new Error(`Expected directory at ${parts[i]} in ${isoEntry}`);
        }
      }

      if (!found || found.isDir) {
        throw new Error(`Invalid file target in ISO: ${isoEntry}`);
      }
      const fileBuf = readRange(found.lba * SECTOR, found.size);
      writeFileSync(outPath, fileBuf);
      console.log(`Extracted ${isoEntry} -> ${outPath} (${(fileBuf.byteLength / (1024 * 1024)).toFixed(2)} MB)`);
    }
  } finally {
    closeSync(fd);
  }
}

// 1. Copy v86.wasm directly from the installed v86 npm package
const wasmSrc = join(root, 'node_modules', 'v86', 'build', 'v86.wasm');
const wasmDst = join(outDir, 'v86.wasm');
if (!existsSync(wasmSrc)) {
  throw new Error('node_modules/v86/build/v86.wasm not found. Run `npm install` first.');
}
copyFileSync(wasmSrc, wasmDst);
console.log('Copied v86.wasm');

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

async function fetchWithRetry(url, { retries = 4, baseDelayMs = 1200 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok || !RETRYABLE_STATUSES.has(res.status) || attempt === retries) {
        return res;
      }
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (attempt === retries) throw err;
      lastErr = err;
    }
    const delay = baseDelayMs * attempt;
    console.warn(`Retry ${attempt}/${retries - 1} for ${url} after ${lastErr.message} (${delay}ms)...`);
    await new Promise((r) => setTimeout(r, delay));
  }
  throw lastErr;
}

// 2. Download SeaBIOS, VGA BIOS, and Alpine Linux 3.25.1 x86 Virtual ISO
const assets = [
  {
    name: 'seabios.bin',
    urls: [
      'https://raw.githubusercontent.com/copy/v86/master/bios/seabios.bin',
      'https://cdn.jsdelivr.net/gh/copy/v86@master/bios/seabios.bin',
    ],
  },
  {
    name: 'vgabios.bin',
    urls: [
      'https://raw.githubusercontent.com/copy/v86/master/bios/vgabios.bin',
      'https://cdn.jsdelivr.net/gh/copy/v86@master/bios/vgabios.bin',
    ],
  },
  {
    name: 'alpine-virt-3.25.1-x86.iso',
    urls: [
      'https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86/alpine-virt-3.25.1-x86.iso',
    ],
  },
];

for (const asset of assets) {
  const dst = join(outDir, asset.name);
  if (existsSync(dst)) {
    console.log(`Already present: ${asset.name}`);
    continue;
  }
  let saved = false;
  let lastError = null;
  for (const url of asset.urls) {
    console.log(`Downloading ${asset.name} from ${url}...`);
    try {
      const res = await fetchWithRetry(url);
      if (!res.ok) {
        lastError = new Error(`Failed to download ${url}: HTTP ${res.status}`);
        console.warn(lastError.message);
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      writeFileSync(dst, buf);
      console.log(`Saved ${asset.name} (${(buf.byteLength / (1024 * 1024)).toFixed(2)} MB)`);
      saved = true;
      break;
    } catch (err) {
      lastError = err;
      console.warn(`Error downloading ${url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (!saved) {
    throw lastError ?? new Error(`Failed to download ${asset.name}`);
  }
}

// 3. Extract Alpine kernel + initrd using pure-JS ISO 9660 reader (skips isolinux VGA menu)
const isoPath = join(outDir, 'alpine-virt-3.25.1-x86.iso');
const kernelDst = join(outDir, 'alpine-vmlinuz-virt');
const initrdDst = join(outDir, 'alpine-initramfs-virt');

const missing = [];
if (!existsSync(kernelDst)) missing.push({ isoEntry: 'boot/vmlinuz-virt', outPath: kernelDst });
if (!existsSync(initrdDst)) missing.push({ isoEntry: 'boot/initramfs-virt', outPath: initrdDst });

if (missing.length > 0) {
  extractFromIso(isoPath, missing);
} else {
  console.log('Already present: alpine-vmlinuz-virt, alpine-initramfs-virt');
}

// 4. Download optional pre-booted v86 state snapshot from GitHub Releases for ~1-3s boot
const releaseBase =
  process.env.AKOS_VM_STATE_RELEASE_URL ||
  'https://github.com/Aman250701/akos/releases/download/vm-state-v1';

for (const name of ['alpine-3.25-state.meta.json', 'alpine-3.25-state.bin.gz']) {
  const dst = join(outDir, name);
  if (existsSync(dst)) {
    console.log(`Already present: ${name}`);
    continue;
  }
  const url = `${releaseBase.replace(/\/$/, '')}/${name}`;
  try {
    const res = await fetchWithRetry(url, { retries: 3, baseDelayMs: 1500 });
    if (!res.ok) {
      console.log(`Optional snapshot ${name} not available yet (HTTP ${res.status}) — cold boot fallback will be used.`);
      break;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(dst, buf);
    console.log(`Downloaded ${name} (${(buf.byteLength / (1024 * 1024)).toFixed(2)} MB)`);
  } catch (err) {
    console.log(`Optional snapshot ${name} fetch skipped (${err instanceof Error ? err.message : String(err)})`);
    break;
  }
}

console.log('AKOS VM assets ready in public/vm/');
