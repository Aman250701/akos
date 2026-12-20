# AKOS

![CI](https://github.com/Aman250701/akos/actions/workflows/ci.yml/badge.svg)

A browser-based operating system built with React, TypeScript, and Vite using a **hybrid microkernel architecture**: an instant-booting native web desktop backed by a persistent IndexedDB virtual filesystem, paired with a real **Alpine Linux 3.25** (and fast **Buildroot 6.8**) VM powered by `v86` x86-to-WASM with **live two-way 9P sync** and VirtIO networking.

> **Live Demo:** Deployed on Vercel — *(add your exact `https://*.vercel.app` URL here)*

## Screenshots

| Desktop & Polished Dock | Workspace (CodeMirror 6, Plugins & Explorer) |
| :---: | :---: |
| ![AKOS Desktop](docs/screenshots/desktop.png) | ![AKOS Workspace](docs/screenshots/workspace.png) |

| Alpine Linux 3.25 (`apk` + `eth0`) | Mobile Responsive Shell (`390×844`) |
| :---: | :---: |
| ![Alpine Linux in AKOS](docs/screenshots/alpine-linux.png) | ![AKOS Mobile Layout](docs/screenshots/mobile.png) |

## Features

### Kernel & Subsystems (`src/kernel/`)
- **Persistent VFS (`vfs.ts`)**: POSIX-style virtual filesystem persisted in IndexedDB (`akos_vfs_v1`) with in-memory fallback, mount table (`/`, `/sys`, `/mnt/linux`), Recycle Bin (`~/.trash` with manifest & restore), recursive copy/move/delete, binary-safe host import/download, lazy `jszip` folder downloads, and JSON backup/restore.
- **Process Manager (`processManager.ts`)**: PID allocator, system daemons (`akos-init`, `akos-vfsd`, `akos-wm`, `akos-ipcd`, plus live `v86-alpine` / `v86-buildroot`), telemetry, and termination tied to windows/VM.
- **Typed Event Bus (`eventBus.ts`)**: IPC pub/sub bus keeping Explorer, Desktop, Editor, Settings, and Linux 9P sync live.
- **AKOS Shell (`shell.ts`)**: Interactive interpreter supporting pipes (`|`), redirects (`>`, `>>`), chaining (`;`), `$VARS`, `~`, tab completion, history, and commands including `ls`, `cd`, `cat`, `echo`, `touch`, `mkdir`, `rm`, `mv`, `cp`, `tree`, `find`, `grep`, `head`, `tail`, `wc`, `stat`, `ps`, `kill`, `neofetch`, `open`, `calc`, `mount`, `linux`, `theme`, and `reboot`.
- **Linux VM Manager (`linuxVm.ts`)**: Lazy-loaded `v86` runtime booting Alpine Linux `3.25` (default) or Buildroot `6.8` with a custom `net_device` relay selector, live `eth0` IP status pill, automatic `~/` symlinks + `cd /mnt/home/user`, and real-time two-way sync across all of `/home/user`.

### Desktop Shell (`src/components/`)
- Unified boot splash (~18s warm-up while Linux boots in the background)
- Freely draggable persistent Desktop icons with collision-free slot allocation, `New Folder…` dialog, `F2` rename, marquee selection, drag onto Desktop folders & Recycle Bin, top-layer drag ghost above windows, and binary-safe host drag-and-drop
- Draggable, 8-way resizable, edge-snappable window manager with per-window **Error Boundaries**, **session restore** (`/etc/akos/session.json`), **virtual workspaces (`1 / 2 / 3`)**, and visual **`Alt+Tab`** switcher
- Polished floating Dock with neighbor hover wave, window count pips, right-click `Add/Remove Shortcut from Desktop`, and drag-to-Desktop shortcuts
- Top bar with Spotlight Launcher (`Ctrl+K` / `Alt+Space`), workspace switcher, **Notification Center & Quick Settings** popover, and live `< 768px` mobile responsive layout

### Built-in Apps (`src/apps/`)
- **File Explorer**: Places sidebar, breadcrumbs, grid/list views, multi-select (`Ctrl`/`Shift`+Click, `Ctrl+A`), internal drag-and-drop (Desktop ↔ Explorer), clipboard (`Ctrl+C`/`X`/`V`), `F2` rename, Recycle Bin (`~/.trash`), binary-safe import/download, and **Download as ZIP** (`jszip`).
- **Terminal**: Interactive `akos-sh` tab plus lazy-loaded **Linux VM (v86)** xterm.js console with custom relay URL & live `eth0` badge.
- **Notes & Code**: Lazy-loaded **CodeMirror 6** editor with syntax highlighting, multi-file tabs, Find/Replace (`Ctrl+F`), `Ctrl+S` save, live Markdown preview, and **Run in Linux** for `.py`/`.sh`/`.c`/`.js` files.
- **Web Playground**: Sandboxed HTML/CSS/JS live preview wired to `/home/user/Documents/projects/` with console capture and desktop/mobile toggles.
- **Canvas Studio**: Drawing tools, shapes, undo stack, image editing, and PNG save to `/home/user/Pictures/`.
- **Gallery & Media**: Thumbnail gallery with zoom/slideshow for images plus audio/video playback.
- **App Store & SDK**: Install, create, export, and launch custom sandboxed iframe plugins (`window.akos` `postMessage` SDK), **plus** a **Linux (`apk`)** tab with 1-click install cards (`python3`, `git`, `build-base`, `nodejs`, `vim`, `curl`, `jq`, `htop`).
- **Calculator**, **Task Manager**, and **Settings** (Dark/Light, 6 accents, 6 wallpapers, glass blur, dock scale, session restore & auto-boot toggles, identity, VFS backup/reset).

## Keyboard Shortcuts
| Shortcut | Action |
| --- | --- |
| `Ctrl+K` / `Alt+Space` | Open Launcher |
| `Ctrl+Alt+T` | Open Terminal |
| `Alt+Tab` / `Alt+Shift+Tab` | Visual Window Switcher |
| `Alt+ArrowLeft/Right/Up/Down` | Snap Left / Right / Maximize / Restore or Minimize |
| `Ctrl+Alt+ArrowLeft/Right` | Switch Virtual Workspace (`1 / 2 / 3`) |
| `F2` | Rename selected Desktop / Explorer item |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste VFS items |
| `Ctrl+S` | Save active buffer in Notes & Code / Playground |

## Development

```bash
npm install
npm run vm:setup   # copies v86.wasm & downloads BIOS + Buildroot + Alpine ISO (gitignored)
npm run dev
```

Checks & tests (also enforced via [CI](.github/workflows/ci.yml) on every push & PR):

```bash
npm run typecheck
npm test
npm run build
```

## Deployment (Vercel)

[vercel.json](vercel.json) configures `npm run vm:setup && npm run build`, `COOP/COEP` headers (`same-origin` / `credentialless` for `SharedArrayBuffer`), and 7-day caching on `/vm/*`. [scripts/setup-vm.mjs](scripts/setup-vm.mjs) uses a pure-JS ISO 9660 + Rock Ridge extractor so builds work identically on Linux, macOS, and Windows.

> **Networking note:** Browsers cannot open raw TCP/UDP/ICMP sockets directly, so `apk add` / `curl` / `git clone` require a relay backend (`wisps://wisp.mercurywork.shop/v86/` default, `wss://relay.widgetry.org/`, or your own self-hosted relay). Public relays may rate-limit or go down — do not send sensitive credentials through them.

## Credits & Licenses

AKOS builds on the following open-source projects and public releases (VM binary assets are fetched at setup/build time via `npm run vm:setup` and remain under their respective licenses):

| Project | Role in AKOS | License |
| --- | --- | --- |
| **[Alpine Linux](https://alpinelinux.org/)** (`alpine-virt-3.25.1-x86`) | Guest Linux distribution & `apk` ecosystem | GPLv2 (kernel) & package licenses |
| **[v86](https://github.com/copy/v86)** | x86-to-WebAssembly PC emulator & JIT | BSD-2-Clause |
| **[SeaBIOS / VGABIOS](https://www.seabios.org/)** | Open-source x86 BIOS & VGA BIOS | LGPLv3 |
| **[Buildroot](https://buildroot.org/)** (`buildroot-bzimage68.bin` via `copy/v86`) | Fast minimal Linux 6.8 fallback image | GPLv2+ |
| **[CodeMirror 6](https://codemirror.net/)** | Code editor, syntax highlighting, search | MIT |
| **[xterm.js](https://xtermjs.org/)** | VT100/ANSI terminal emulator | MIT |
| **[JSZip](https://stuk.github.io/jszip/)** | Client-side folder ZIP export | MIT / GPLv3 |
| **[Lucide](https://lucide.dev/)** | UI iconography | ISC |
| **[React](https://react.dev/) & [Vite](https://vite.dev/)** | UI framework & build tooling | MIT |
| **[Vitest](https://vitest.dev/)** | Unit testing framework | MIT |
