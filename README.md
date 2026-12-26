# AKOS

![CI](https://github.com/Aman250701/akos/actions/workflows/ci.yml/badge.svg)

A browser-based operating system built with React, TypeScript, and Vite using a **hybrid microkernel architecture**: an instant-booting native web desktop backed by a persistent IndexedDB virtual filesystem, paired with a real **Alpine Linux 3.25** VM powered by `v86` x86-to-WASM with **fast pre-booted snapshot restore**, **OPFS VM persistence**, **live two-way 9P sync**, and VirtIO networking.

> **Live Demo:** [https://akos-linux.vercel.app/](https://akos-linux.vercel.app/)

## Architecture

```mermaid
flowchart LR
  UI["React Desktop Shell & 12 Apps"] --> Kernel["AkosKernel (eventBus + processManager)"]
  Kernel --> VFS["VirtualFileSystem (IndexedDB + Lazy Blob Store)"]
  Kernel --> Bundle[".akos Workspace Bundles (JSZip)"]
  Kernel --> Local["Local PC Mount (File System Access API)"]
  Kernel --> VM["LinuxVmManager (v86 x86-to-WASM)"]
  VM --> OPFS["OPFS User State (alpine-3.25-user-state.bin.gz)"]
  VM --> Cache["Browser Cache API (akos-vm-assets-v1)"]
  OPFS -->|"3.25 · saved"| Guest["Alpine Linux 3.25 (256 MB RAM)"]
  Cache -->|"~1.9s cached restore"| Guest
  VFS <-->|"Live Two-Way 9P (host9p)"| Guest
  Guest <-->|"VirtIO NIC (Wisp / WS Relay)"| Net["Internet (apk / git / curl)"]
```

## Screenshots

| Tiled Desktop (Editor + Browser + Sci Calc) | Light Mode (Daylight Mist Pack) |
| :---: | :---: |
| ![AKOS Desktop](docs/screenshots/desktop.png) | ![AKOS Light Mode](docs/screenshots/light-mode.png) |

| Canvas Studio (Multi-Layer + Eraser Reticle) | Mobile Responsive Shell (`390×844`) |
| :---: | :---: |
| ![AKOS Canvas Studio](docs/screenshots/workspace.png) | ![AKOS Mobile Layout](docs/screenshots/mobile.png) |

## Features

### Kernel & Linux Subsystem (`src/kernel/`)
- **OPFS VM Persistence (`vmOpfs.ts`)**: Save your live Alpine Linux VM state (gzipped via `CompressionStream` into the Origin Private File System) so installed `apk` packages (`git`, `python3`, `nano`, etc.) and shell state restore automatically across refreshes (`3.25 · saved`), with one-click Reset and safe fallback to the base snapshot.
- **Fast Pre-Booted Snapshot Restore (`vmSnapshot.ts`, `scripts/build-snapshot.mjs`)**: Restores Alpine Linux 3.25 straight to `localhost:/mnt/home/user#` in ~1.9s on repeat visits via the Browser Cache API (`akos-vm-assets-v1`, `44.56 MB` gzipped from GitHub Release `vm-state-v1`).
- **Shareable `.akos` Workspace Bundles (`workspaceBundle.ts`)**: Export and import a compressed `.akos` archive bundling your VFS files (including binary blobs), sticky notes, browser bookmarks/history, theme, shortcuts, and Terminal preferences, with a full preview modal before importing.
- **Live Two-Way 9P Sync (`linuxVm.ts`)**: Real-time push/pull sync across `/home/user ↔ /mnt/home/user` with a custom recursive `deleteGuestPath()` workaround for `v86 0.5.494`'s `DeleteNode()` bug and a live **9P Sync Activity Log** inside System Diagnostics.
- **VirtIO Networking (`linuxCommands.ts`)**: Clean startup with zero init/DHCP noise (detached subshell + silent OSC 9 `AKOS_IP:` / `AKOS_EXIT:` markers), preset & custom Wisp/WebSocket relays, health checks, and fallback relay switching.
- **Persistent VFS (`vfs.ts`)**: POSIX-style filesystem in IndexedDB (`akos_vfs_v1`) with lazy Blob storage (schema v2), Recycle Bin (`~/.trash`), recursive copy/move/delete, binary-safe import/download, ZIP export/inspect/extract (`archive.ts` with zip-slip protection), **URL / GitHub ZIP import (`urlImport.ts`)**, **multi-file HTML project bundler (`projectPreview.ts`)**, and **Storage Analyzer (`storageAnalyzer.ts`)**.
- **Local PC Folder Mount (`localMount.ts`)**: File System Access API mount with IndexedDB handle persistence and one-click **Reconnect**.
- **Process Manager & Real Metrics (`processManager.ts`, `systemInfo.ts`)**: Live PID tracking, Chromium JS heap RAM (`performance.memory`), and real main-thread CPU load (`PerformanceObserver` long-task + timer drift — zero simulated numbers).

### Desktop Shell (`src/components/`)
- **Window Manager & Auto-Tiling (`tiling.ts`)**: Draggable, 8-way resizable, **Windows 11–style Snap Layout Picker**, **per-workspace Auto-Tiling mode** (i3/Hyprland-style master-stack & 2×2 layouts), **Pin Window (Always on Top)**, **Show Desktop**, reusable **window close guards** (`registerCloseGuard`), Error Boundaries, session restore, virtual workspaces (`1 / 2 / 3`), and `Alt+Tab` switcher.
- **Windows-Style Context Menus (`ContextMenu.tsx`)**: Portaled hover submenus (`View ▸`, `Sort by ▸`, `New ▸`) with live checkmarks and automatic viewport edge-flipping.
- **Movable Desktop Sticky Notes (`DesktopStickyNotes.tsx`)**: Right-click → **New ▸ Sticky Note** creates draggable, resizable, 6-color sticky notes persisted across reloads and synced into `.akos` bundles.
- **Spotlight Command Palette (`Launcher.tsx`, `quickMath.ts`)**: Press `Ctrl+K` / `Alt+Space` for safe inline math (`2^10 + sin(30)`), open **windows**, **bookmarks**, **sticky notes**, apps, file names, inside-file content (`grep`), and `>` commands (Theme Packs, Auto-Tile, Sticky Notes, `Install git`, Diff, Clear VM Cache).
- **Theme Packs & Personalization**: One-click **Theme Packs** (`Obsidian`, `Nord Ocean`, `Catppuccin`, `Daylight Mist`, `Matrix`) syncing wallpaper, accent color, color mode, and Terminal scheme simultaneously, plus custom wallpapers.
- **Top Bar & Dock**: Live **CPU % · RAM** chip (opens Task Manager → System Status), Notification Center + Do Not Disturb, Calendar & Quick Settings, live **Offline** indicator, Dock pin/unpin, mobile/tablet responsive layouts with scrollable Dock, and installable PWA (`public/sw.js`).

### 12 Built-in Apps (`src/apps/`)
1. **Terminal (`Terminal.tsx`, `LinuxConsole.tsx`)**: Alpine Linux 3.25 default with a clean prompt, **clickable AKOS file paths** (`xterm` link provider opening files directly in Editor/Gallery/Explorer), **`⋯` VM Actions menu** (tucked manual sync controls + **Save/Reset OPFS VM State**), 5 schemes, 4 fonts, `Copy`/`Paste`, **Cheat Sheet** with on-demand **Install Dev Kit**, and **`Quick Shell`** (`akos-sh`) with **`Ctrl+R` reverse history search**.
2. **Browser (`WebViewer.tsx`, `browserStore.ts`)**: Pinned multi-tab browser (`Ctrl+T`/`W`/`L`) with **New Tab** start page, editable bookmarks, recent history, smart omnibox (local paths, `localhost`, URLs, web search), PDF/Markdown preview, and **multi-file Live HTML Project Preview** (`Live · N` badge inlining relative CSS/JS/images with live auto-reload on save).
3. **Notes & Code (`Editor.tsx`)**: VS Code–style single-file mode (clean, no sidebar) & folder workspace tree, lazy-loaded **CodeMirror 6**, multi-file tabs, **window `×` unsaved close guard**, integrated bottom **Alpine Terminal** (`Ctrl+\``), `Ctrl+P`, autosave, LCS diff history, **Run in Linux**, **Preview** (AKOS Browser), **Playground**, **Compare**, and standalone HTML export.
4. **Canvas Studio (`Paint.tsx`, `paintTools.ts`)**: 11 tools with halo-outlined custom SVG cursors (Pencil, Brush, Highlighter, Fill Bucket, Eyedropper, Line, Arrow, Rect, Ellipse, Text) + **live pixel-accurate resizable Eraser reticle (`4–120px`, Round/Square)**, offscreen **multi-layer compositing** (`destination-out` alpha erasing, add/duplicate/merge/reorder/rename/opacity), uniform freehand overlay, Undo/Redo, zoom (`25%–400%` + Fit), grid, flip H/V, **unsaved-changes close guard + Save As folder/format modal**, and PNG/JPG export.
5. **File Explorer (`Explorer.tsx`)**: **Starred** & **Recent**, **Preview Pane** (**`Space` Quick Look**), **Content Search (`grep`)**, sorting, multi-select, drag-and-drop, clipboard, undo, `F2` rename, Recycle Bin, **ZIP Archive Viewer**, **URL / GitHub Import**, and Local PC mount.
6. **Web Playground (`Playground.tsx`)**: Sandboxed HTML/CSS/JS live preview with starter templates, console capture, desktop/mobile toggles, **`Copy`**, **`Reset`**, **`Browser`**, and standalone **Export HTML**.
7. **Calculator (`Calculator.tsx`, `calcMath.ts`)**: **`Basic` / `Sci`** mode toggle (`DEG`/`RAD`, `sin`, `cos`, `tan`, `x²`, `x³`, `xʸ`, `√x`, `ln`, `log`, `1/x`, `n!`, `|x|`, `π`, `e`), clickable **History Tape**, and active-window keyboard scoping.
8. **Clock & Timer (`ClockApp.tsx`)**: Live Clock, **Pomodoro** (25/5/15m) with progress bar, Countdown Timer with **1-click presets (`1m`–`30m`)**, and Stopwatch with laps & Web Audio chime.
9. **Gallery & Media (`Gallery.tsx`)**: Thumbnail gallery with zoom, **Rotate 90°**, slideshow, keyboard arrows, **audio playlist queue** (Shuffle/Repeat), **video Picture-in-Picture**, and PDF **Open in Tab**.
10. **App Store & SDK (`AppStore.tsx`)**: Sandboxed iframe plugin SDK (`window.akos` `postMessage` API) + 1-click **Linux (`apk`)** package installer cards.
11. **Task Manager (`TaskManager.tsx`)**: Live **Processes search/filter + sortable columns** (PID, Name, Status, Uptime), real **Main-Thread CPU Load** & **Browser JS Heap**, mounts, and network status.
12. **Settings (`Settings.tsx`)**: Theme Packs, Appearance, Custom Wallpapers, Desktop Widgets, Shortcuts (rebindable Terminal key + JSON export/import), **Storage Analyzer + VM Cache + OPFS Persistent VM State + `.akos` Workspace Export/Import**, Kernel info, **About / Changelog**, and pre-filled **Report Issue**.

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
npm test              # 20 test files, 64 tests
npm run build
npm run test:e2e
```

## Known Limitations
- **Single-threaded v86 guest**: Alpine Linux runs on the browser main thread; heavy `apk` installs feel slower than native hardware.
- **Networking relay required**: Outbound TCP/DNS/TLS uses a WebSocket/Wisp relay (`wisps://wisp.mercurywork.shop/v86/` default, `wss://relay.widgetry.org/`, or [self-hosted](docs/relay.md)). Raw ICMP `ping` is not supported.
- **Explicit OPFS saves**: Save VM State in the Terminal `⋯` menu or Settings → Storage (44 MB compressed) is manual by design to prevent background main-thread stutters.
- **External site framing**: Sites sending `X-Frame-Options: DENY` or `CSP frame-ancestors 'none'` cannot be rendered inside AKOS Browser iframes (use the 1-click **Open** button).
- **Local PC folder mount**: Requires the File System Access API (Chrome/Edge/Chromium over HTTPS or localhost).

## Deployment (Vercel)

[vercel.json](vercel.json) configures `npm run vm:setup && npm run build`, `COOP/COEP` headers (`same-origin` / `credentialless`), `no-cache` for `/sw.js`, and 7-day caching on `/vm/*`. [scripts/setup-vm.mjs](scripts/setup-vm.mjs) includes retries and a jsDelivr fallback mirror for BIOS files, extracts Alpine kernel/initrd with a pure-JS ISO 9660 + Rock Ridge reader, and fetches the optional `vm-state-v1` snapshot (gracefully falling back to cold boot on 404).

## Credits & Licenses

| Project | Role in AKOS | License |
| --- | --- | --- |
| **[Alpine Linux](https://alpinelinux.org/)** (`alpine-virt-3.25.1-x86`) | Guest Linux distribution & `apk` ecosystem | GPLv2 (kernel) & package licenses |
| **[v86](https://github.com/copy/v86)** | x86-to-WebAssembly PC emulator & JIT | BSD-2-Clause |
| **[SeaBIOS / VGABIOS](https://www.seabios.org/)** | Open-source x86 BIOS & VGA BIOS | LGPLv3 |
| **[CodeMirror 6](https://codemirror.net/)** | Code editor, lazy-loaded grammars, search | MIT |
| **[xterm.js](https://xtermjs.org/)** | VT100/ANSI terminal emulator & link provider | MIT |
| **[JSZip](https://stuk.github.io/jszip/)** | Client-side ZIP & `.akos` workspace bundles | MIT / GPLv3 |
| **[Lucide](https://lucide.dev/)** | UI iconography | ISC |
| **[React](https://react.dev/) & [Vite](https://vite.dev/)** | UI framework & build tooling | MIT |
| **[Vitest](https://vitest.dev/) & [Playwright](https://playwright.dev/)** | Unit & E2E testing | MIT / Apache-2.0 |
