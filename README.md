# AKOS

![CI](https://github.com/Aman250701/akos/actions/workflows/ci.yml/badge.svg)

A browser-based operating system built with React, TypeScript, and Vite using a **hybrid microkernel architecture**: an instant-booting native web desktop backed by a persistent IndexedDB virtual filesystem, paired with a real **Alpine Linux 3.25** VM powered by `v86` x86-to-WASM with **live two-way 9P sync** and VirtIO networking.

> **Live Demo:** [https://akos-linux.vercel.app/](https://akos-linux.vercel.app/)

## Screenshots

| Desktop & Polished Dock | Workspace (CodeMirror 6, Plugins & Explorer) |
| :---: | :---: |
| ![AKOS Desktop](docs/screenshots/desktop.png) | ![AKOS Workspace](docs/screenshots/workspace.png) |

| Alpine Linux 3.25 (`apk` + `eth0`) | Mobile Responsive Shell (`390×844`) |
| :---: | :---: |
| ![Alpine Linux in AKOS](docs/screenshots/alpine-linux.png) | ![AKOS Mobile Layout](docs/screenshots/mobile.png) |

## Features

### Kernel & Subsystems (`src/kernel/`)
- **Persistent VFS (`vfs.ts`)**: POSIX-style virtual filesystem persisted in IndexedDB (`akos_vfs_v1`) with single-transaction batch ops, in-memory fallback, mount table (`/`, `/sys`, `/mnt/linux`), Recycle Bin (`~/.trash` with manifest & restore), recursive copy/move/delete, binary-safe host import/download, lazy `jszip` folder downloads, and JSON backup/restore.
- **Process Manager (`processManager.ts`)**: PID allocator, system daemons (`akos-init`, `akos-vfsd`, `akos-wm`, `akos-ipcd`, plus live `v86-alpine`), real uptime & configured VM RAM tracking (no simulated CPU/RAM jitter), and termination tied to windows/VM.
- **Typed Event Bus (`eventBus.ts`)**: IPC pub/sub bus keeping Explorer, Desktop, Editor, Settings, and Linux 9P sync consistent (including `prevPath` cleanup on rename/trash).
- **Local PC Folder Mount (`localMount.ts`)**: Optional File System Access API mount with IndexedDB handle persistence and one-click **Reconnect** (Chrome/Edge/Chromium).
- **AKOS Shell (`shell.ts`)**: Interactive interpreter supporting pipes (`|`), redirects (`>`, `>>`), chaining (`;`), `$VARS`, `~`, tab completion, persistent `Ctrl+R` reverse history search, and commands including `ls`, `cd`, `cat`, `echo`, `touch`, `mkdir`, `rm`, `mv`, `cp`, `tree`, `find`, `grep`, `head`, `tail`, `wc`, `stat`, `ps`, `kill`, `neofetch`, `open`, `calc`, `mount`, `linux`, `theme`, and `reboot`.
- **Linux VM Manager (`linuxVm.ts` & `linuxCommands.ts`)**: Lazy-loaded `v86` runtime booting **Alpine Linux 3.25** with a `Uint8Array` ring buffer + `rAF`-chunked xterm rendering, custom `net_device` relay selector, relay health checks + fallback, live `eth0` IP & `apk` status pills, automatic `~/` symlinks, and real-time two-way 9P sync across `/home/user`.

### Desktop Shell (`src/components/`)
- Unified boot splash (~18s warm-up while Alpine Linux boots in the background)
- Freely draggable persistent Desktop icons (`rAF`-throttled drag & marquee), collision-free resize reflow, `New Folder…` dialog, `F2` rename, `Ctrl+A`/`Enter`/`Esc`, drag onto Desktop folders & Recycle Bin, top-layer drag ghost above windows, and binary-safe host drag-and-drop
- Draggable, 8-way resizable, edge-snappable window manager with iframe drag-hijack protection, per-window **Error Boundaries**, **session restore** (`/etc/akos/session.json`), **virtual workspaces (`1 / 2 / 3`)**, and visual **`Alt+Tab`** switcher
- Floating Dock with neighbor hover wave, **pin / unpin** apps, minimize/restore menu, window count pips, right-click `Add/Remove Shortcut from Desktop`, and drag-to-Desktop shortcuts
- Top bar with Spotlight Launcher (`Ctrl+K` / `Alt+Space` — category tabs, favorites, recents, full-text file search, and `>` command palette), workspace switcher, **Notification Center** (deduplicated toasts, **Do Not Disturb**, bottom-right non-obstructing stack), **Calendar & Quick Toggles**, and dedicated **tablet (`768px–1024px` + coarse pointer)** & **mobile (`< 768px`)** responsive layouts with `visualViewport` keyboard insets and `prefers-reduced-motion` support

### Built-in Apps (`src/apps/`)
- **File Explorer**: Places sidebar, Local PC mount/reconnect, breadcrumbs, grid/list views, **sorting by Name / Size / Modified** (asc/desc, folders first), multi-select (`Ctrl`/`Shift`+Click, `Ctrl+A`), internal drag-and-drop (Desktop ↔ Explorer), clipboard (`Ctrl+C`/`X`/`V`), undo (`Ctrl+Z`), `F2` rename, Recycle Bin (`~/.trash`), binary-safe import/download, and **Download as ZIP** (`jszip`).
- **Terminal**: **Multi-tab Quick Shell** (`akos-sh · vfs`), lazy-loaded **Alpine Linux** xterm.js console (`live vm`), persisted **font-size controls** (`10–18px`), copy/paste buttons, custom relay URL & diagnostics modal.
- **Notes & Code**: Lazy-loaded **CodeMirror 6** editor with **dynamically imported language grammars**, syntax highlighting, multi-file tabs (close-others, dirty-tab guard), **recent files**, persisted wrap / line numbers / tab size (`2sp`/`4sp`), `> 200 KB` large-file banner, file tree CRUD, IndexedDB revision **History**, Find/Replace (`Ctrl+F`), `Ctrl+S` save, split Markdown preview, and **Run in Linux** for `.py`/`.sh`/`.c`/`.js` files.
- **Web Playground**: Sandboxed HTML/CSS/JS live preview wired to `/home/user/Documents/projects/` with starter templates (`Counter Card`, `Digital Clock`, `Quick Todo`), console capture, desktop/mobile toggles, and safe `</style`/`</script` escaping.
- **Canvas Studio**: Drawing tools, shapes, bounded undo stack, image editing, and PNG save to `/home/user/Pictures/`.
- **Gallery & Media**: Thumbnail gallery with zoom/reset/slideshow, loading & error fallbacks, audio/video playback, and PDF viewer with **Open in Tab** fallback (ideal for iPad/Safari).
- **App Store & SDK**: Install, create, export, and launch custom sandboxed iframe plugins (`window.akos` `postMessage` SDK with UUID nonces and `vfs:write` size/rate caps), **plus** a **Linux (`apk`)** tab with 1-click install cards (`python3`, `git`, `build-base`, `nodejs`, `vim`, `curl`, `jq`, `htop`).
- **Calculator**, **Task Manager** (real uptime, VM RAM allocation, Chromium JS heap when exposed, host/VM network & storage stats — zero simulated metrics), and **Settings** (Dark/Light, 6 accents, 6 wallpapers, glass blur, dock scale, **Shortcuts**, Storage durability & backup/reset, Kernel & real environment info).

## Keyboard Shortcuts
| Shortcut | Action |
| --- | --- |
| `Ctrl+K` / `Alt+Space` | Open Launcher (configurable in Settings → Shortcuts) |
| `Ctrl+Alt+T` | Open Terminal |
| `Alt+Tab` / `Alt+Shift+Tab` | Visual Window Switcher |
| `Alt+ArrowLeft/Right/Up/Down` | Snap Left / Right / Maximize / Restore or Minimize (bypassed inside editors/terminals) |
| `Ctrl+Alt+ArrowLeft/Right` | Switch Virtual Workspace (`1 / 2 / 3`) |
| `F2` | Rename selected Desktop / Explorer item |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` / `Ctrl+Z` | Copy / Cut / Paste / Undo VFS items |
| `Ctrl+S` | Save active buffer in Notes & Code / Playground |

## Development

```bash
npm install
npm run vm:setup      # copies v86.wasm & downloads BIOS + Alpine Linux 3.25 ISO + optional vm-state-v1 snapshot (gitignored)
npm run vm:snapshot   # optional: builds & self-verifies a pre-booted v86 memory snapshot in public/vm/
npm run dev
```

Checks & tests (also enforced via [CI](.github/workflows/ci.yml) on every push & PR):

```bash
npm run typecheck
npm test
npm run build
```

## Known Limitations
- **Single-threaded v86 guest**: Alpine Linux runs inside the browser main thread; running heavy `apk` installs or two AKOS tabs concurrently can feel sluggish.
- **Networking relay required**: Browsers cannot open raw TCP/UDP/ICMP sockets directly, so `apk add` / `curl` / `git clone` rely on a WebSocket/Wisp relay (`wisps://wisp.mercurywork.shop/v86/` default, `wss://relay.widgetry.org/`, or self-hosted). Raw `ping` (ICMP) is not supported; public relays may rate-limit or go down.
- **Browser metrics**: Per-process CPU% and host RAM are not exposed by browsers; Task Manager reports only genuine browser/kernel metrics (with Chromium-only `performance.memory` clearly labeled when unavailable).
- **Large binary files in VFS**: Uploaded binary files are stored as base64 data URLs inside IndexedDB and held in memory (`vfs.ts`), so very large media files (>10–15 MB) increase RAM usage.
- **Local PC folder mount**: Requires the File System Access API (Chrome/Edge/Chromium over HTTPS or localhost). Firefox and Safari fall back to drag-and-drop / Import.
- **No OPFS VM snapshots or `.akos` bundles yet**: Alpine guest state resets on VM stop/page reload (only `/home/user` VFS files persist in IndexedDB).

## Deployment (Vercel)

[vercel.json](vercel.json) configures `npm run vm:setup && npm run build`, `COOP/COEP` headers (`same-origin` / `credentialless` for `SharedArrayBuffer`), and 7-day caching on `/vm/*`. [scripts/setup-vm.mjs](scripts/setup-vm.mjs) uses a pure-JS ISO 9660 + Rock Ridge extractor so builds work identically on Linux, macOS, and Windows, and also fetches the optional pre-booted snapshot (`alpine-3.25-state.bin.gz` + `.meta.json`) from the `vm-state-v1` GitHub Release (cleanly falling back to normal cold boot when unavailable). On first visit, the browser caches the compressed snapshot in the Cache API (`akos-vm-assets-v1`) for near-instant repeat restores.

## Credits & Licenses

AKOS builds on the following open-source projects and public releases (VM binary assets are fetched at setup/build time via `npm run vm:setup` and remain under their respective licenses):

| Project | Role in AKOS | License |
| --- | --- | --- |
| **[Alpine Linux](https://alpinelinux.org/)** (`alpine-virt-3.25.1-x86`) | Guest Linux distribution & `apk` ecosystem | GPLv2 (kernel) & package licenses |
| **[v86](https://github.com/copy/v86)** | x86-to-WebAssembly PC emulator & JIT | BSD-2-Clause |
| **[SeaBIOS / VGABIOS](https://www.seabios.org/)** | Open-source x86 BIOS & VGA BIOS | LGPLv3 |
| **[CodeMirror 6](https://codemirror.net/)** | Code editor, lazy-loaded grammars, search | MIT |
| **[xterm.js](https://xtermjs.org/)** | VT100/ANSI terminal emulator | MIT |
| **[JSZip](https://stuk.github.io/jszip/)** | Client-side folder ZIP export | MIT / GPLv3 |
| **[Lucide](https://lucide.dev/)** | UI iconography | ISC |
| **[React](https://react.dev/) & [Vite](https://vite.dev/)** | UI framework & build tooling | MIT |
| **[Vitest](https://vitest.dev/)** | Unit testing framework | MIT |
