# AKOS

![CI](https://github.com/Aman250701/akos/actions/workflows/ci.yml/badge.svg)

A browser-based operating system built with React, TypeScript, and Vite using a **hybrid microkernel architecture**: an instant-booting native web desktop backed by a persistent IndexedDB virtual filesystem, paired with a real **Alpine Linux 3.25** VM powered by `v86` x86-to-WASM with **fast pre-booted snapshot restore**, **live two-way 9P sync**, and VirtIO networking.

> **Live Demo:** [https://akos-linux.vercel.app/](https://akos-linux.vercel.app/)

## Architecture

```mermaid
flowchart LR
  UI["React Desktop Shell & 12 Apps"] --> Kernel["AkosKernel (eventBus + processManager)"]
  Kernel --> VFS["VirtualFileSystem (IndexedDB + Lazy Blob Store)"]
  Kernel --> Local["Local PC Mount (File System Access API)"]
  Kernel --> VM["LinuxVmManager (v86 x86-to-WASM)"]
  VM --> Cache["Browser Cache API (akos-vm-assets-v1)"]
  Cache -->|"~1.9s cached restore"| Guest["Alpine Linux 3.25 (256 MB RAM)"]
  VFS <-->|"Live Two-Way 9P (host9p)"| Guest
  Guest <-->|"VirtIO NIC (Wisp / WS Relay)"| Net["Internet (apk / git / curl)"]
```

## Screenshots

| Desktop, Alpine Linux & Widgets | Light Mode (Daylight Mist Pack) |
| :---: | :---: |
| ![AKOS Desktop](docs/screenshots/desktop.png) | ![AKOS Light Mode](docs/screenshots/light-mode.png) |

| Workspace & Developer Tools | Mobile Responsive Shell (`390×844`) |
| :---: | :---: |
| ![AKOS Workspace](docs/screenshots/workspace.png) | ![AKOS Mobile Layout](docs/screenshots/mobile.png) |

## Features

### Kernel & Linux Subsystem (`src/kernel/`)
- **Fast Pre-Booted Snapshot Restore (`vmSnapshot.ts`, `scripts/build-snapshot.mjs`)**: Restores Alpine Linux 3.25 straight to `localhost:/mnt/home/user#` in ~1.9s on repeat visits via the Browser Cache API (`akos-vm-assets-v1`, `44.56 MB` gzipped from GitHub Release `vm-state-v1`), evicting stale SHAs automatically and falling back to cold boot if unavailable.
- **Live Two-Way 9P Sync (`linuxVm.ts`)**: Real-time push/pull sync across `/home/user ↔ /mnt/home/user` with a custom recursive `deleteGuestPath()` workaround for `v86 0.5.494`'s `DeleteNode()` bug, `pendingDeletePaths` race guards, and a live **9P Sync Activity Log** inside System Diagnostics.
- **VirtIO Networking (`linuxCommands.ts`)**: Clean startup with zero init/DHCP noise (detached subshell + silent OSC 9 `AKOS_IP:` / `AKOS_EXIT:` markers), preset & custom Wisp/WebSocket relays, health checks, and fallback relay switching.
- **Persistent VFS (`vfs.ts`)**: POSIX-style filesystem in IndexedDB (`akos_vfs_v1`) with lazy Blob storage (schema v2), Recycle Bin (`~/.trash` with manifest & restore), recursive copy/move/delete, binary-safe import/download, ZIP export/inspect/extract (`archive.ts` with zip-slip protection), **URL / GitHub ZIP import (`urlImport.ts`)**, and **Storage Analyzer (`storageAnalyzer.ts`)**.
- **Local PC Folder Mount (`localMount.ts`)**: File System Access API mount with IndexedDB handle persistence and one-click **Reconnect**.
- **Process Manager & Event Bus (`processManager.ts`, `eventBus.ts`)**: Real PID tracking, uptime, configured VM RAM allocation (no fake CPU/RAM jitter), and typed IPC bus.

### Desktop Shell (`src/components/`)
- **Window Manager**: Draggable, 8-way resizable, **Windows 11–style Snap Layout Picker** on Maximize hover (50/50, thirds, 2×2 corners), **Pin Window (Always on Top)**, **Show Desktop**, per-window Error Boundaries, session restore, virtual workspaces (`1 / 2 / 3`), and visual `Alt+Tab` switcher.
- **Theme Packs & Personalization**: One-click **Theme Packs** (`Obsidian`, `Nord Ocean`, `Catppuccin`, `Daylight Mist`, `Matrix`) syncing wallpaper, accent color, color mode, and Terminal scheme simultaneously, plus custom image wallpapers with thumbnails and `cover`/`contain` scaling.
- **Desktop Power Tools**: Freely draggable icons with grid cleanup / sort by name & type, optional **Desktop Widgets** (Clock, Alpine VM Status Card, Scratchpad synced to `~/Documents/scratch.md`), `New Folder…`, `F2` rename, host drag-and-drop, and dismissible onboarding tips.
- **Top Bar & Dock**: Spotlight Command Palette (`Ctrl+K` / `Alt+Space`) with power actions (`> Install git`, `> Compare Files`, `> Clear VM Cache`, `> Empty Recycle Bin`), Notification Center + Do Not Disturb, Calendar & Quick Toggles, live **Offline** indicator, Dock pin/unpin, and tablet/mobile responsive layouts with scrollable Dock.
- **Installable PWA**: Service worker (`public/sw.js`) with update `"Reload"` banner (skips `/vm/*` and navigations to preserve `COOP/COEP`).

### 12 Built-in Apps (`src/apps/`)
1. **Terminal (`Terminal.tsx`, `LinuxConsole.tsx`)**: Defaults straight to real **Alpine Linux 3.25** with a clean prompt, single-row VM toolbar, 5 color schemes (`Auto`, `AKOS Dark`, `Tokyo Night`, `Solarized Light`, `Matrix Green`), 4 font families, `Copy`/`Paste` (`Ctrl+Shift+C`/`V`), **Cheat Sheet** popover with on-demand **Install Dev Kit** (`0 MB` extra snapshot), `Quick Shell` button (`akos-sh`) beside font controls, and automatic `cd /mnt<cwd>` handoff.
2. **File Explorer (`Explorer.tsx`)**: **Starred** & **Recent** places, **Preview Pane**, **Content Search (`grep`)**, sorting, multi-select, drag-and-drop, clipboard, undo, `F2` rename, Recycle Bin, **ZIP Archive Viewer** (`ArchiveModal.tsx`), **URL / GitHub Import** (`UrlImportModal.tsx`), **Compare with…** diff launch, and Local PC mount.
3. **Notes & Code (`Editor.tsx`)**: Lazy-loaded **CodeMirror 6** with dynamically imported grammars, multi-file tabs, `Ctrl+P` quick switcher, LCS diff revision history, Find/Replace, **Run in Linux** with exit-code toast feedback, **Playground** preview button for `.html`, **Compare** tool (`DiffModal.tsx`), and standalone **HTML Export**.
4. **Web Playground (`Playground.tsx`)**: Sandboxed HTML/CSS/JS live preview with starter templates, console capture, desktop/mobile toggles, `.html` file loading, and standalone **Export HTML**.
5. **Web & Docs Viewer (`WebViewer.tsx`)**: Tabbed viewer for VFS `.md`/`.html` docs and bookmarked references with clear `X-Frame-Options` notice.
6. **Clock & Timer (`ClockApp.tsx`)**: Live Clock, **Pomodoro** (25/5/15m), Countdown Timer, and Stopwatch with laps & optional Web Audio chime.
7. **Gallery & Media (`Gallery.tsx`)**: Thumbnail gallery with zoom/reset/slideshow, **audio playlist queue** (Shuffle/Repeat), **video Picture-in-Picture**, and PDF **Open in Tab**.
8. **Canvas Studio (`Paint.tsx`)**: Drawing tools, shapes, undo stack, and PNG export to `/home/user/Pictures/`.
9. **App Store & SDK (`AppStore.tsx`)**: Sandboxed iframe plugin SDK (`window.akos` `postMessage` API) + 1-click **Linux (`apk`)** package installer cards.
10. **Task Manager (`TaskManager.tsx`)**: Real uptime, configured VM RAM, Chromium JS heap when available, storage, and network status (zero fake metrics).
11. **Calculator (`Calculator.tsx`)**: Keyboard-friendly arithmetic with history tape.
12. **Settings (`Settings.tsx`)**: Theme Packs, Appearance, Custom Wallpapers, Desktop Widgets, Shortcuts (rebindable Terminal key + Export/Import Settings JSON), **Storage Analyzer + VM Snapshot Cache** controls, Kernel info, **About AKOS / Changelog**, and pre-filled **Report Issue** link.

## Development & Checks

```bash
npm install
npm run vm:setup      # copies v86.wasm & downloads BIOS + Alpine Linux 3.25 ISO + optional vm-state-v1 snapshot
npm run vm:snapshot   # optional: builds & self-verifies a pre-booted v86 memory snapshot in public/vm/
npm run dev
```

Checks enforced via [CI](.github/workflows/ci.yml) on every push & PR:

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
```

## Known Limitations
- **Single-threaded v86 guest**: Alpine Linux runs on the browser main thread; heavy `apk` installs feel slower than native hardware.
- **Networking relay required**: Outbound TCP/DNS/TLS uses a WebSocket/Wisp relay (`wisps://wisp.mercurywork.shop/v86/` default, `wss://relay.widgetry.org/`, or [self-hosted](docs/relay.md)). Raw ICMP `ping` is not supported.
- **Guest RAM state resets on reload**: `/home/user` files persist in IndexedDB, while packages installed with `apk add` live in guest RAM (OPFS VM persistence is planned for a future release).
- **Local PC folder mount**: Requires the File System Access API (Chrome/Edge/Chromium over HTTPS or localhost).
- **URL / ZIP import**: Remote hosts must allow browser CORS (e.g. `raw.githubusercontent.com` works directly).

## Deployment (Vercel)

[vercel.json](vercel.json) configures `npm run vm:setup && npm run build`, `COOP/COEP` headers (`same-origin` / `credentialless`), `no-cache` for `/sw.js`, and 7-day caching on `/vm/*`. [scripts/setup-vm.mjs](scripts/setup-vm.mjs) includes retries and a jsDelivr fallback mirror for BIOS files, extracts Alpine kernel/initrd with a pure-JS ISO 9660 + Rock Ridge reader, and fetches the optional `vm-state-v1` snapshot (gracefully falling back to cold boot on 404).

## Credits & Licenses

| Project | Role in AKOS | License |
| --- | --- | --- |
| **[Alpine Linux](https://alpinelinux.org/)** (`alpine-virt-3.25.1-x86`) | Guest Linux distribution & `apk` ecosystem | GPLv2 (kernel) & package licenses |
| **[v86](https://github.com/copy/v86)** | x86-to-WebAssembly PC emulator & JIT | BSD-2-Clause |
| **[SeaBIOS / VGABIOS](https://www.seabios.org/)** | Open-source x86 BIOS & VGA BIOS | LGPLv3 |
| **[CodeMirror 6](https://codemirror.net/)** | Code editor, lazy-loaded grammars, search | MIT |
| **[xterm.js](https://xtermjs.org/)** | VT100/ANSI terminal emulator | MIT |
| **[JSZip](https://stuk.github.io/jszip/)** | Client-side ZIP export, inspect & extract | MIT / GPLv3 |
| **[Lucide](https://lucide.dev/)** | UI iconography | ISC |
| **[React](https://react.dev/) & [Vite](https://vite.dev/)** | UI framework & build tooling | MIT |
| **[Vitest](https://vitest.dev/) & [Playwright](https://playwright.dev/)** | Unit & E2E testing | MIT / Apache-2.0 |
