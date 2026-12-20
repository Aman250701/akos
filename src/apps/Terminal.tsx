import { useEffect, useRef, useState } from 'react';
import { Cpu, FileText, HardDrive, Terminal as TerminalIcon } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import { runShellCommand, tabComplete, type ShellOutputLine } from '../kernel/shell';
import type { WindowState } from '../kernel/types';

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
  const home = '/home/user';
  const [tab, setTab] = useState<'shell' | 'linux'>('shell');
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
          text: "Type 'help' for commands, 'neofetch' for system info, or 'linux' for VM subsystem status.",
        },
        { kind: 'text', text: '' },
      ],
    },
  ]);

  const entryIdRef = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const linuxPaneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tab === 'linux' && linuxPaneRef.current) {
      linuxPaneRef.current.scrollTop = 0;
    }
  }, [tab]);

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

  const sabOk = typeof SharedArrayBuffer !== 'undefined';
  const coiOk = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;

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
          <span className="pill pill--muted">Phase 3</span>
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
        <div ref={linuxPaneRef} className="term__linux-pane">
          <div className="linux-card">
            <div className="linux-card__head">
              <div>
                <h3>Alpine Linux Subsystem (v86 / WASM)</h3>
                <p>Reserved runtime slot designed to boot real Linux on demand without slowing down AKOS.</p>
              </div>
              <span className="pill pill--amber">Adapter Ready</span>
            </div>

            <div className="linux-grid">
              <div className="linux-stat">
                <span className="linux-stat__label">SharedArrayBuffer</span>
                <span className={`linux-stat__val ${sabOk ? 'text-ok' : 'text-warn'}`}>
                  {sabOk ? 'Available' : 'Unavailable'}
                </span>
              </div>
              <div className="linux-stat">
                <span className="linux-stat__label">Cross-Origin Isolated</span>
                <span className={`linux-stat__val ${coiOk ? 'text-ok' : 'text-warn'}`}>
                  {coiOk ? 'Enabled (COOP/COEP)' : 'Disabled'}
                </span>
              </div>
              <div className="linux-stat">
                <span className="linux-stat__label">Mount Point</span>
                <span className="linux-stat__val mono">/mnt/linux (9p-v86)</span>
              </div>
              <div className="linux-stat">
                <span className="linux-stat__label">Guest Image</span>
                <span className="linux-stat__val muted">Not bundled yet</span>
              </div>
            </div>

            <div className="linux-steps">
              <h4>How Phase 3 plugs in</h4>
              <ol>
                <li>Install <code>v86</code> and place an Alpine Linux kernel/initramfs + optional snapshot in <code>public/vm/</code>.</li>
                <li>Mount the AKOS IndexedDB VFS as a <code>9p</code> host share mapped to <code>/mnt/linux</code> inside Linux.</li>
                <li>Pipe <code>v86</code> serial console I/O into this Terminal tab using the existing process &amp; event bus hooks.</li>
              </ol>
            </div>

            <div className="linux-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => kernel.openPath('/mnt/linux/README.txt')}
              >
                <FileText size={14} />
                <span>Open /mnt/linux/README.txt</span>
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => kernel.openApp('explorer', { cwd: '/mnt/linux' })}
              >
                <HardDrive size={14} />
                <span>Browse /mnt/linux</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
