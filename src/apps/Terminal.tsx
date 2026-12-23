import { Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight, Cpu, Terminal as TerminalIcon } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import { shouldDelegateToLinux } from '../kernel/linuxCommands';
import { runShellCommand, tabComplete, type ShellOutputLine } from '../kernel/shell';
import type { WindowState } from '../kernel/types';

const LinuxConsole = lazy(() =>
  import('../components/LinuxConsole').then((m) => ({ default: m.LinuxConsole })),
);

const HISTORY_PATH = '/etc/akos/shell-history.json';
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
  const [tab, setTab] = useState<'shell' | 'linux'>(win.launchArgs?.tab ?? 'shell');
  const [cwd, setCwd] = useState(win.launchArgs?.cwd ?? home);
  const [env, setEnv] = useState<Record<string, string>>({
    USER: settings.username,
    HOME: home,
    SHELL: '/bin/akos-sh',
    TERM: 'akos-256color',
    HOST: settings.hostname,
  });
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>(() => loadShellHistory());
  const [histCursor, setHistCursor] = useState(-1);
  const [reverseSearch, setReverseSearch] = useState<string | null>(null);
  const [reverseMatchIdx, setReverseMatchIdx] = useState(0);
  const [entries, setEntries] = useState<Entry[]>([
    {
      id: 0,
      lines: [
        { kind: 'accent', text: 'AKOS Shell v0.1.0 — Hybrid Browser Microkernel' },
        {
          kind: 'muted',
          text: "Type 'help' for commands, Ctrl+R to search history, or open 'Linux VM (v86)' for real Alpine Linux.",
        },
        { kind: 'text', text: '' },
      ],
    },
  ]);

  const entryIdRef = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (win.launchArgs?.tab) {
      setTab(win.launchArgs.tab);
    }
  }, [win.launchArgs?.tab]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [entries]);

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

  const displayCwd = cwd.startsWith(home) ? '~' + cwd.slice(home.length) : cwd;
  const promptLabel = `${settings.username}@${settings.hostname}:${displayCwd}$`;

  const submitCommand = async (raw: string) => {
    const trimmed = raw.trim();
    const nextHist = trimmed ? [...history, trimmed].slice(-MAX_HISTORY) : history;
    if (trimmed) {
      setHistory(nextHist);
      persistHistory(nextHist);
    }
    setHistCursor(-1);
    setReverseSearch(null);
    setInput('');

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
      cwd,
      setCwd: (next) => setCwd(next),
      env,
      setEnv: (k, v) => setEnv((prev) => ({ ...prev, [k]: v })),
      history: nextHist,
      clearScreen: () => {
        cleared = true;
        setEntries([]);
      },
      closeTerminal: () => kernel.closeWindow(win.id),
    });

    if (cleared) return;

    const linuxHandoff =
      trimmed && shouldDelegateToLinux(trimmed) && output.some((l) => l.kind === 'error')
        ? trimmed
        : undefined;

    setEntries((prev) => [
      ...prev,
      {
        id: entryIdRef.current++,
        prompt: promptLabel,
        command: raw,
        lines: output,
        linuxHandoff,
      },
    ]);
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
        if (activeReverseMatch) setInput(activeReverseMatch);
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
      void submitCommand(input);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = histCursor === -1 ? history.length - 1 : Math.max(0, histCursor - 1);
      setHistCursor(next);
      setInput(history[next] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histCursor === -1) return;
      const next = histCursor + 1;
      if (next >= history.length) {
        setHistCursor(-1);
        setInput('');
      } else {
        setHistCursor(next);
        setInput(history[next] ?? '');
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const matches = tabComplete(input, cwd, kernel.vfs, home);
      if (matches.length === 1) {
        const parts = input.split(/\s+/);
        if (input.endsWith(' ')) {
          setInput(input + matches[0]);
        } else {
          parts[parts.length - 1] = matches[0];
          setInput(parts.join(' '));
        }
      } else if (matches.length > 1) {
        setEntries((prev) => [
          ...prev,
          {
            id: entryIdRef.current++,
            prompt: promptLabel,
            command: input,
            lines: [{ kind: 'muted', text: matches.join('  ') }],
          },
        ]);
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setEntries([]);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      setEntries((prev) => [
        ...prev,
        { id: entryIdRef.current++, prompt: promptLabel, command: `${input}^C`, lines: [] },
      ]);
      setInput('');
    }
  };

  return (
    <div className="term">
      <div className="term__tabs">
        <button
          type="button"
          className={`term__tab ${tab === 'shell' ? 'term__tab--active' : ''}`}
          onClick={() => setTab('shell')}
        >
          <TerminalIcon size={13} />
          <span>Quick Shell</span>
        </button>
        <button
          type="button"
          className={`term__tab ${tab === 'linux' ? 'term__tab--active' : ''}`}
          onClick={() => setTab('linux')}
        >
          <Cpu size={13} />
          <span>{vm.distro === 'alpine' ? 'Alpine Linux' : 'Buildroot Linux'}</span>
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
              ? 'live'
              : vm.status === 'booting'
                ? 'booting'
                : vm.distro === 'alpine'
                  ? 'Alpine 3.25'
                  : 'Buildroot 6.8'}
          </span>
        </button>
      </div>

      {tab === 'shell' ? (
        <div
          className="term__viewport"
          onClick={() => inputRef.current?.focus()}
        >
          {entries.map((entry) => (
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
                    setTab('linux');
                    kernel.linux.runCommand(entry.linuxHandoff!);
                  }}
                >
                  <span>Run &ldquo;{entry.linuxHandoff}&rdquo; in {vm.distro === 'alpine' ? 'Alpine Linux' : 'Linux VM'}</span>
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
              value={reverseSearch !== null ? activeReverseMatch : input}
              onChange={(e) => {
                if (reverseSearch === null) setInput(e.target.value);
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
              <span className="app-loading__dot" />
              <span>Loading Linux console…</span>
            </div>
          }
        >
          <LinuxConsole />
        </Suspense>
      )}
    </div>
  );
}
