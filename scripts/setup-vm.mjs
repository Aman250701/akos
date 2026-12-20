import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'vm');

mkdirSync(outDir, { recursive: true });

// 1. Copy v86.wasm directly from the installed v86 npm package
const wasmSrc = join(root, 'node_modules', 'v86', 'build', 'v86.wasm');
const wasmDst = join(outDir, 'v86.wasm');
if (!existsSync(wasmSrc)) {
  throw new Error('node_modules/v86/build/v86.wasm not found. Run `npm install` first.');
}
copyFileSync(wasmSrc, wasmDst);
console.log('Copied v86.wasm');

// 2. Download SeaBIOS, VGA BIOS, and Buildroot Linux 6.8 bzImage if missing
const assets = [
  {
    name: 'seabios.bin',
    url: 'https://raw.githubusercontent.com/copy/v86/master/bios/seabios.bin',
  },
  {
    name: 'vgabios.bin',
    url: 'https://raw.githubusercontent.com/copy/v86/master/bios/vgabios.bin',
  },
  {
    name: 'buildroot-bzimage68.bin',
    url: 'https://i.copy.sh/buildroot-bzimage68.bin',
  },
];

for (const asset of assets) {
  const dst = join(outDir, asset.name);
  if (existsSync(dst)) {
    console.log(`Already present: ${asset.name}`);
    continue;
  }
  console.log(`Downloading ${asset.name}...`);
  const res = await fetch(asset.url);
  if (!res.ok) {
    throw new Error(`Failed to download ${asset.url}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(dst, buf);
  console.log(`Saved ${asset.name} (${(buf.byteLength / 1024).toFixed(1)} KB)`);
}

console.log('AKOS VM assets ready in public/vm/');
