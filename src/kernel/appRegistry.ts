import type { AppId, AppManifest } from './types';

export const APP_MANIFESTS: AppManifest[] = [
  {
    id: 'explorer',
    name: 'File Explorer',
    shortName: 'Files',
    description: 'Browse, organize, and import files into the persistent AKOS VFS.',
    category: 'system',
    defaultSize: { width: 820, height: 520 },
    minSize: { width: 520, height: 360 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: true,
    accentGradient: 'linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)',
  },
  {
    id: 'terminal',
    name: 'Terminal',
    shortName: 'Terminal',
    description: 'Interactive AKOS shell with pipes, redirection, and Linux subsystem adapter.',
    category: 'system',
    defaultSize: { width: 760, height: 470 },
    minSize: { width: 460, height: 300 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: true,
    accentGradient: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
  },
  {
    id: 'editor',
    name: 'Notes & Code',
    shortName: 'Editor',
    description: 'Edit text, code, and Markdown files stored in AKOS with live preview.',
    category: 'productivity',
    defaultSize: { width: 840, height: 550 },
    minSize: { width: 460, height: 340 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: true,
    accentGradient: 'linear-gradient(135deg, #fbbf24 0%, #f97316 100%)',
  },
  {
    id: 'playground',
    name: 'Web Playground',
    shortName: 'Playground',
    description: 'Live sandboxed HTML/CSS/JS editor connected to /home/user/Documents/projects.',
    category: 'productivity',
    defaultSize: { width: 920, height: 560 },
    minSize: { width: 620, height: 400 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #818cf8 0%, #ec4899 100%)',
  },
  {
    id: 'paint',
    name: 'Canvas Studio',
    shortName: 'Paint',
    description: 'Multi-layer studio with pencil, brush, eraser reticle, fill, shapes, text, and PNG/JPG export.',
    category: 'creative',
    defaultSize: { width: 960, height: 610 },
    minSize: { width: 560, height: 400 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #f472b6 0%, #a855f7 100%)',
  },
  {
    id: 'gallery',
    name: 'Gallery & Media',
    shortName: 'Media',
    description: 'Browse images in /home/user/Pictures and play imported audio or video files.',
    category: 'creative',
    defaultSize: { width: 840, height: 540 },
    minSize: { width: 540, height: 380 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #fb7185 0%, #f59e0b 100%)',
  },
  {
    id: 'calculator',
    name: 'Calculator',
    shortName: 'Calc',
    description: 'Basic and scientific calculator with history tape and keyboard input.',
    category: 'utilities',
    defaultSize: { width: 344, height: 524 },
    minSize: { width: 290, height: 430 },
    singleton: true,
    pinnedToDock: true,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #34d399 0%, #0d9488 100%)',
  },
  {
    id: 'clock',
    name: 'Clock & Timer',
    shortName: 'Clock',
    description: 'Live clock, Pomodoro focus timer, countdown, and stopwatch with chime.',
    category: 'utilities',
    defaultSize: { width: 420, height: 470 },
    minSize: { width: 340, height: 390 },
    singleton: true,
    pinnedToDock: false,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #f59e0b 0%, #ef4444 100%)',
  },
  {
    id: 'browser',
    name: 'Browser',
    shortName: 'Browser',
    description: 'Tabbed lightweight browser for local HTML/MD/PDF docs, bookmarks, and embeddable sites.',
    category: 'productivity',
    defaultSize: { width: 920, height: 590 },
    minSize: { width: 520, height: 380 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #0ea5e9 0%, #6366f1 100%)',
  },
  {
    id: 'tasks',
    name: 'Task Manager',
    shortName: 'Tasks',
    description: 'Monitor active processes, kernel mounts, and browser system resources.',
    category: 'system',
    defaultSize: { width: 740, height: 490 },
    minSize: { width: 520, height: 360 },
    singleton: true,
    pinnedToDock: true,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #2dd4bf 0%, #0284c7 100%)',
  },
  {
    id: 'store',
    name: 'App Store & SDK',
    shortName: 'Plugins',
    description: 'Install, build, and launch sandboxed iframe plugins with the AKOS postMessage SDK.',
    category: 'system',
    defaultSize: { width: 780, height: 520 },
    minSize: { width: 540, height: 380 },
    singleton: false,
    pinnedToDock: true,
    desktopIcon: false,
    accentGradient: 'linear-gradient(135deg, #a78bfa 0%, #6366f1 100%)',
  },
  {
    id: 'settings',
    name: 'Settings',
    shortName: 'Settings',
    description: 'Customize wallpapers, themes, storage backups, and kernel options.',
    category: 'system',
    defaultSize: { width: 760, height: 520 },
    minSize: { width: 540, height: 380 },
    singleton: true,
    pinnedToDock: true,
    desktopIcon: true,
    accentGradient: 'linear-gradient(135deg, #94a3b8 0%, #475569 100%)',
  },
];

export const APP_MAP: Record<AppId, AppManifest> = Object.fromEntries(
  APP_MANIFESTS.map((m) => [m.id, m]),
) as Record<AppId, AppManifest>;

export function getAppManifest(id: AppId): AppManifest {
  return APP_MAP[id];
}

export function resolveAppForFile(path: string): AppId {
  const lower = path.toLowerCase();
  if (isImageFile(lower) || isAudioFile(lower) || isVideoFile(lower) || isPdfFile(lower)) {
    return 'gallery';
  }
  return 'editor';
}

export function isPdfFile(path: string): boolean {
  return /\.pdf$/i.test(path);
}

export function isAudioFile(path: string): boolean {
  return /\.(mp3|wav|ogg|m4a|flac)$/i.test(path);
}

export function isVideoFile(path: string): boolean {
  return /\.(mp4|webm|mov)$/i.test(path);
}

export function isImageFile(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.gif') ||
    lower.endsWith('.svg')
  );
}
