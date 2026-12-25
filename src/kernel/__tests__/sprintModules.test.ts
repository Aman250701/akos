import { describe, expect, it } from 'vitest';
import { computeLineDiff } from '../../apps/editor/diff';
import { clearDiagnosticEvents, getDiagnosticEvents, logDiagnostic } from '../diagnosticsLog';
import { TypedEventBus } from '../eventBus';
import {
  DESKTOP_DOCK_SAFE_BOTTOM,
  DESKTOP_TOP_BAR_HEIGHT,
  MOBILE_DOCK_SAFE_BOTTOM,
  MOBILE_TOP_BAR_HEIGHT,
  getDockSafeBottom,
  getTopBarHeight,
  isMobileViewport,
  isTabletViewport,
} from '../layout';
import { BUILTIN_PLUGINS } from '../pluginSdk';
import { ProcessManager } from '../processManager';
import { formatUptime } from '../systemInfo';
import { DEFAULT_SETTINGS, mergeSettingsPatch } from '../theme';
import type { KernelEventMap } from '../types';

describe('layout helpers', () => {
  it('classifies mobile, tablet, and desktop breakpoints', () => {
    expect(isMobileViewport(390)).toBe(true);
    expect(isMobileViewport(767)).toBe(true);
    expect(isMobileViewport(768)).toBe(false);

    expect(isTabletViewport(767)).toBe(false);
    expect(isTabletViewport(768)).toBe(true);
    expect(isTabletViewport(1024)).toBe(true);
    expect(isTabletViewport(1025)).toBe(false);
  });

  it('returns matching bar and dock safe heights', () => {
    expect(getTopBarHeight(390)).toBe(MOBILE_TOP_BAR_HEIGHT);
    expect(getDockSafeBottom(390)).toBe(MOBILE_DOCK_SAFE_BOTTOM);
    expect(getTopBarHeight(1280)).toBe(DESKTOP_TOP_BAR_HEIGHT);
    expect(getDockSafeBottom(1280)).toBe(DESKTOP_DOCK_SAFE_BOTTOM);
  });
});

describe('ProcessManager (real process tracking)', () => {
  it('tracks processes without fake CPU/RAM jitter and protects kernel procs', () => {
    const bus = new TypedEventBus<KernelEventMap>();
    const pm = new ProcessManager(bus);
    const initial = pm.getTotals();
    expect(initial.count).toBe(4);
    expect(initial.allocatedVmRamMb).toBe(0);
    expect(pm.terminate(1)).toBe(false);

    const app = pm.spawn({
      appId: 'editor',
      name: 'editor',
      command: '/apps/editor',
      user: 'user',
      windowId: 'win-1',
    });
    expect('cpuPct' in app).toBe(false);
    expect('memoryMb' in app).toBe(false);
    pm.setStatus(app.pid, 'sleeping');
    expect(pm.getTotals().count).toBe(5);
    expect(pm.getTotals().runningCount).toBe(3);

    const vm = pm.spawnDaemon({
      appId: 'linux',
      name: 'v86-alpine',
      command: 'v86 --alpine=3.25',
      user: 'root',
      allocatedRamMb: 256,
    });
    expect(pm.getTotals().allocatedVmRamMb).toBe(256);
    expect(pm.terminate(vm.pid)).toBe(true);
    expect(pm.terminate(app.pid)).toBe(true);
    expect(pm.getTotals().count).toBe(4);
  });
});

describe('systemInfo and plugin safety', () => {
  it('formats uptime durations cleanly', () => {
    const now = Date.now();
    expect(formatUptime(now - 45_000)).toBe('45s');
    expect(formatUptime(now - 125_000)).toBe('2m 5s');
    expect(formatUptime(now - 3_665_000)).toBe('1h 1m 5s');
  });

  it('keeps builtin sample plugins free of innerHTML sinks', () => {
    for (const plugin of BUILTIN_PLUGINS) {
      expect(plugin.html).not.toMatch(/\.innerHTML\s*=/);
    }
  });

  it('switches wallpaper to daylight on light theme and back to aurora on dark', () => {
    const toLight = mergeSettingsPatch(DEFAULT_SETTINGS, { theme: 'light' });
    expect(toLight.theme).toBe('light');
    expect(toLight.wallpaper).toBe('daylight');

    const backToDark = mergeSettingsPatch(toLight, { theme: 'dark' });
    expect(backToDark.theme).toBe('dark');
    expect(backToDark.wallpaper).toBe('aurora');

    // Explicit wallpaper choice is always preserved
    const explicit = mergeSettingsPatch(DEFAULT_SETTINGS, { theme: 'light', wallpaper: 'ocean' });
    expect(explicit.wallpaper).toBe('ocean');
  });

  it('computes compact line diffs and logs diagnostics safely', () => {
    const diff = computeLineDiff('a\nb\nc', 'a\nb2\nc\nd');
    expect(diff.some((l) => l.kind === 'del' && l.text === 'b')).toBe(true);
    expect(diff.some((l) => l.kind === 'add' && l.text === 'b2')).toBe(true);
    expect(diff.some((l) => l.kind === 'add' && l.text === 'd')).toBe(true);

    clearDiagnosticEvents();
    logDiagnostic('test:scope', new Error('boom'));
    expect(getDiagnosticEvents()[0]?.scope).toBe('test:scope');
    expect(getDiagnosticEvents()[0]?.message).toBe('boom');
    clearDiagnosticEvents();
  });
});
