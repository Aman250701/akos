import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TypedEventBus } from '../eventBus';
import { ProcessManager } from '../processManager';
import { runShellCommand, tabComplete, type ShellContext } from '../shell';
import { DEFAULT_SETTINGS } from '../theme';
import type { KernelEventMap, OsSettings } from '../types';
import { VirtualFileSystem } from '../vfs';

describe('AKOS shell interpreter', () => {
  let vfs: VirtualFileSystem;
  let procs: ProcessManager;
  let settings: OsSettings;
  let cwd: string;
  let env: Record<string, string>;
  let cleared: boolean;
  let closed: boolean;
  let ctx: ShellContext;

  beforeEach(async () => {
    const bus = new TypedEventBus<KernelEventMap>();
    vfs = new VirtualFileSystem(bus);
    await vfs.init();
    procs = new ProcessManager(bus);
    settings = { ...DEFAULT_SETTINGS };
    cwd = '/home/user';
    env = { HOME: '/home/user', USER: 'user' };
    cleared = false;
    closed = false;
    ctx = {
      vfs,
      procs,
      getSettings: () => settings,
      updateSettings: async (patch) => {
        settings = { ...settings, ...patch };
      },
      getBootTime: () => Date.now() - 5000,
      openApp: vi.fn(),
      openPath: vi.fn(),
      killPid: (pid) => procs.terminate(pid),
      reboot: vi.fn(),
      get cwd() {
        return cwd;
      },
      setCwd: (next) => {
        cwd = next;
      },
      env,
      setEnv: (k, v) => {
        env[k] = v;
      },
      history: ['help', 'ls'],
      clearScreen: () => {
        cleared = true;
      },
      closeTerminal: () => {
        closed = true;
      },
    };
  });

  const textOf = async (cmd: string) =>
    (await runShellCommand(cmd, ctx)).map((l) => l.text).join('\n');

  it('handles quoting, escaping, env vars, and tilde expansion', async () => {
    expect(await textOf('echo "hello world"')).toBe('hello world');
    expect(await textOf('export GREETING=AKOS; echo "$GREETING rocks"')).toBe('AKOS rocks');
    expect(await textOf('cd ~/Desktop; pwd')).toBe('/home/user/Desktop');
  });

  it('supports redirection (> and >>) and semicolon chaining', async () => {
    await runShellCommand('mkdir -p /tmp/sh; echo "line 1" > /tmp/sh/out.txt; echo "line 2" >> /tmp/sh/out.txt', ctx);
    expect(await textOf('cat /tmp/sh/out.txt')).toBe('line 1\nline 2');
  });

  it('supports multi-stage pipes (cat | grep | wc -l)', async () => {
    await runShellCommand(
      'echo "alpha" > /tmp/p.txt; echo "AKOS one" >> /tmp/p.txt; echo "akos two" >> /tmp/p.txt; echo "omega" >> /tmp/p.txt',
      ctx,
    );
    expect(await textOf('cat /tmp/p.txt | grep -i akos | wc -l')).toBe('2');
    expect(await textOf('cat /tmp/p.txt | head -n 2 | tail -n 1')).toBe('AKOS one');
  });

  it('handles file operations, calc, theme, ps, and mount commands', async () => {
    expect(await textOf('calc (10 + 5) * 2')).toBe('30');
    expect(await textOf('theme light')).toBe('Theme switched to light');
    expect(settings.theme).toBe('light');

    await runShellCommand('touch /tmp/a.txt; mv /tmp/a.txt /tmp/b.txt; cp /tmp/b.txt /tmp/c.txt', ctx);
    expect(vfs.exists('/tmp/a.txt')).toBe(false);
    expect(vfs.exists('/tmp/b.txt')).toBe(true);
    expect(vfs.exists('/tmp/c.txt')).toBe(true);

    expect(await textOf('ps')).toContain('/sbin/init --web');
    expect(await textOf('mount')).toContain('/mnt/linux');
    expect(await textOf('linux')).toContain('Alpine Linux 3.25');
  });

  it('reports errors cleanly and handles clear / exit', async () => {
    const unknown = await runShellCommand('definitely-not-a-cmd', ctx);
    expect(unknown[0]?.kind).toBe('error');

    const badCalc = await runShellCommand('calc alert(1)', ctx);
    expect(badCalc[0]?.kind).toBe('error');

    await runShellCommand('clear', ctx);
    expect(cleared).toBe(true);

    await runShellCommand('exit', ctx);
    expect(closed).toBe(true);
  });

  it('tab-completes command names and VFS paths', () => {
    expect(tabComplete('neo', cwd, vfs, '/home/user')).toContain('neofetch');
    expect(tabComplete('cd Des', cwd, vfs, '/home/user')).toContain('Desktop/');
  });
});
