import { APP_MANIFESTS } from './appRegistry';
import type { ProcessManager } from './processManager';
import type { AppId, OsSettings, ThemeMode, VfsNode } from './types';
import { formatBytes, normalizePath, VirtualFileSystem } from './vfs';

export interface ShellOutputLine {
  kind: 'text' | 'error' | 'accent' | 'muted' | 'success';
  text: string;
}

export interface ShellContext {
  vfs: VirtualFileSystem;
  procs: ProcessManager;
  getSettings: () => OsSettings;
  updateSettings: (patch: Partial<OsSettings>) => Promise<void>;
  getBootTime: () => number;
  openApp: (appId: AppId, args?: { filePath?: string; cwd?: string }) => void;
  openPath: (path: string) => void;
  killPid: (pid: number) => boolean;
  reboot: () => void;
  cwd: string;
  setCwd: (next: string) => void;
  env: Record<string, string>;
  setEnv: (key: string, val: string) => void;
  history: string[];
  clearScreen: () => void;
  closeTerminal: () => void;
}

const COMMANDS = [
  'help',
  'clear',
  'ls',
  'cd',
  'pwd',
  'cat',
  'echo',
  'touch',
  'mkdir',
  'rm',
  'mv',
  'cp',
  'tree',
  'find',
  'grep',
  'head',
  'tail',
  'wc',
  'stat',
  'ps',
  'kill',
  'uname',
  'whoami',
  'hostname',
  'date',
  'uptime',
  'env',
  'export',
  'history',
  'neofetch',
  'open',
  'calc',
  'sysinfo',
  'lsblk',
  'mount',
  'linux',
  'theme',
  'reboot',
  'exit',
];

function expandTilde(token: string, home: string): string {
  if (token === '~') return home;
  if (token.startsWith('~/')) return home + token.slice(1);
  return token;
}

function tokenize(input: string, env: Record<string, string>): string[] {
  const tokens: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let hasContent = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      hasContent = true;
      escaped = false;
      continue;
    }
    if (ch === '\\' && !inSingle) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      hasContent = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      hasContent = true;
      continue;
    }
    if (!inSingle && !inDouble && (ch === ' ' || ch === '\t')) {
      if (hasContent) {
        tokens.push(current);
        current = '';
        hasContent = false;
      }
      continue;
    }
    if (!inSingle && ch === '$') {
      const rest = input.slice(i + 1);
      const match = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
      if (match) {
        current += env[match[1]] ?? '';
        hasContent = true;
        i += match[1].length;
        continue;
      }
    }
    current += ch;
    hasContent = true;
  }

  if (hasContent) tokens.push(current);
  return tokens;
}

function splitUnquoted(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && !inSingle) {
      escaped = true;
      current += ch;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (!inSingle && !inDouble && ch === delimiter) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current.trim());
  return parts;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function safeEvalArithmetic(expr: string): number {
  const cleaned = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/().%^]+$/.test(cleaned)) {
    throw new Error('Only numbers and + - * / % ^ ( ) are supported');
  }
  const jsExpr = cleaned.replace(/\^/g, '**');
  // Safe because regex strictly allows only numeric literals and arithmetic operators
  const fn = new Function(`"use strict"; return (${jsExpr});`);
  const value = fn() as unknown;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('Result is not a finite number');
  }
  return value;
}

function renderTree(
  vfs: VirtualFileSystem,
  dirPath: string,
  prefix = '',
  depth = 0,
): string[] {
  if (depth > 4) return [];
  const entries = vfs.readdir(dirPath);
  const lines: string[] = [];
  entries.forEach((entry, idx) => {
    const isLast = idx === entries.length - 1;
    const branch = isLast ? '└── ' : '├── ';
    lines.push(`${prefix}${branch}${entry.name}${entry.type === 'directory' ? '/' : ''}`);
    if (entry.type === 'directory') {
      const nextPrefix = prefix + (isLast ? '    ' : '│   ');
      lines.push(...renderTree(vfs, entry.path, nextPrefix, depth + 1));
    }
  });
  return lines;
}

export async function runShellCommand(
  rawInput: string,
  ctx: ShellContext,
): Promise<ShellOutputLine[]> {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  const statements = splitUnquoted(trimmed, ';').filter(Boolean);
  const allOutput: ShellOutputLine[] = [];

  for (const statement of statements) {
    const segments = splitUnquoted(statement, '|').filter(Boolean);
    let pipeInput: string | null = null;
    let lastLines: ShellOutputLine[] = [];

    for (let i = 0; i < segments.length; i++) {
      let segment = segments[i];
      let redirectPath: string | null = null;
      let appendMode = false;

      // Detect unquoted >> or >
      let inS = false;
      let inD = false;
      for (let j = 0; j < segment.length; j++) {
        const ch = segment[j];
        if (ch === "'" && !inD) inS = !inS;
        else if (ch === '"' && !inS) inD = !inD;
        else if (!inS && !inD && ch === '>') {
          appendMode = segment[j + 1] === '>';
          redirectPath = segment.slice(j + (appendMode ? 2 : 1)).trim();
          segment = segment.slice(0, j).trim();
          break;
        }
      }

      lastLines = await executeSingleCommand(segment, pipeInput, ctx);

      if (redirectPath) {
        const home = ctx.env.HOME ?? '/home/user';
        const resolved = normalizePath(expandTilde(redirectPath, home), ctx.cwd);
        const text = lastLines.map((l) => l.text).join('\n') + (lastLines.length ? '\n' : '');
        if (appendMode) {
          await ctx.vfs.appendFile(resolved, text, ctx.cwd);
        } else {
          await ctx.vfs.writeFile(resolved, text, { cwd: ctx.cwd });
        }
        lastLines = [];
      }

      if (i < segments.length - 1) {
        pipeInput = lastLines.map((l) => l.text).join('\n');
      }
    }

    allOutput.push(...lastLines);
  }

  return allOutput;
}

async function executeSingleCommand(
  segment: string,
  stdin: string | null,
  ctx: ShellContext,
): Promise<ShellOutputLine[]> {
  const tokens = tokenize(segment, ctx.env);
  if (tokens.length === 0) return [];
  const cmd = tokens[0];
  const args = tokens.slice(1);
  const home = ctx.env.HOME ?? '/home/user';
  const resolveArg = (p: string) => normalizePath(expandTilde(p, home), ctx.cwd);

  const out = (text: string, kind: ShellOutputLine['kind'] = 'text'): ShellOutputLine[] =>
    text.split('\n').map((line) => ({ kind, text: line }));

  try {
    switch (cmd) {
      case 'help':
        return [
          { kind: 'accent', text: 'AKOS Shell v0.1.0 — Built-in Commands' },
          { kind: 'muted', text: 'Supports pipes (|), redirects (> >>), chaining (;), $VARS, ~, Tab complete' },
          { kind: 'text', text: '' },
          { kind: 'text', text: 'Files:    ls [-la]  cd  pwd  cat  echo  touch  mkdir [-p]  rm [-r]  mv  cp [-r]' },
          { kind: 'text', text: 'Search:   tree  find  grep [-in]  head [-n]  tail [-n]  wc [-lwc]  stat' },
          { kind: 'text', text: 'System:   ps  kill <pid>  uname [-a]  whoami  hostname  date  uptime  sysinfo' },
          { kind: 'text', text: 'Storage:  lsblk  mount  linux  env  export K=V  history  theme <dark|light>' },
          { kind: 'text', text: 'Desktop:  open <file|app>  calc <expr>  neofetch  clear  reboot  exit' },
        ];

      case 'clear':
        ctx.clearScreen();
        return [];

      case 'pwd':
        return out(ctx.cwd);

      case 'whoami':
        return out(ctx.getSettings().username);

      case 'hostname':
        return out(ctx.getSettings().hostname);

      case 'date':
        return out(new Date().toString());

      case 'uptime': {
        const up = formatDuration(Date.now() - ctx.getBootTime());
        const procCount = ctx.procs.list().length;
        return out(`up ${up}, ${procCount} processes active, load avg: 0.18, 0.14, 0.09`);
      }

      case 'uname':
        if (args.includes('-a')) {
          return out(
            `AKOS ${ctx.getSettings().hostname} 0.1.0-web #1 Browser-Microkernel web-x86_64 AKOS`,
          );
        }
        return out('AKOS');

      case 'echo':
        return out(args.join(' '));

      case 'cd': {
        const target = args[0] ? resolveArg(args[0]) : home;
        const stat = ctx.vfs.stat(target);
        if (!stat) return out(`cd: no such directory: ${args[0] ?? home}`, 'error');
        if (stat.type !== 'directory') return out(`cd: not a directory: ${args[0]}`, 'error');
        ctx.setCwd(stat.path);
        return [];
      }

      case 'ls': {
        const flags = new Set<string>();
        const paths: string[] = [];
        for (const a of args) {
          if (a.startsWith('-') && a.length > 1) {
            for (const ch of a.slice(1)) flags.add(ch);
          } else {
            paths.push(a);
          }
        }
        const long = flags.has('l');
        const target = paths[0] ? resolveArg(paths[0]) : ctx.cwd;
        const stat = ctx.vfs.stat(target);
        if (!stat) return out(`ls: cannot access '${target}': No such file or directory`, 'error');
        const entries: VfsNode[] = stat.type === 'directory' ? ctx.vfs.readdir(target) : [stat];
        if (entries.length === 0) return out('(empty directory)', 'muted');
        if (!long) {
          return [
            {
              kind: 'text',
              text: entries
                .map((e) => (e.type === 'directory' ? `${e.name}/` : e.name))
                .join('  '),
            },
          ];
        }
        return entries.map((e) => {
          const dt = new Date(e.updatedAt);
          const dateStr = dt.toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
          const timeStr = dt.toLocaleTimeString('en-US', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
          });
          const sizeStr = e.type === 'directory' ? '-' : formatBytes(e.size);
          return {
            kind: e.type === 'directory' ? 'accent' : 'text',
            text: `${e.mode}  ${ctx.getSettings().username.padEnd(6)} ${sizeStr.padStart(8)}  ${dateStr} ${timeStr}  ${e.name}${e.type === 'directory' ? '/' : ''}`,
          };
        });
      }

      case 'cat': {
        if (args.length === 0 && stdin !== null) return out(stdin);
        if (args.length === 0) return out('cat: missing file operand', 'error');
        const lines: ShellOutputLine[] = [];
        for (const a of args) {
          const content = ctx.vfs.readFile(resolveArg(a), ctx.cwd);
          const cleaned = content.endsWith('\n') ? content.slice(0, -1) : content;
          if (cleaned.startsWith('data:image/')) {
            lines.push({ kind: 'muted', text: `[binary image data: ${formatBytes(content.length)} — use 'open ${a}' to view]` });
          } else {
            lines.push(...out(cleaned));
          }
        }
        return lines;
      }

      case 'touch': {
        if (args.length === 0) return out('touch: missing file operand', 'error');
        for (const a of args) {
          const target = resolveArg(a);
          if (!ctx.vfs.exists(target)) {
            await ctx.vfs.writeFile(target, '');
          }
        }
        return [];
      }

      case 'mkdir': {
        const recursive = args.includes('-p');
        const dirs = args.filter((a) => !a.startsWith('-'));
        if (dirs.length === 0) return out('mkdir: missing operand', 'error');
        for (const d of dirs) {
          await ctx.vfs.mkdir(resolveArg(d), recursive);
        }
        return [];
      }

      case 'rm': {
        const recursive = args.some((a) => a.startsWith('-') && a.includes('r'));
        const targets = args.filter((a) => !a.startsWith('-'));
        if (targets.length === 0) return out('rm: missing operand', 'error');
        for (const t of targets) {
          await ctx.vfs.delete(resolveArg(t), recursive);
        }
        return [];
      }

      case 'mv': {
        if (args.length < 2) return out('mv: usage: mv <source> <dest>', 'error');
        await ctx.vfs.rename(resolveArg(args[0]), resolveArg(args[1]));
        return [];
      }

      case 'cp': {
        const positional = args.filter((a) => !a.startsWith('-'));
        if (positional.length < 2) return out('cp: usage: cp <source> <dest>', 'error');
        await ctx.vfs.copy(resolveArg(positional[0]), resolveArg(positional[1]));
        return [];
      }

      case 'tree': {
        const target = args[0] ? resolveArg(args[0]) : ctx.cwd;
        const stat = ctx.vfs.stat(target);
        if (!stat || stat.type !== 'directory') {
          return out(`tree: '${target}': Not a directory`, 'error');
        }
        return [{ kind: 'accent', text: target }, ...renderTree(ctx.vfs, target).map((t) => ({ kind: 'text' as const, text: t }))];
      }

      case 'find': {
        const start = args[0] && !args[0].startsWith('-') ? resolveArg(args[0]) : ctx.cwd;
        const nameIdx = args.indexOf('-name');
        const pattern = nameIdx >= 0 ? (args[nameIdx + 1] ?? '').replace(/\*/g, '').toLowerCase() : '';
        const nodes = ctx.vfs.walk(start).filter((n) => !pattern || n.name.toLowerCase().includes(pattern));
        return nodes.map((n) => ({ kind: n.type === 'directory' ? 'accent' : 'text', text: n.path }));
      }

      case 'grep': {
        let ignoreCase = false;
        let showNum = false;
        const rest: string[] = [];
        for (const a of args) {
          if (a.startsWith('-') && a.length > 1) {
            if (a.includes('i')) ignoreCase = true;
            if (a.includes('n')) showNum = true;
          } else {
            rest.push(a);
          }
        }
        const pattern = rest[0];
        if (!pattern) return out('grep: missing pattern', 'error');
        const matcher = ignoreCase ? pattern.toLowerCase() : pattern;
        const content =
          rest.length > 1
            ? ctx.vfs.readFile(resolveArg(rest[1]))
            : stdin ?? '';
        const matches: ShellOutputLine[] = [];
        content.split('\n').forEach((line, idx) => {
          const haystack = ignoreCase ? line.toLowerCase() : line;
          if (haystack.includes(matcher)) {
            matches.push({ kind: 'text', text: showNum ? `${idx + 1}: ${line}` : line });
          }
        });
        return matches.length ? matches : [];
      }

      case 'head': {
        let n = 10;
        const positional: string[] = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-n' && args[i + 1]) {
            n = Number.parseInt(args[++i], 10) || 10;
          } else {
            positional.push(args[i]);
          }
        }
        const text = positional[0] ? ctx.vfs.readFile(resolveArg(positional[0])) : stdin ?? '';
        return out(text.split('\n').slice(0, n).join('\n'));
      }

      case 'tail': {
        let n = 10;
        const positional: string[] = [];
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-n' && args[i + 1]) {
            n = Number.parseInt(args[++i], 10) || 10;
          } else {
            positional.push(args[i]);
          }
        }
        const lines = (positional[0] ? ctx.vfs.readFile(resolveArg(positional[0])) : stdin ?? '').split('\n');
        return out(lines.slice(-n).join('\n'));
      }

      case 'wc': {
        const positional = args.filter((a) => !a.startsWith('-'));
        const text = positional[0] ? ctx.vfs.readFile(resolveArg(positional[0])) : stdin ?? '';
        const lineCount = text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
        const wordCount = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
        const byteCount = new TextEncoder().encode(text).byteLength;
        if (args.includes('-l')) return out(String(lineCount));
        if (args.includes('-w')) return out(String(wordCount));
        if (args.includes('-c')) return out(String(byteCount));
        return out(`${String(lineCount).padStart(5)} ${String(wordCount).padStart(6)} ${String(byteCount).padStart(7)}${positional[0] ? ` ${positional[0]}` : ''}`);
      }

      case 'stat': {
        if (!args[0]) return out('stat: missing operand', 'error');
        const node = ctx.vfs.stat(resolveArg(args[0]));
        if (!node) return out(`stat: cannot stat '${args[0]}': No such file or directory`, 'error');
        return [
          { kind: 'accent', text: `  File: ${node.path}` },
          { kind: 'text', text: `  Type: ${node.type} (${node.mimeType})` },
          { kind: 'text', text: `  Size: ${node.size} bytes (${formatBytes(node.size)})` },
          { kind: 'text', text: `  Mode: ${node.mode}` },
          { kind: 'text', text: `Modify: ${new Date(node.updatedAt).toISOString()}` },
        ];
      }

      case 'ps': {
        const procs = ctx.procs.list();
        const header = '  PID  USER     STAT   TYPE    UPTIME   COMMAND';
        return [
          { kind: 'accent', text: header },
          ...procs.map((p) => {
            const kind = p.system ? 'kernel' : p.appId === 'linux' ? 'vm' : 'app';
            const up = formatDuration(Date.now() - p.startedAt);
            return {
              kind: 'text' as const,
              text: `${String(p.pid).padStart(5)}  ${p.user.padEnd(7)}  ${p.status.slice(0, 4).toUpperCase().padEnd(5)}  ${kind.padEnd(6)}  ${up.padEnd(7)}  ${p.command}`,
            };
          }),
        ];
      }

      case 'kill': {
        const pid = Number.parseInt(args[0] ?? '', 10);
        if (!Number.isFinite(pid)) return out('kill: usage: kill <pid>', 'error');
        const ok = ctx.killPid(pid);
        return ok
          ? out(`Terminated PID ${pid}`, 'success')
          : out(`kill: cannot terminate PID ${pid} (not found or protected kernel process)`, 'error');
      }

      case 'env':
        return Object.entries(ctx.env).map(([k, v]) => ({ kind: 'text', text: `${k}=${v}` }));

      case 'export': {
        if (!args[0] || !args[0].includes('=')) {
          return out('export: usage: export KEY=VALUE', 'error');
        }
        const eq = args[0].indexOf('=');
        const key = args[0].slice(0, eq).trim();
        const val = args[0].slice(eq + 1);
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
          return out(`export: invalid identifier: ${key}`, 'error');
        }
        ctx.setEnv(key, val);
        return [];
      }

      case 'history':
        return ctx.history.map((h, i) => ({
          kind: 'muted',
          text: `${String(i + 1).padStart(4)}  ${h}`,
        }));

      case 'open': {
        if (!args[0]) return out('open: usage: open <file|dir|app>', 'error');
        const maybeApp = APP_MANIFESTS.find(
          (m) => m.id === args[0].toLowerCase() || m.shortName.toLowerCase() === args[0].toLowerCase(),
        );
        if (maybeApp) {
          ctx.openApp(maybeApp.id);
          return out(`Launched ${maybeApp.name}`, 'success');
        }
        const resolved = resolveArg(args[0]);
        if (!ctx.vfs.exists(resolved)) {
          return out(`open: '${resolved}': not found`, 'error');
        }
        ctx.openPath(resolved);
        return out(`Opened ${resolved}`, 'success');
      }

      case 'calc': {
        if (args.length === 0) return out('calc: usage: calc <expression>', 'error');
        const result = safeEvalArithmetic(args.join(' '));
        return out(String(result), 'accent');
      }

      case 'theme': {
        const mode = args[0]?.toLowerCase();
        if (mode !== 'dark' && mode !== 'light') {
          return out(`Current theme: ${ctx.getSettings().theme}  (usage: theme <dark|light>)`);
        }
        await ctx.updateSettings({ theme: mode as ThemeMode });
        return out(`Theme switched to ${mode}`, 'success');
      }

      case 'lsblk':
      case 'mount': {
        return [
          { kind: 'accent', text: 'MOUNT        TYPE         STATUS    SOURCE' },
          ...ctx.vfs.getMounts().map((m) => ({
            kind: m.status === 'mounted' ? ('text' as const) : ('muted' as const),
            text: `${m.mountPoint.padEnd(12)} ${m.fsType.padEnd(12)} ${m.status.padEnd(9)} ${m.source}`,
          })),
        ];
      }

      case 'linux':
        return [
          { kind: 'accent', text: 'AKOS Linux Subsystem (v86 / WASM)' },
          { kind: 'text', text: 'Guest OS:     Alpine Linux 3.25 (apk, python3, git, gcc via apk add)' },
          { kind: 'text', text: 'Networking:   VirtIO NIC (Wisp / WS relay / browser fetch / offline)' },
          { kind: 'text', text: `SharedArray:  ${typeof SharedArrayBuffer !== 'undefined' ? 'Available (COOP/COEP active)' : 'Unavailable (check headers)'}` },
          { kind: 'text', text: 'Mount Point:  /mnt/linux <-> ~/ & /mnt/home/user (live two-way 9p-v86)' },
          { kind: 'muted', text: 'Tip: Switch to the "Alpine Linux" tab in Terminal and click "Boot Alpine 3.25".' },
        ];

      case 'sysinfo':
      case 'neofetch': {
        const settings = ctx.getSettings();
        const usage = ctx.vfs.getUsage();
        const totals = ctx.procs.getTotals();
        const up = formatDuration(Date.now() - ctx.getBootTime());
        const logo = [
          '       /\\       ',
          '      /  \\      ',
          '     / /\\ \\     ',
          '    / ____ \\    ',
          '   /_/    \\_\\   ',
          '   A  K  O  S   ',
          '                ',
        ];
        const info = [
          `${settings.username}@${settings.hostname}`,
          '─────────────────────────',
          `OS:      AKOS 0.1.0 (Browser Microkernel)`,
          `Kernel:  web-x86_64 · IndexedDB VFS`,
          `Shell:   akos-sh 0.1.0`,
          `Uptime:  ${up}`,
          `Procs:   ${totals.count} active (${totals.runningCount} running${totals.allocatedVmRamMb > 0 ? `, ${totals.allocatedVmRamMb} MB VM RAM` : ''})`,
          `Storage: ${formatBytes(usage.totalBytes)} (${usage.fileCount} files, ${usage.dirCount} dirs)`,
          `Theme:   ${settings.theme} / ${settings.accent}`,
          `COI:     ${typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated ? 'isolated (SharedArrayBuffer OK)' : 'not isolated'}`,
        ];
        return info.map((line, i) => ({
          kind: i === 0 ? 'accent' : 'text',
          text: `${logo[i] ?? '                '}  ${line}`,
        }));
      }

      case 'reboot':
        ctx.reboot();
        return out('Rebooting AKOS...', 'accent');

      case 'exit':
        ctx.closeTerminal();
        return [];

      default:
        return out(`akos-sh: command not found: ${cmd} (type 'help' for commands)`, 'error');
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return out(`${cmd}: ${msg}`, 'error');
  }
}

export function tabComplete(
  input: string,
  cwd: string,
  vfs: VirtualFileSystem,
  home: string,
): string[] {
  const parts = input.split(/\s+/);
  if (parts.length <= 1 && !input.endsWith(' ')) {
    const prefix = parts[0] ?? '';
    return COMMANDS.filter((c) => c.startsWith(prefix)).sort();
  }

  const last = input.endsWith(' ') ? '' : parts[parts.length - 1];
  const expanded = expandTilde(last, home);
  const slashIdx = expanded.lastIndexOf('/');
  const dirPart =
    slashIdx === -1 ? cwd : expanded.slice(0, slashIdx) || '/';
  const namePrefix = slashIdx === -1 ? expanded : expanded.slice(slashIdx + 1);

  try {
    const entries = vfs.readdir(normalizePath(dirPart, cwd));
    return entries
      .filter((e) => e.name.toLowerCase().startsWith(namePrefix.toLowerCase()))
      .map((e) => {
        const displayDir = last.includes('/') ? last.slice(0, last.lastIndexOf('/') + 1) : '';
        return `${displayDir}${e.name}${e.type === 'directory' ? '/' : ''}`;
      });
  } catch {
    return [];
  }
}
