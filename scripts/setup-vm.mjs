import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

// 2. Download SeaBIOS, VGA BIOS, Buildroot 6.8 fallback, and Alpine Linux 3.25.1 x86 Virtual ISO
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
  {
    name: 'alpine-virt-3.25.1-x86.iso',
    url: 'https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86/alpine-virt-3.25.1-x86.iso',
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
  console.log(`Saved ${asset.name} (${(buf.byteLength / (1024 * 1024)).toFixed(2)} MB)`);
}

// 3. Extract Alpine kernel + initrd for direct serial boot (skips isolinux VGA menu)
const isoPath = join(outDir, 'alpine-virt-3.25.1-x86.iso');
const kernelDst = join(outDir, 'alpine-vmlinuz-virt');
const initrdDst = join(outDir, 'alpine-initramfs-virt');

if (!existsSync(kernelDst) || !existsSync(initrdDst)) {
  const tmpDir = join(outDir, 'tmp_extract');
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  execFileSync('tar', ['-xf', isoPath, '-C', tmpDir, 'boot/vmlinuz-virt', 'boot/initramfs-virt'], {
    stdio: 'inherit',
  });
  renameSync(join(tmpDir, 'boot', 'vmlinuz-virt'), kernelDst);
  renameSync(join(tmpDir, 'boot', 'initramfs-virt'), initrdDst);
  rmSync(tmpDir, { recursive: true, force: true });
  console.log('Extracted alpine-vmlinuz-virt and alpine-initramfs-virt');
} else {
  console.log('Already present: alpine-vmlinuz-virt, alpine-initramfs-virt');
}

console.log('AKOS VM assets ready in public/vm/');
