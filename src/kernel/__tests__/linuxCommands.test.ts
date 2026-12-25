import { describe, expect, it } from 'vitest';
import {
  APK_ERR_MARKER,
  APK_OK_MARKER,
  SHELL_READY_MARKER,
  buildBringUpNetworkCommand,
  buildDisableNetworkCommand,
  buildEnableNetworkCommand,
  buildLinuxInitCommand,
  buildWakeupCommand,
  normalizeRelayProbeUrl,
  shouldDelegateToLinux,
} from '../linuxCommands';

describe('linuxCommands', () => {
  it('never emits invalid POSIX "&;" across init combinations', () => {
    for (const hasRelay of [true, false]) {
      const cmd = buildLinuxInitCommand(hasRelay);
      expect(cmd).not.toContain('&;');
    }
  });

  it('configures Alpine repos, mounts 9P, links home, and skips heavy auto apk update on boot', () => {
    const cmd = buildLinuxInitCommand(true, 'v3.25');
    expect(cmd).toContain('/etc/apk/repositories');
    expect(cmd).toContain('alpine/v3.25/main');
    expect(cmd).toContain('mount -t 9p');
    expect(cmd).toContain('ln -s "/mnt/home/user/$d"');
    expect(cmd).not.toContain('apk update');
    expect(cmd).not.toContain(SHELL_READY_MARKER);
    expect(cmd).toContain('"AKOS_SHELL""_READY\\n"');
    expect(cmd).toContain('AKOS_IP:');
    expect(cmd).toContain(') & )');
  });

  it('omits background DHCP job when offline', () => {
    const cmd = buildLinuxInitCommand(false);
    expect(cmd).not.toContain('&;');
    expect(cmd).not.toContain('AKOS_IP:');
    expect(cmd).toContain('cd /mnt/home/user');
    expect(cmd).toContain('"AKOS_SHELL""_READY\\n"');
  });

  it('builds valid network bring-up, enable, and disable commands without raw marker echoes', () => {
    const up = buildBringUpNetworkCommand();
    expect(up).not.toContain('&;');
    expect(up).toContain('/etc/apk/repositories');
    expect(up).toContain('apk update');
    // Split marker prevents serial ttyS0 command echo from triggering false status pills
    expect(up).not.toContain(APK_OK_MARKER);
    expect(up).not.toContain(APK_ERR_MARKER);
    expect(up).toContain('"AKOS_APK""_OK\\n"');
    expect(up).toContain('"AKOS_APK""_ERR\\n"');

    const en = buildEnableNetworkCommand();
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

  it('builds valid wake-up commands for restored snapshots', () => {
    const online = buildWakeupCommand(true);
    expect(online).not.toContain('&;');
    expect(online).not.toContain('modprobe');
    expect(online).not.toContain(SHELL_READY_MARKER);
    expect(online).toContain('mount -t 9p');
    expect(online).toContain('"AKOS_SHELL""_READY\\n"');
    expect(online).toContain('AKOS_IP:');
    expect(online).toContain(') & )');

    const offline = buildWakeupCommand(false);
    expect(offline).not.toContain('&;');
    expect(offline).not.toContain('AKOS_IP:');
    expect(offline).toContain('"AKOS_SHELL""_READY\\n"');
  });
});
