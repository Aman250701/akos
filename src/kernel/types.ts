export type AppId =
  | 'explorer'
  | 'terminal'
  | 'editor'
  | 'playground'
  | 'paint'
  | 'gallery'
  | 'calculator'
  | 'clock'
  | 'browser'
  | 'tasks'
  | 'store'
  | 'settings';

export type AppCategory = 'system' | 'productivity' | 'utilities' | 'creative';

export interface AppLaunchArgs {
  filePath?: string;
  url?: string;
  cwd?: string;
  section?: string;
  tab?: 'shell' | 'linux';
  runCommand?: string;
  pluginId?: string;
}

export interface AppManifest {
  id: AppId;
  name: string;
  shortName: string;
  description: string;
  category: AppCategory;
  defaultSize: { width: number; height: number };
  minSize: { width: number; height: number };
  singleton: boolean;
  pinnedToDock: boolean;
  desktopIcon: boolean;
  accentGradient: string;
}

export type WindowDisplayState = 'normal' | 'minimized' | 'maximized';
export type SnapZone =
  | 'left'
  | 'right'
  | 'top'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'left-third'
  | 'center-third'
  | 'right-third'
  | null;

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState extends WindowBounds {
  id: string;
  appId: AppId;
  pid: number;
  title: string;
  minWidth: number;
  minHeight: number;
  zIndex: number;
  state: WindowDisplayState;
  snapZone: SnapZone;
  prevBounds: WindowBounds | null;
  pinned?: boolean;
  workspace: number;
  launchArgs?: AppLaunchArgs;
}

export type ProcessStatus = 'running' | 'sleeping' | 'terminated';

export interface ProcessInfo {
  pid: number;
  ppid: number;
  appId: AppId | 'kernel' | 'linux';
  name: string;
  command: string;
  user: string;
  windowId?: string;
  status: ProcessStatus;
  startedAt: number;
  allocatedRamMb?: number;
  system: boolean;
}

export type VfsNodeType = 'file' | 'directory';

export interface VfsNode {
  path: string;
  name: string;
  type: VfsNodeType;
  parentPath: string | null;
  size: number;
  mimeType: string;
  content?: string;
  hasBlob?: boolean;
  createdAt: number;
  updatedAt: number;
  mode: string;
}

export interface MountEntry {
  mountPoint: string;
  fsType: string;
  source: string;
  status: 'mounted' | 'planned';
  description: string;
}

export type ThemeMode = 'dark' | 'light';
export type AccentId = 'sky' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet';
export type WallpaperId =
  | 'aurora'
  | 'midnight'
  | 'dune'
  | 'ocean'
  | 'graphite'
  | 'daylight';

export interface OsSettings {
  theme: ThemeMode;
  accent: AccentId;
  wallpaper: WallpaperId;
  customWallpaperPath?: string | null;
  customWallpaperFit?: 'cover' | 'contain';
  glassBlur: boolean;
  dockSize: 'compact' | 'normal' | 'large';
  showDesktopIcons: boolean;
  showDesktopWidgets?: boolean;
  showClockSeconds: boolean;
  username: string;
  hostname: string;
  bootAnimation: boolean;
  autoBootLinux: boolean;
  restoreSession: boolean;
  doNotDisturb?: boolean;
  enableAltSnap?: boolean;
  launcherShortcut?: 'both' | 'ctrl+k' | 'alt+space';
  customShortcuts?: {
    terminal?: string;
    wsPrev?: string;
    wsNext?: string;
  };
  desktopShortcuts?: AppId[];
  pinnedApps?: AppId[];
  favoriteApps?: AppId[];
  tiledWorkspaces?: number[];
}

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error';

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  level: NotificationLevel;
  createdAt: number;
  appId?: AppId;
}

export interface BootLogLine {
  ts: string;
  tag: string;
  message: string;
  status: 'ok' | 'info';
}

export interface ContextMenuEntry {
  id: string;
  label: string;
  icon?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  dividerBefore?: boolean;
  submenu?: ContextMenuEntry[];
  onSelect?: () => void;
}

export interface KernelEventMap {
  'vfs:change': {
    path: string;
    prevPath?: string;
    op: 'write' | 'mkdir' | 'delete' | 'rename' | 'copy' | 'reset';
    source?: 'guest';
  };
  'proc:change': { processes: ProcessInfo[] };
  'settings:change': { settings: OsSettings };
  'notification:push': NotificationItem;
  'boot:replay': undefined;
}
