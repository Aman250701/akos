import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Cpu, Terminal as TerminalIcon } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import { runShellCommand, tabComplete, type ShellOutputLine } from '../kernel/shell';
import type { WindowState } from '../kernel/types';

const LinuxConsole = lazy(() =>
  import('../components/LinuxConsole').then((m) => ({ default: m.LinuxConsole })),
);

interface TerminalProps {
  win: WindowState;
}

interface Entry {
  id: number;
  prompt?: string;
  command?: string;
  lines: ShellOutputLine[];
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
  const [history, setHistory] = useState<string[]>([]);
  const [histCursor, setHistCursor] = useState(-1);
  const [entries, setEntries] = useState<Entry[]>([
    {
      id: 0,
      lines: [
        { kind: 'accent', text: 'AKOS Shell v0.1.0 — Hybrid Browser Microkernel' },
        {
          kind: 'muted',
          text: "Type 'help' for commands, 'neofetch' for system info, or open 'Linux VM (v86)' to boot real Linux 6.8.",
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

  const displayCwd = cwd.startsWith(home) ? '~' + cwd.slice(home.length) : cwd;
  const promptLabel = `${settings.username}@${settings.hostname}:${displayCwd}$`;

  const submitCommand = async (raw: string) => {
    const trimmed = raw.trim();
    const nextHist = trimmed ? [...history, trimmed] : history;
    if (trimmed) setHistory(nextHist);
    setHistCursor(-1);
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

    setEntries((prev) => [
      ...prev,
      {
        id: entryIdRef.current++,
        prompt: promptLabel,
        command: raw,
        lines: output,
      },
    ]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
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
          <span>akos-sh</span>
        </button>
        <button
          type="button"
          className={`term__tab ${tab === 'linux' ? 'term__tab--active' : ''}`}
          onClick={() => setTab('linux')}
        >
          <Cpu size={13} />
          <span>Linux VM (v86)</span>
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
            </div>
          ))}

          <div className="term__input-row">
            <span className="term__prompt">{promptLabel}</span>
            <input
              ref={inputRef}
              type="text"
              className="term__input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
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
