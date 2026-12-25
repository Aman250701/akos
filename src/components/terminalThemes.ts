import type { ITheme } from '@xterm/xterm';
import type { ThemeMode } from '../kernel/types';

export type TerminalSchemeId =
  | 'auto'
  | 'akos-dark'
  | 'tokyo-night'
  | 'solarized-light'
  | 'matrix';

export type TerminalFontId = 'cascadia' | 'jetbrains' | 'fira' | 'mono';

export const TERMINAL_SCHEMES: Array<{ id: TerminalSchemeId; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'akos-dark', label: 'AKOS Dark' },
  { id: 'tokyo-night', label: 'Tokyo Night' },
  { id: 'solarized-light', label: 'Solarized Light' },
  { id: 'matrix', label: 'Matrix Green' },
];

export const TERMINAL_FONTS: Array<{ id: TerminalFontId; label: string; stack: string }> = [
  {
    id: 'cascadia',
    label: 'Cascadia',
    stack: "'Cascadia Code', 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
  },
  {
    id: 'jetbrains',
    label: 'JetBrains',
    stack: "'JetBrains Mono', 'Cascadia Code', ui-monospace, Menlo, Consolas, monospace",
  },
  {
    id: 'fira',
    label: 'Fira Code',
    stack: "'Fira Code', 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
  },
  {
    id: 'mono',
    label: 'System Mono',
    stack: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
];

const THEMES: Record<Exclude<TerminalSchemeId, 'auto'>, ITheme> = {
  'akos-dark': {
    background: '#060a12',
    foreground: '#e2e8f0',
    cursor: '#38bdf8',
    selectionBackground: 'rgba(56, 189, 248, 0.28)',
    black: '#0f172a',
    red: '#fb7185',
    green: '#34d399',
    yellow: '#fbbf24',
    blue: '#38bdf8',
    magenta: '#c084fc',
    cyan: '#2dd4bf',
    white: '#f1f5f9',
  },
  'tokyo-night': {
    background: '#1a1b26',
    foreground: '#c0caf5',
    cursor: '#7aa2f7',
    selectionBackground: 'rgba(122, 162, 247, 0.3)',
    black: '#15161e',
    red: '#f7768e',
    green: '#9ece6a',
    yellow: '#e0af68',
    blue: '#7aa2f7',
    magenta: '#bb9af7',
    cyan: '#7dcfff',
    white: '#a9b1d6',
  },
  'solarized-light': {
    background: '#fdf6e3',
    foreground: '#475569',
    cursor: '#268bd2',
    selectionBackground: 'rgba(38, 139, 210, 0.2)',
    black: '#073642',
    red: '#dc322f',
    green: '#658b00',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
  },
  matrix: {
    background: '#030804',
    foreground: '#4ade80',
    cursor: '#86efac',
    selectionBackground: 'rgba(74, 222, 128, 0.25)',
    black: '#052e16',
    red: '#f87171',
    green: '#22c55e',
    yellow: '#a3e635',
    blue: '#38bdf8',
    magenta: '#4ade80',
    cyan: '#2dd4bf',
    white: '#dcfce7',
  },
};

export function resolveTerminalTheme(scheme: TerminalSchemeId, systemTheme: ThemeMode): ITheme {
  if (scheme === 'auto') {
    return systemTheme === 'light' ? THEMES['solarized-light'] : THEMES['akos-dark'];
  }
  return THEMES[scheme];
}

export function resolveTerminalFont(fontId: TerminalFontId): string {
  return TERMINAL_FONTS.find((f) => f.id === fontId)?.stack ?? TERMINAL_FONTS[0].stack;
}
