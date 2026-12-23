import { describe, expect, it } from 'vitest';
import {
  APK_ERR_MARKER,
  APK_OK_MARKER,
  buildBringUpNetworkCommand,
  buildDisableNetworkCommand,
  buildEnableNetworkCommand,
  buildLinuxInitCommand,
  normalizeRelayProbeUrl,
  shouldDelegateToLinux,
} from '../linuxCommands';

describe('linuxCommands', () => {
  it('never emits invalid POSIX "&;" across init combinations', () => {
    for (const distro of ['alpine', 'buildroot'] as const) {
      for (const hasRelay of [true, false]) {
        const cmd = buildLinuxInitCommand(distro, hasRelay);
        expect(cmd).not.toContain('&;');
      }
    }
  });

  it('configures Alpine repos, mounts 9P, links home, and runs background apk update', () => {
    const cmd = buildLinuxInitCommand('alpine', true, 'v3.25');
    expect(cmd).toContain('/etc/apk/repositories');
    expect(cmd).toContain('alpine/v3.25/main');
    expect(cmd).toContain('mount -t 9p');
    expect(cmd).toContain('ln -s "/mnt/home/user/$d"');
    expect(cmd).toContain('apk update');
    expect(cmd).toContain(APK_OK_MARKER);
    expect(cmd).toContain(APK_ERR_MARKER);
    expect(cmd.endsWith('&')).toBe(true);
  });

  it('keeps Buildroot init clean with no apk or background network job', () => {
    const cmd = buildLinuxInitCommand('buildroot', true);
    expect(cmd).not.toContain('apk');
    expect(cmd).not.toContain('&;');
    expect(cmd.endsWith('&')).toBe(false);
    expect(cmd).toContain('cd /mnt/home/user && ls');
  });

  it('builds valid network bring-up, enable, and disable commands', () => {
    const up = buildBringUpNetworkCommand('alpine');
    expect(up).not.toContain('&;');
    expect(up).toContain('/etc/apk/repositories');
    expect(up).toContain('apk update');
    expect(up).toContain(APK_OK_MARKER);

    const en = buildEnableNetworkCommand('alpine');
    expect(en).not.toContain('&;');
    expect(en.endsWith('&')).toBe(true);

    expect(buildDisableNetworkCommand()).toContain('ip link set eth0 down');
  });

  it('detects Linux-only commands for Quick Shell handoff', () => {
    expect(shouldDelegateToLinux('git status')).toBe(true);
    expect(shouldDelegateToLinux('  python3 hello.py')).toBe(true);
    expect(shouldDelegateToLinux('apk add curl')).toBe(true);
    expect(shouldDelegateToLinux('gcc main.c -o main')).toBe(true);
    expect(shouldDelegateToLinux('ls -la')).toBe(false);
    expect(shouldDelegateToLinux('cat README.md')).toBe(false);
    expect(shouldDelegateToLinux('neofetch')).toBe(false);
    expect(shouldDelegateToLinux('')).toBe(false);
  });

  it('normalizes WebSocket/Wisp relay URLs for health probing', () => {
    expect(normalizeRelayProbeUrl('wisps://wisp.mercurywork.shop/v86/')).toBe(
      'wss://wisp.mercurywork.shop/v86/',
    );
    expect(normalizeRelayProbeUrl('wisp://localhost:8080/')).toBe('ws://localhost:8080/');
    expect(normalizeRelayProbeUrl('wss://relay.widgetry.org/')).toBe('wss://relay.widgetry.org/');
    expect(normalizeRelayProbeUrl('ws://127.0.0.1:9000')).toBe('ws://127.0.0.1:9000');
    expect(normalizeRelayProbeUrl('fetch')).toBeNull();
    expect(normalizeRelayProbeUrl('')).toBeNull();
    expect(normalizeRelayProbeUrl('http://example.com')).toBeNull();
  });
});
