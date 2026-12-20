# AKOS

A browser-based operating system built with React, TypeScript, and Vite using a **hybrid microkernel architecture**: an instant-booting native web desktop backed by a persistent IndexedDB virtual filesystem, plus a reserved `v86` / `9p` mount slot (`/mnt/linux`) for booting real Alpine Linux via WebAssembly in Phase 3.

## What's Built

### Kernel & Subsystems (`src/kernel/`)
- **Persistent VFS (`vfs.ts`)**: POSIX-style virtual filesystem persisted in IndexedDB (`akos_vfs_v1`) with in-memory fallback, mount table (`/`, `/sys`, `/mnt/linux`), recursive copy/move/delete, search, and JSON backup export/restore.
- **Process Manager (`processManager.ts`)**: PID allocator, system daemons (`akos-init`, `akos-vfsd`, `akos-wm`, `akos-ipcd`), live telemetry, and process termination tied to open windows.
- **Typed Event Bus (`eventBus.ts`)**: IPC pub/sub bus syncing VFS changes, processes, settings, and toast notifications across apps.
- **AKOS Shell (`shell.ts`)**: Interactive command interpreter supporting pipes (`|`), redirects (`>`, `>>`), chaining (`;`), `$VARS`, `~`, tab completion, history, and commands including `ls`, `cd`, `cat`, `echo`, `touch`, `mkdir`, `rm`, `mv`, `cp`, `tree`, `find`, `grep`, `head`, `tail`, `wc`, `stat`, `ps`, `kill`, `neofetch`, `open`, `calc`, `mount`, `linux`, `theme`, and `reboot`.

### Desktop Shell (`src/components/`)
- **Desktop Shell**: Boot splash (~18s warm-up while Linux boots in the background), freely draggable persistent desktop icons (`Auto-Arrange Icons` on right-click), marquee selection, binary-safe host drag-and-drop import, right-click `Download to PC`, top bar, floating dock, Spotlight launcher, and toast notifications.

### Built-in Apps (`src/apps/`)
- **File Explorer**: Sidebar places, breadcrumbs, grid/list views, multi-select (`Ctrl`/`Shift`+Click, `Ctrl+A`), internal drag-and-drop (including Desktop ↔ Explorer), clipboard (`Ctrl+C`/`X`/`V`), Recycle Bin (`~/.trash` with Restore/Empty), binary-safe import, per-file download, folder **Download as ZIP** (`jszip`), and context menus.
- **Terminal**: Interactive `akos-sh` tab plus **Linux VM (v86)** (Alpine 3.25 + Buildroot 6.8 with live two-way sync).
- **Notes & Code**: **CodeMirror 6** editor with syntax highlighting, multi-file tabs, Find/Replace (`Ctrl+F`), `Ctrl+S` save to VFS, live Markdown preview, and **Run in Linux** for `.py`/`.sh`/`.c`/`.js` files.
- **Web Playground**: Sandboxed HTML/CSS/JS live preview wired to `/home/user/Documents/projects/` with console capture and desktop/mobile toggles.
- **Canvas Studio**: Drawing tools, shapes, undo stack, image editor, and PNG save straight into `/home/user/Pictures/`.
- **Gallery & Media**: Thumbnail gallery with lightbox zoom/slideshow for images plus audio/video playback.
- **App Store & SDK**: Install, create, export, and launch custom sandboxed iframe plugins communicating with AKOS (`vfs:read`, `vfs:write`, `notify`, `window`) over `postMessage`.
- **Calculator**: Standard calculator with keyboard shortcuts and history tape.
- **Task Manager**: Real process list with End Task, live SVG performance sparklines, and mount table.
- **Settings**: Dark/Light mode, 6 accents, 6 wallpapers, glass blur, dock scale, session restore toggle, auto-boot Linux toggle, identity editor, JSON VFS backup/restore, factory reset, and reboot.

## Keyboard Shortcuts
| Shortcut | Action |
| --- | --- |
| `Ctrl+K` / `Alt+Space` | Open Launcher |
| `Ctrl+Alt+T` | Open Terminal |
| `Alt+Tab` | Cycle focused windows |
| `Ctrl+S` | Save active file in Notes & Code |

## Development

```bash
npm install
npm run dev
```

Production build and typecheck:

```bash
npm run typecheck
npm run build
```

## Real Linux Subsystem (`v86` + Alpine Linux 3.25 + Buildroot 6.8)

AKOS boots **Alpine Linux 3.25** (default, with `apk` package manager and VirtIO `net_device` networking via Wisp/WS/fetch relay for `apk add python3 git gcc`) or **Buildroot Linux 6.8** (fast minimal fallback) inside the **Terminal → Linux VM (v86)** tab via `v86` (lazy-loaded x86-to-WASM JIT) and `@xterm/xterm`, with **live two-way 9P sync** across all of `/home/user` (`Desktop`, `Documents`, `Downloads`, and binary-decoded `Pictures`), auto-linked under `~/` and entered on boot at `/mnt/home/user`.

Fetch/copy the local runtime binaries (`public/vm/`, gitignored):

```bash
npm run vm:setup
```

> **Networking note:** Browsers cannot open raw TCP/UDP/ICMP sockets directly, so `apk add` / `curl` / `git clone` require a relay backend (`wisps://wisp.mercurywork.shop/v86/` by default, `wss://relay.widgetry.org/`, or a self-hosted local relay). Public relays can be rate-limited or offline; raw external ICMP `ping` is generally blocked by browser relays.

Vite dev & preview servers send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` so `SharedArrayBuffer` is enabled automatically.
