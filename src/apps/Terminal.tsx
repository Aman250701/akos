import { Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowRight,
  ClipboardPaste,
  Copy,
  Cpu,
  Plus,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type { LinuxConsoleActions } from '../components/LinuxConsole';
import {
  TERMINAL_FONTS,
  TERMINAL_SCHEMES,
  resolveTerminalFont,
  resolveTerminalTheme,
  type TerminalFontId,
  type TerminalSchemeId,
} from '../components/terminalThemes';
import { kernel } from '../kernel/kernel';
import { shouldDelegateToLinux } from '../kernel/linuxCommands';
import { runShellCommand, tabComplete, type ShellOutputLine } from '../kernel/shell';
import type { WindowState } from '../kernel/types';

const LinuxConsole = lazy(() =>
  import('../components/LinuxConsole').then((m) => ({ default: m.LinuxConsole })),
);

const HISTORY_PATH = '/etc/akos/shell-history.json';
const FONT_SIZE_KEY = 'akos_term_font_size';
const FONT_FAMILY_KEY = 'akos_term_font_family';
const SCHEME_KEY = 'akos_term_scheme';
const MAX_HISTORY = 200;

interface TerminalProps {
  win: WindowState;
}

interface Entry {
  id: number;
  prompt?: string;
  command?: string;
  lines: ShellOutputLine[];
  linuxHandoff?: string;
}

interface ShellSession {
  id: string;
  label: string;
  cwd: string;
  env: Record<string, string>;
  input: string;
  histCursor: number;
  entries: Entry[];
}

function makeWelcomeEntries(): Entry[] {
  return [
    {
      id: 0,
      lines: [
        { kind: 'accent', text: 'Quick Shell (akos-sh) — Simulated Browser VFS Shell' },
        {
          kind: 'muted',
          text: "Fast file & window commands. Switch to 'Alpine Linux' tab for real apk / git / python3 / gcc.",
        },
        { kind: 'text', text: '' },
      ],
    },
  ];
}

function loadFontSize(): number {
  try {
    const raw = Number(window.localStorage.getItem(FONT_SIZE_KEY));
    if (Number.isFinite(raw) && raw >= 10 && raw <= 18) return raw;
  } catch {
    // Ignore storage errors
  }
  return 12.5;
}

function loadFontFamily(): TerminalFontId {
  try {
    const raw = window.localStorage.getItem(FONT_FAMILY_KEY) as TerminalFontId | null;
    if (raw && TERMINAL_FONTS.some((f) => f.id === raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return 'cascadia';
}

function loadScheme(): TerminalSchemeId {
  try {
    const raw = window.localStorage.getItem(SCHEME_KEY) as TerminalSchemeId | null;
    if (raw && TERMINAL_SCHEMES.some((s) => s.id === raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return 'auto';
}

function loadShellHistory(): string[] {
  try {
    if (!kernel.vfs.exists(HISTORY_PATH)) return [];
    const parsed = JSON.parse(kernel.vfs.readFile(HISTORY_PATH)) as string[];
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string').slice(-MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

export function Terminal({ win }: TerminalProps) {
  const settings = kernel.getSnapshot().settings;
  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );
  const home = '/home/user';
  const sessionSeqRef = useRef(2);
  const entryIdRef = useRef(1);

  const createSession = (num: number, initialCwd: string): ShellSession => ({
    id: `sh-${num}-${Date.now()}`,
    label: `Shell ${num}`,
    cwd: initialCwd,
    env: {
      USER: settings.username,
      HOME: home,
      SHELL: '/bin/akos-sh',
      TERM: 'akos-256color',
      HOST: settings.hostname,
    },
    input: '',
    histCursor: -1,
    entries: makeWelcomeEntries(),
  });

  const [sessions, setSessions] = useState<ShellSession[]>(() => [
    createSession(1, win.launchArgs?.cwd ?? home),
  ]);
  const [activeMode, setActiveMode] = useState<'shell' | 'linux'>(win.launchArgs?.tab ?? 'linux');
  const [quickShellOpen, setQuickShellOpen] = useState<boolean>(win.launchArgs?.tab === 'shell');
  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0].id);
  const [fontSize, setFontSize] = useState<number>(() => loadFontSize());
  const [fontFamily, setFontFamily] = useState<TerminalFontId>(() => loadFontFamily());
  const [colorScheme, setColorScheme] = useState<TerminalSchemeId>(() => loadScheme());
  const [history, setHistory] = useState<string[]>(() => loadShellHistory());
  const [reverseSearch, setReverseSearch] = useState<string | null>(null);
  const [reverseMatchIdx, setReverseMatchIdx] = useState(0);

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const linuxActionsRef = useRef<LinuxConsoleActions | null>(null);
  const lastCwdRef = useRef<string | undefined>(undefined);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];

  const updateSession = (id: string, updater: (s: ShellSession) => ShellSession) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  };

  useEffect(() => {
    if (win.launchArgs?.tab) {
      setActiveMode(win.launchArgs.tab);
      if (win.launchArgs.tab === 'shell') {
        setQuickShellOpen(true);
      }
    }
  }, [win.launchArgs?.tab]);

  // Forward Explorer/Desktop "Open in Terminal" cwd into Alpine Linux cleanly
  useEffect(() => {
    const cwd = win.launchArgs?.cwd;
    if (!cwd || win.launchArgs?.tab === 'shell' || lastCwdRef.current === cwd) return;
    lastCwdRef.current = cwd;
    if (cwd.startsWith('/home/user')) {
      kernel.linux.changeDirectory(cwd);
    }
  }, [win.launchArgs?.cwd, win.launchArgs?.tab]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [activeSession.entries, activeSessionId]);

  const changeFontSize = (delta: number) => {
    setFontSize((prev) => {
      const next = Math.max(10, Math.min(18, prev + delta));
      try {
        window.localStorage.setItem(FONT_SIZE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const changeFontFamily = (next: TerminalFontId) => {
    setFontFamily(next);
    try {
      window.localStorage.setItem(FONT_FAMILY_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const changeScheme = (next: TerminalSchemeId) => {
    setColorScheme(next);
    try {
      window.localStorage.setItem(SCHEME_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    const onSchemeSync = (e: Event) => {
      const next = (e as CustomEvent<TerminalSchemeId>).detail;
      if (next && TERMINAL_SCHEMES.some((s) => s.id === next)) {
        setColorScheme(next);
      }
    };
    window.addEventListener('akos:terminal-scheme', onSchemeSync);
    return () => window.removeEventListener('akos:terminal-scheme', onSchemeSync);
  }, []);

  const openQuickShell = () => {
    setQuickShellOpen(true);
    setActiveMode('shell');
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  const addShellSession = () => {
    const num = sessionSeqRef.current++;
    const next = createSession(num, activeSession.cwd);
    setSessions((prev) => [...prev, next]);
    setActiveSessionId(next.id);
    setQuickShellOpen(true);
    setActiveMode('shell');
    setReverseSearch(null);
  };

  const closeShellSession = (id: string) => {
    if (sessions.length <= 1) {
      setQuickShellOpen(false);
      setActiveMode('linux');
      return;
    }
    setSessions((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((s) => s.id !== id);
      if (activeSessionId === id) {
        setActiveSessionId(next[next.length - 1].id);
      }
      return next;
    });
  };

  const reverseMatches = useMemo(() => {
    if (reverseSearch === null) return [];
    const q = reverseSearch.toLowerCase();
    const seen = new Set<string>();
    const out: string[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const item = history[i];
      if (!seen.has(item) && (!q || item.toLowerCase().includes(q))) {
        seen.add(item);
        out.push(item);
      }
    }
    return out;
  }, [history, reverseSearch]);

  const activeReverseMatch = reverseMatches[reverseMatchIdx] ?? '';

  const persistHistory = (next: string[]) => {
    const trimmed = next.slice(-MAX_HISTORY);
    void kernel.vfs.writeFile(HISTORY_PATH, JSON.stringify(trimmed), { silent: true });
  };

  const displayCwd = activeSession.cwd.startsWith(home)
    ? '~' + activeSession.cwd.slice(home.length)
    : activeSession.cwd;
  const promptLabel = `${settings.username}@${settings.hostname}:${displayCwd}$`;

  const submitCommand = async (raw: string) => {
    const sid = activeSession.id;
    const trimmed = raw.trim();
    const nextHist = trimmed ? [...history, trimmed].slice(-MAX_HISTORY) : history;
    if (trimmed) {
      setHistory(nextHist);
      persistHistory(nextHist);
    }
    setReverseSearch(null);
    updateSession(sid, (s) => ({ ...s, input: '', histCursor: -1 }));

    let cleared = false;
    const output = await runShellCommand(raw, {
      vfs: kernel.vfs,
      procs: kernel.procs,
      getSettings: () => kernel.getSnapshot().settings,
      updateSettings: kernel.updateSettings,
      getBootTime: () => kernel.getSnapshot().bootTime,
      openApp: (id, args) => kernel.openApp(id, args),
      openPath: (path) => kernel.openPath(path),
      killPid: (pid) => kernel.killPid(pid),
      reboot: () => kernel.replayBoot(),
      cwd: activeSession.cwd,
      setCwd: (next) => updateSession(sid, (s) => ({ ...s, cwd: next })),
      env: activeSession.env,
      setEnv: (k, v) => updateSession(sid, (s) => ({ ...s, env: { ...s.env, [k]: v } })),
      history: nextHist,
      clearScreen: () => {
        cleared = true;
        updateSession(sid, (s) => ({ ...s, entries: [] }));
      },
      closeTerminal: () => kernel.closeWindow(win.id),
    });

    if (cleared) return;

    const linuxHandoff =
      trimmed && shouldDelegateToLinux(trimmed) && output.some((l) => l.kind === 'error')
        ? trimmed
        : undefined;

    updateSession(sid, (s) => ({
      ...s,
      entries: [
        ...s.entries,
        {
          id: entryIdRef.current++,
          prompt: promptLabel,
          command: raw,
          lines: output,
          linuxHandoff,
        },
      ],
    }));
  };

  const copySelectionOrLast = async () => {
    try {
      const sel = window.getSelection()?.toString();
      if (sel) {
        await navigator.clipboard.writeText(sel);
        kernel.notify('Copied selection', 'Copied terminal text to clipboard.', 'success', 'terminal');
        return;
      }
      const last = activeSession.entries[activeSession.entries.length - 1];
      if (last && last.lines.length > 0) {
        await navigator.clipboard.writeText(last.lines.map((l) => l.text).join('\n'));
        kernel.notify('Copied output', 'Copied last command output.', 'success', 'terminal');
      }
    } catch {
      kernel.notify('Copy failed', 'Clipboard access denied.', 'warning', 'terminal');
    }
  };

  const pasteIntoShell = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (!txt) return;
      const singleLine = txt.replace(/\r?\n/g, ' ');
      updateSession(activeSession.id, (s) => ({ ...s, input: s.input + singleLine }));
      inputRef.current?.focus();
    } catch {
      kernel.notify('Paste failed', 'Clipboard access denied.', 'warning', 'terminal');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      if (reverseSearch === null) {
        setReverseSearch('');
        setReverseMatchIdx(0);
      } else if (reverseMatches.length > 0) {
        setReverseMatchIdx((i) => (i + 1) % reverseMatches.length);
      }
      return;
    }

    if (reverseSearch !== null) {
      if (e.key === 'Escape' || (e.ctrlKey && e.key.toLowerCase() === 'c')) {
        e.preventDefault();
        setReverseSearch(null);
        setReverseMatchIdx(0);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = activeReverseMatch;
        setReverseSearch(null);
        if (chosen) void submitCommand(chosen);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        if (activeReverseMatch) {
          updateSession(activeSession.id, (s) => ({ ...s, input: activeReverseMatch }));
        }
        setReverseSearch(null);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setReverseSearch((q) => (q ?? '').slice(0, -1));
        setReverseMatchIdx(0);
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setReverseSearch((q) => (q ?? '') + e.key);
        setReverseMatchIdx(0);
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      void submitCommand(activeSession.input);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next =
        activeSession.histCursor === -1
          ? history.length - 1
          : Math.max(0, activeSession.histCursor - 1);
      updateSession(activeSession.id, (s) => ({
        ...s,
        histCursor: next,
        input: history[next] ?? '',
      }));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (activeSession.histCursor === -1) return;
      const next = activeSession.histCursor + 1;
      if (next >= history.length) {
        updateSession(activeSession.id, (s) => ({ ...s, histCursor: -1, input: '' }));
      } else {
        updateSession(activeSession.id, (s) => ({
          ...s,
          histCursor: next,
          input: history[next] ?? '',
        }));
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const matches = tabComplete(activeSession.input, activeSession.cwd, kernel.vfs, home);
      if (matches.length === 1) {
        const parts = activeSession.input.split(/\s+/);
        const completed = activeSession.input.endsWith(' ')
          ? activeSession.input + matches[0]
          : (() => {
              parts[parts.length - 1] = matches[0];
              return parts.join(' ');
            })();
        updateSession(activeSession.id, (s) => ({ ...s, input: completed }));
      } else if (matches.length > 1) {
        updateSession(activeSession.id, (s) => ({
          ...s,
          entries: [
            ...s.entries,
            {
              id: entryIdRef.current++,
              prompt: promptLabel,
              command: s.input,
              lines: [{ kind: 'muted', text: matches.join('  ') }],
            },
          ],
        }));
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      updateSession(activeSession.id, (s) => ({ ...s, entries: [] }));
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      updateSession(activeSession.id, (s) => ({
        ...s,
        entries: [
          ...s.entries,
          { id: entryIdRef.current++, prompt: promptLabel, command: `${s.input}^C`, lines: [] },
        ],
        input: '',
      }));
    }
  };

  return (
    <div className="term">
      <div className="term__tabs">
        <button
          type="button"
          className={`term__tab term__tab-btn ${activeMode === 'linux' ? 'term__tab--active' : ''}`}
          onClick={() => setActiveMode('linux')}
          title="Real Alpine Linux 3.25 x86 VM running via v86 WebAssembly"
        >
          <Cpu size={13} />
          <span>Alpine Linux</span>
          <span
            className={`pill ${
              vm.status === 'running'
                ? 'pill--ok'
                : vm.status === 'booting'
                  ? 'pill--amber'
                  : 'pill--muted'
            }`}
          >
            {vm.status === 'running'
              ? 'live vm'
              : vm.status === 'booting'
                ? 'booting'
                : 'vm 3.25'}
          </span>
        </button>

        {quickShellOpen && (
          <>
            {sessions.map((s) => (
              <div
                key={s.id}
                className={`term__tab ${activeMode === 'shell' && activeSession.id === s.id ? 'term__tab--active' : ''}`}
              >
                <button
                  type="button"
                  className="term__tab-btn"
                  onClick={() => {
                    setActiveMode('shell');
                    setActiveSessionId(s.id);
                  }}
                  title="Quick Shell (simulated browser VFS shell)"
                >
                  <TerminalIcon size={13} />
                  <span>{sessions.length > 1 ? s.label : 'Quick Shell'}</span>
                  <span className="pill pill--muted">vfs</span>
                </button>
                <button
                  type="button"
                  className="term__tab-close"
                  onClick={() => closeShellSession(s.id)}
                  aria-label={`Close ${sessions.length > 1 ? s.label : 'Quick Shell'}`}
                >
                  <X size={11} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="term__icon-action"
              onClick={addShellSession}
              title="New Quick Shell tab"
              aria-label="New Quick Shell tab"
            >
              <Plus size={13} />
            </button>
          </>
        )}

        <div className="explorer__spacer" />

        <div className="term__tools">
          {!quickShellOpen && (
            <button
              type="button"
              className="term__icon-action term__quick-btn"
              onClick={openQuickShell}
              title="Open Quick Shell (simulated browser VFS shell)"
              aria-label="Open Quick Shell"
            >
              <TerminalIcon size={12} />
              <span>Quick Shell</span>
            </button>
          )}
          <select
            className="term__select"
            value={colorScheme}
            onChange={(e) => changeScheme(e.target.value as TerminalSchemeId)}
            aria-label="Terminal color scheme"
            title="Terminal color scheme"
          >
            {TERMINAL_SCHEMES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            className="term__select"
            value={fontFamily}
            onChange={(e) => changeFontFamily(e.target.value as TerminalFontId)}
            aria-label="Terminal font family"
            title="Terminal font family"
          >
            {TERMINAL_FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="term__icon-action"
            onClick={() => changeFontSize(-1)}
            title="Decrease font size"
            aria-label="Decrease terminal font size"
          >
            A-
          </button>
          <span className="term__font-val mono">{fontSize}px</span>
          <button
            type="button"
            className="term__icon-action"
            onClick={() => changeFontSize(1)}
            title="Increase font size"
            aria-label="Increase terminal font size"
          >
            A+
          </button>
          <button
            type="button"
            className="term__icon-action"
            onClick={() =>
              void (activeMode === 'linux'
                ? linuxActionsRef.current?.copySelection()
                : copySelectionOrLast())
            }
            title={
              activeMode === 'linux'
                ? 'Copy selection (Ctrl+Shift+C)'
                : 'Copy selection or last command output'
            }
            aria-label="Copy output"
          >
            <Copy size={12} />
          </button>
          <button
            type="button"
            className="term__icon-action"
            onClick={() =>
              void (activeMode === 'linux'
                ? linuxActionsRef.current?.pasteClipboard()
                : pasteIntoShell())
            }
            title={
              activeMode === 'linux'
                ? 'Paste from clipboard (Ctrl+Shift+V)'
                : 'Paste from clipboard'
            }
            aria-label="Paste into terminal"
          >
            <ClipboardPaste size={12} />
          </button>
        </div>
      </div>

      {activeMode === 'shell' ? (
        <div
          className="term__viewport"
          style={{
            fontSize: `${fontSize}px`,
            fontFamily: resolveTerminalFont(fontFamily),
            background: resolveTerminalTheme(colorScheme, settings.theme).background,
            color: resolveTerminalTheme(colorScheme, settings.theme).foreground,
          }}
          onClick={() => inputRef.current?.focus()}
        >
          {activeSession.entries.map((entry) => (
            <div key={entry.id} className="term__entry">
              {entry.prompt !== undefined && (
                <div className="term__cmd-row">
                  <span className="term__prompt">{entry.prompt}</span>
                  <span className="term__cmd">{entry.command}</span>
                </div>
              )}
              {entry.lines.map((line, i) => (
                <div key={i} className={`term__line term__line--${line.kind}`}>
                  {line.text || '\u00a0'}
                </div>
              ))}
              {entry.linuxHandoff && (
                <button
                  type="button"
                  className="term__handoff"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMode('linux');
                    kernel.linux.runCommand(entry.linuxHandoff!);
                  }}
                >
                  <span>Run &ldquo;{entry.linuxHandoff}&rdquo; in Alpine Linux</span>
                  <ArrowRight size={12} />
                </button>
              )}
            </div>
          ))}

          <div className="term__input-row">
            <span className="term__prompt">
              {reverseSearch !== null
                ? `(reverse-i-search)\`${reverseSearch}':`
                : promptLabel}
            </span>
            <input
              ref={inputRef}
              type="text"
              className="term__input"
              style={{ fontSize: `${fontSize}px` }}
              value={reverseSearch !== null ? activeReverseMatch : activeSession.input}
              onChange={(e) => {
                if (reverseSearch === null) {
                  updateSession(activeSession.id, (s) => ({ ...s, input: e.target.value }));
                }
              }}
              onKeyDown={handleKeyDown}
              autoFocus
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Shell command input"
            />
          </div>
          <div ref={endRef} />
        </div>
      ) : (
        <Suspense
          fallback={
            <div className="app-loading app-loading--dark" role="status">
              <span className="app-loading__spinner" aria-hidden="true" />
              <span>Loading Linux console…</span>
            </div>
          }
        >
          <LinuxConsole
            fontSize={fontSize}
            fontFamily={fontFamily}
            colorScheme={colorScheme}
            systemTheme={settings.theme}
            onActionsReady={(actions) => {
              linuxActionsRef.current = actions;
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
