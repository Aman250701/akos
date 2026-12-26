import type { AccentId, OsSettings, WallpaperId } from './types';

export interface AccentPreset {
  id: AccentId;
  label: string;
  primary: string;
  hover: string;
  soft: string;
  glow: string;
  /** High-contrast accent foreground for text/icons on dark surfaces */
  textDark: string;
  /** High-contrast accent foreground for text/icons on light surfaces */
  textLight: string;
  /** Foreground color rendered on top of solid --accent button fills */
  inkDark: string;
  inkLight: string;
}

export interface WallpaperPreset {
  id: WallpaperId;
  label: string;
  subtitle: string;
  background: string;
  recommendedTheme: 'dark' | 'light';
}

export const ACCENTS: Record<AccentId, AccentPreset> = {
  sky: {
    id: 'sky',
    label: 'Sky',
    primary: '#38bdf8',
    hover: '#7dd3fc',
    soft: 'rgba(56, 189, 248, 0.13)',
    glow: 'rgba(56, 189, 248, 0.28)',
    textDark: '#7dd3fc',
    textLight: '#0369a1',
    inkDark: '#06131f',
    inkLight: '#06131f',
  },
  indigo: {
    id: 'indigo',
    label: 'Indigo',
    primary: '#818cf8',
    hover: '#a5b4fc',
    soft: 'rgba(129, 140, 248, 0.14)',
    glow: 'rgba(129, 140, 248, 0.3)',
    textDark: '#a5b4fc',
    textLight: '#4338ca',
    inkDark: '#0b1024',
    inkLight: '#ffffff',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    primary: '#34d399',
    hover: '#6ee7b7',
    soft: 'rgba(52, 211, 153, 0.13)',
    glow: 'rgba(52, 211, 153, 0.26)',
    textDark: '#6ee7b7',
    textLight: '#047857',
    inkDark: '#041f15',
    inkLight: '#041f15',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    primary: '#fbbf24',
    hover: '#fcd34d',
    soft: 'rgba(251, 191, 36, 0.13)',
    glow: 'rgba(251, 191, 36, 0.24)',
    textDark: '#fcd34d',
    textLight: '#b45309',
    inkDark: '#231603',
    inkLight: '#231603',
  },
  rose: {
    id: 'rose',
    label: 'Rose',
    primary: '#fb7185',
    hover: '#fda4af',
    soft: 'rgba(251, 113, 133, 0.13)',
    glow: 'rgba(251, 113, 133, 0.26)',
    textDark: '#fda4af',
    textLight: '#be123c',
    inkDark: '#26070d',
    inkLight: '#26070d',
  },
  violet: {
    id: 'violet',
    label: 'Violet',
    primary: '#c084fc',
    hover: '#d8b4fe',
    soft: 'rgba(192, 132, 252, 0.14)',
    glow: 'rgba(192, 132, 252, 0.28)',
    textDark: '#d8b4fe',
    textLight: '#7e22ce',
    inkDark: '#1c092c',
    inkLight: '#1c092c',
  },
};

export const WALLPAPERS: Record<WallpaperId, WallpaperPreset> = {
  aurora: {
    id: 'aurora',
    label: 'Aurora Mesh',
    subtitle: 'Deep slate with cyan & indigo horizon',
    recommendedTheme: 'dark',
    background: [
      'radial-gradient(ellipse 80% 55% at 15% 12%, rgba(56, 189, 248, 0.28) 0%, transparent 60%)',
      'radial-gradient(ellipse 70% 55% at 88% 20%, rgba(99, 102, 241, 0.28) 0%, transparent 60%)',
      'radial-gradient(ellipse 75% 60% at 52% 96%, rgba(16, 185, 129, 0.2) 0%, transparent 65%)',
      'linear-gradient(155deg, #070b14 0%, #0d1526 48%, #090e1a 100%)',
    ].join(', '),
  },
  midnight: {
    id: 'midnight',
    label: 'Obsidian Night',
    subtitle: 'Minimal carbon violet glow',
    recommendedTheme: 'dark',
    background: [
      'radial-gradient(ellipse 65% 50% at 78% 18%, rgba(139, 92, 246, 0.25) 0%, transparent 60%)',
      'radial-gradient(ellipse 55% 45% at 22% 85%, rgba(59, 130, 246, 0.18) 0%, transparent 60%)',
      'linear-gradient(180deg, #05060b 0%, #0c0e18 55%, #07080f 100%)',
    ].join(', '),
  },
  ocean: {
    id: 'ocean',
    label: 'Deep Trench',
    subtitle: 'Teal pelagic light shafts',
    recommendedTheme: 'dark',
    background: [
      'radial-gradient(ellipse 80% 50% at 25% 0%, rgba(45, 212, 191, 0.28) 0%, transparent 65%)',
      'radial-gradient(ellipse 70% 55% at 80% 80%, rgba(14, 165, 233, 0.26) 0%, transparent 65%)',
      'linear-gradient(160deg, #04131c 0%, #082032 50%, #04111b 100%)',
    ].join(', '),
  },
  dune: {
    id: 'dune',
    label: 'Amber Dusk',
    subtitle: 'Warm horizon over basalt',
    recommendedTheme: 'dark',
    background: [
      'radial-gradient(ellipse 75% 50% at 72% 24%, rgba(251, 146, 60, 0.28) 0%, transparent 58%)',
      'radial-gradient(ellipse 65% 50% at 24% 78%, rgba(244, 63, 94, 0.2) 0%, transparent 62%)',
      'linear-gradient(165deg, #120c11 0%, #1c1318 48%, #0e0b10 100%)',
    ].join(', '),
  },
  graphite: {
    id: 'graphite',
    label: 'Graphite Studio',
    subtitle: 'Clean neutral matte surface',
    recommendedTheme: 'dark',
    background: [
      'radial-gradient(circle at 50% 0%, rgba(148, 163, 184, 0.16) 0%, transparent 55%)',
      'linear-gradient(180deg, #181a20 0%, #101216 100%)',
    ].join(', '),
  },
  daylight: {
    id: 'daylight',
    label: 'Daylight Mist',
    subtitle: 'Airy silver glass for light mode',
    recommendedTheme: 'light',
    background: [
      'radial-gradient(ellipse 75% 55% at 15% 18%, rgba(56, 189, 248, 0.26) 0%, transparent 60%)',
      'radial-gradient(ellipse 65% 55% at 86% 24%, rgba(167, 139, 250, 0.24) 0%, transparent 60%)',
      'radial-gradient(ellipse 70% 50% at 50% 95%, rgba(52, 211, 153, 0.2) 0%, transparent 60%)',
      'linear-gradient(145deg, #eef4fb 0%, #e4eaf4 50%, #edf1f8 100%)',
    ].join(', '),
  },
};

export interface ThemePack {
  id: string;
  label: string;
  subtitle: string;
  theme: 'dark' | 'light';
  accent: AccentId;
  wallpaper: WallpaperId;
  terminalScheme: 'akos-dark' | 'tokyo-night' | 'solarized-light' | 'matrix';
  swatch: string;
}

export const THEME_PACKS: ThemePack[] = [
  {
    id: 'obsidian',
    label: 'Obsidian',
    subtitle: 'Default deep slate + sky accent',
    theme: 'dark',
    accent: 'sky',
    wallpaper: 'aurora',
    terminalScheme: 'akos-dark',
    swatch: 'linear-gradient(135deg, #0d1526 0%, #38bdf8 100%)',
  },
  {
    id: 'nord',
    label: 'Nord Ocean',
    subtitle: 'Pelagic teal + indigo calm',
    theme: 'dark',
    accent: 'indigo',
    wallpaper: 'ocean',
    terminalScheme: 'tokyo-night',
    swatch: 'linear-gradient(135deg, #082032 0%, #818cf8 100%)',
  },
  {
    id: 'catppuccin',
    label: 'Catppuccin',
    subtitle: 'Midnight violet + rose highlights',
    theme: 'dark',
    accent: 'violet',
    wallpaper: 'midnight',
    terminalScheme: 'tokyo-night',
    swatch: 'linear-gradient(135deg, #0c0e18 0%, #c084fc 100%)',
  },
  {
    id: 'daylight',
    label: 'Daylight Mist',
    subtitle: 'Airy silver glass + solarized light',
    theme: 'light',
    accent: 'sky',
    wallpaper: 'daylight',
    terminalScheme: 'solarized-light',
    swatch: 'linear-gradient(135deg, #eef4fb 0%, #38bdf8 100%)',
  },
  {
    id: 'matrix',
    label: 'Matrix',
    subtitle: 'Carbon graphite + emerald terminal',
    theme: 'dark',
    accent: 'emerald',
    wallpaper: 'graphite',
    terminalScheme: 'matrix',
    swatch: 'linear-gradient(135deg, #052e16 0%, #34d399 100%)',
  },
];

export const DEFAULT_SETTINGS: OsSettings = {
  theme: 'dark',
  accent: 'sky',
  wallpaper: 'aurora',
  glassBlur: true,
  dockSize: 'normal',
  showDesktopIcons: true,
  showClockSeconds: false,
  username: 'user',
  hostname: 'akos-web',
  bootAnimation: true,
  autoBootLinux: true,
  restoreSession: true,
  doNotDisturb: false,
  enableAltSnap: true,
  launcherShortcut: 'both',
};

export function mergeSettingsPatch(
  current: OsSettings,
  patch: Partial<OsSettings>,
): OsSettings {
  const next: OsSettings = { ...current, ...patch };
  // Keep wallpaper matched when toggling theme without an explicit wallpaper choice
  if (patch.theme && !patch.wallpaper) {
    if (patch.theme === 'light') {
      next.wallpaper = 'daylight';
    } else if (patch.theme === 'dark' && current.wallpaper === 'daylight') {
      next.wallpaper = 'aurora';
    }
  }
  return next;
}

export function applyThemeToDocument(settings: OsSettings): void {
  const root = document.documentElement;
  const accent = ACCENTS[settings.accent] ?? ACCENTS.sky;
  const isLight = settings.theme === 'light';
  root.dataset.theme = settings.theme;
  root.dataset.blur = settings.glassBlur ? 'on' : 'off';
  root.dataset.dock = settings.dockSize;
  root.style.setProperty('--accent', isLight ? accent.textLight === '#4338ca' ? '#4f46e5' : accent.primary : accent.primary);
  root.style.setProperty('--accent-hover', accent.hover);
  root.style.setProperty('--accent-soft', isLight ? accent.soft.replace(/0\.\d+\)$/, '0.11)') : accent.soft);
  root.style.setProperty('--accent-glow', accent.glow);
  root.style.setProperty('--accent-text', isLight ? accent.textLight : accent.textDark);
  root.style.setProperty('--accent-ink', isLight ? accent.inkLight : accent.inkDark);
}
