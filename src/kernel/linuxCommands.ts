export const ALPINE_VERSION = 'v3.25';
export const HOME_ROOT = '/home/user';
export const HOME_SUBDIRS = ['Desktop', 'Documents', 'Downloads', 'Pictures'] as const;

export const APK_OK_MARKER = 'AKOS_APK_OK';
export const APK_ERR_MARKER = 'AKOS_APK_ERR';
export const SHELL_READY_MARKER = 'AKOS_SHELL_READY';

const SHELL_READY_ECHO = 'printf "AKOS_SHELL""_READY\\n"';

// Outer subshell detaches the inner background job from ash job control (no "[1]+ Done"),
// and reports the leased IPv4 via an OSC 9 escape that LinuxVmManager consumes silently.
const SILENT_DHCP_JOB =
  "( (ip link set eth0 up 2>/dev/null && udhcpc -q -i eth0 -t 4 -T 2 -n >/dev/null 2>&1 && _ip=$(ip -4 addr show eth0 2>/dev/null | awk '/inet /{split($2,a,\"/\");print a[1];exit}') && [ -n \"$_ip\" ] && printf '\\033]9;AKOS_IP:%s\\007' \"$_ip\") & )";

/** Commands that exist in Alpine Linux rather than the lightweight akos-sh shell. */
export const LINUX_TOOL_COMMANDS = new Set([
  'git',
  'python',
  'python3',
  'pip',
  'pip3',
  'gcc',
  'g++',
  'cc',
  'make',
  'node',
  'npm',
  'npx',
  'apk',
  'curl',
  'wget',
  'vim',
  'vi',
  'nano',
  'htop',
  'ssh',
  'scp',
  'tar',
  'gzip',
  'unzip',
  'ping',
  'ip',
  'rustc',
  'cargo',
  'go',
  'sqlite3',
  'jq',
  'sed',
  'awk',
  'less',
]);

export function extractCommandName(rawCommand: string): string {
  const first = rawCommand.trim().split(/\s+/)[0] ?? '';
  return first.toLowerCase();
}

export function shouldDelegateToLinux(rawCommand: string): boolean {
  const cmd = extractCommandName(rawCommand);
  return Boolean(cmd && LINUX_TOOL_COMMANDS.has(cmd));
}

export function buildRepoWriteCommand(alpineVersion = ALPINE_VERSION): string {
  return `printf "http://dl-cdn.alpinelinux.org/alpine/${alpineVersion}/main\\nhttp://dl-cdn.alpinelinux.org/alpine/${alpineVersion}/community\\n" > /etc/apk/repositories`;
}

export function buildRepoEnsureCommand(alpineVersion = ALPINE_VERSION): string {
  return `grep -q "alpinelinux.org" /etc/apk/repositories 2>/dev/null || ${buildRepoWriteCommand(alpineVersion)}`;
}

/**
 * Build the one-line POSIX shell command run after first root login.
 * Any background job MUST be last so we never emit invalid "&;".
 */
export function buildLinuxInitCommand(
  hasRelay: boolean,
  alpineVersion = ALPINE_VERSION,
): string {
  const cmds: string[] = [
    'modprobe virtio_net 9pnet_virtio 9p 2>/dev/null || true',
    'mkdir -p /mnt',
  ];

  if (hasRelay) {
    cmds.push(buildRepoWriteCommand(alpineVersion));
  }

  cmds.push(
    'grep -q " /mnt " /proc/mounts || mount -t 9p -o trans=virtio,version=9p2000.L host9p /mnt',
  );
  cmds.push(
    `for d in ${HOME_SUBDIRS.join(' ')}; do [ -e "/root/$d" ] || [ -L "/root/$d" ] || ln -s "/mnt${HOME_ROOT}/$d" "/root/$d"; done`,
  );
  cmds.push(`cd /mnt${HOME_ROOT}`);

  if (hasRelay) {
    cmds.push(SILENT_DHCP_JOB);
  }
  cmds.push(SHELL_READY_ECHO);

  return cmds.join('; ');
}

const APK_OK_ECHO = 'printf "AKOS_APK""_OK\\n"';
const APK_ERR_ECHO = 'printf "AKOS_APK""_ERR\\n"';

export function buildBringUpNetworkCommand(alpineVersion = ALPINE_VERSION): string {
  return `${buildRepoEnsureCommand(alpineVersion)}; modprobe virtio_net 2>/dev/null || true; ip link set eth0 up; udhcpc -i eth0 -t 5 -T 2 -n && ip -4 addr show eth0 && (apk update && ${APK_OK_ECHO} || ${APK_ERR_ECHO})`;
}

export function buildEnableNetworkCommand(alpineVersion = ALPINE_VERSION): string {
  return `${buildRepoEnsureCommand(alpineVersion)}; (ip link set eth0 up 2>/dev/null && udhcpc -q -i eth0 -t 4 -T 2 -n >/dev/null 2>&1 && ip -4 addr show eth0 | grep inet && (ls /var/cache/apk/APKINDEX* >/dev/null 2>&1 && ${APK_OK_ECHO} || (apk update >/dev/null 2>&1 && ${APK_OK_ECHO} || ${APK_ERR_ECHO}))) &`;
}

export function buildDisableNetworkCommand(): string {
  return 'ip link set eth0 down 2>/dev/null || true';
}

/**
 * Lightweight wake-up script sent after restoring a pre-booted v86 state snapshot.
 * Kernel modules and /etc/apk/repositories are already baked into the snapshot.
 */
export function buildWakeupCommand(hasRelay: boolean): string {
  const cmds: string[] = [
    'grep -q " /mnt " /proc/mounts || mount -t 9p -o trans=virtio,version=9p2000.L host9p /mnt',
    `for d in ${HOME_SUBDIRS.join(' ')}; do [ -e "/root/$d" ] || [ -L "/root/$d" ] || ln -s "/mnt${HOME_ROOT}/$d" "/root/$d"; done`,
    `cd /mnt${HOME_ROOT}`,
  ];
  if (hasRelay) {
    cmds.push(SILENT_DHCP_JOB);
  }
  cmds.push(SHELL_READY_ECHO);
  return cmds.join('; ');
}

export function normalizeRelayProbeUrl(relayUrl: string): string | null {
  const trimmed = relayUrl.trim();
  if (!trimmed || trimmed === 'fetch') return null;
  if (trimmed.startsWith('wisps://')) {
    return `wss://${trimmed.slice('wisps://'.length)}`;
  }
  if (trimmed.startsWith('wisp://')) {
    return `ws://${trimmed.slice('wisp://'.length)}`;
  }
  if (trimmed.startsWith('wss://') || trimmed.startsWith('ws://')) {
    return trimmed;
  }
  return null;
}
