# AKOS

A browser-based operating system built with React, TypeScript, and Vite using a **hybrid microkernel architecture**: an instant-booting native web desktop backed by a persistent IndexedDB virtual filesystem, plus a reserved `v86` / `9p` mount slot (`/mnt/linux`) for booting real Alpine Linux via WebAssembly in Phase 3.

## What's Built

### Kernel & Subsystems (`src/kernel/`)
- **Persistent VFS (`vfs.ts`)**: POSIX-style virtual filesystem persisted in IndexedDB (`akos_vfs_v1`) with in-memory fallback, mount table (`/`, `/sys`, `/mnt/linux`), recursive copy/move/delete, search, and JSON backup export/restore.
- **Process Manager (`processManager.ts`)**: PID allocator, system daemons (`akos-init`, `akos-vfsd`, `akos-wm`, `akos-ipcd`), live telemetry, and process termination tied to open windows.
- **Typed Event Bus (`eventBus.ts`)**: IPC pub/sub bus syncing VFS changes, processes, settings, and toast notifications across apps.
- **AKOS Shell (`shell.ts`)**: Interactive command interpreter supporting pipes (`|`), redirects (`>`, `>>`), chaining (`;`), `$VARS`, `~`, tab completion, history, and commands including `ls`, `cd`, `cat`, `echo`, `touch`, `mkdir`, `rm`, `mv`, `cp`, `tree`, `find`, `grep`, `head`, `tail`, `wc`, `stat`, `ps`, `kill`, `neofetch`, `open`, `calc`, `mount`, `linux`, `theme`, and `reboot`.

### Desktop Shell (`src/components/`)
- Boot splash with live kernel init logs (click or `Esc` to skip)
- Draggable, 8-way resizable, edge-snappable window manager (`left` / `right` / `top` maximize)
- Top status bar, floating dock, Spotlight-style Launcher, context menus, desktop marquee selection, host file drag-and-drop import, and toast notifications

### Built-in Apps (`src/apps/`)
- **File Explorer**: Sidebar places, breadcrumbs, grid/list views, inline rename, filter, context menus, and drag-and-drop import from your PC.
- **Terminal**: Interactive `akos-sh` tab plus a `Linux VM (v86)` Phase 3 readiness tab.
- **Notes & Code**: Editor with line numbers, `Ctrl+S` save to VFS, live Markdown preview, and export to PC.
- **Canvas Studio**: Drawing tools, shapes, undo stack, image viewer, and PNG save straight into `/home/user/Pictures/`.
- **Calculator**: Standard calculator with keyboard shortcuts and history tape.
- **Task Manager**: Real process list with End Task, live SVG performance sparklines, and mount table.
- **Settings**: Dark/Light mode, 6 accents, 6 wallpapers, glass blur, dock scale, identity editor, JSON VFS backup/restore, factory reset, and reboot.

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

Vite dev & preview servers are pre-configured with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` so `SharedArrayBuffer` is ready when integrating the `v86` Alpine Linux subsystem.

## Phase 3: Adding Real Linux (`v86`)
1. Install `v86` and place an Alpine Linux kernel/initramfs (and optional boot snapshot) in `public/vm/` (ignored by git via `.gitignore`).
2. Mount AKOS's VFS over `9p` at `/mnt/linux`.
3. Connect the `v86` serial console stream into the `Linux VM (v86)` tab in `src/apps/Terminal.tsx`.
