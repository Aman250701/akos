import {
  Activity,
  Calculator,
  Clock,
  Code2,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Palette,
  Puzzle,
  Settings,
  Terminal,
} from 'lucide-react';
import { getAppManifest } from '../kernel/appRegistry';
import type { AppId, VfsNode } from '../kernel/types';

interface AppIconProps {
  appId: AppId;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const GLYPH_MAP: Record<AppId, typeof FolderOpen> = {
  explorer: FolderOpen,
  terminal: Terminal,
  editor: FileText,
  playground: Code2,
  paint: Palette,
  gallery: ImageIcon,
  calculator: Calculator,
  clock: Clock,
  browser: Globe,
  tasks: Activity,
  store: Puzzle,
  settings: Settings,
};

const ICON_PX: Record<NonNullable<AppIconProps['size']>, number> = {
  xs: 13,
  sm: 18,
  md: 24,
  lg: 28,
};

export function AppIcon({ appId, size = 'md', className = '' }: AppIconProps) {
  const manifest = getAppManifest(appId);
  const Glyph = GLYPH_MAP[appId];
  return (
    <span
      className={`app-icon app-icon--${size} ${className}`}
      style={{ background: manifest.accentGradient }}
      aria-hidden="true"
    >
      <Glyph size={ICON_PX[size]} strokeWidth={2} />
    </span>
  );
}

/** Layered modern OS folder SVG (crisp tab + glossy front flap + shadow) */
export function FolderGraphic({ size = 46 }: { size?: number }) {
  const id = `akos-fld-${size}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className="folder-graphic"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}-back`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
        <linearGradient id={`${id}-front`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#60d5ff" />
          <stop offset="55%" stopColor="#0ea5e9" />
          <stop offset="100%" stopColor="#0369a1" />
        </linearGradient>
      </defs>
      {/* Back tab & body */}
      <path
        d="M6 16a6 6 0 0 1 6-6h13.2a5 5 0 0 1 3.7 1.6L32.8 16H52a6 6 0 0 1 6 6v26a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6V16Z"
        fill={`url(#${id}-back)`}
      />
      {/* Subtle paper peek inside folder */}
      <rect x="11" y="19" width="42" height="10" rx="2.5" fill="rgba(255,255,255,0.68)" />
      {/* Front glossy flap */}
      <path
        d="M5 26.5A4.5 4.5 0 0 1 9.5 22h45a4.5 4.5 0 0 1 4.5 4.5V48a6.5 6.5 0 0 1-6.5 6.5h-41A6.5 6.5 0 0 1 5 48V26.5Z"
        fill={`url(#${id}-front)`}
      />
      {/* Top specular highlight */}
      <path
        d="M9.5 22.8h45a3.7 3.7 0 0 1 3.6 3"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth="1.2"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Distinct Recycle Bin icon tile matching AppIcon visual weight */
export function TrashIconTile({ itemCount = 0 }: { itemCount?: number }) {
  const hasItems = itemCount > 0;
  return (
    <span
      className={`app-icon app-icon--lg trash-tile ${hasItems ? 'trash-tile--full' : ''}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" width="32" height="32">
        {/* Lid */}
        <path
          d="M17 17h30M25 17v-3.5a2.5 2.5 0 0 1 2.5-2.5h9a2.5 2.5 0 0 1 2.5 2.5V17"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        {/* Paper peek if non-empty */}
        {hasItems && (
          <>
            <path d="M23 19l4-7 7 3-2 4z" fill="rgba(255,255,255,0.88)" />
            <path d="M34 19l5-6 4 4-2 2z" fill="rgba(226,232,240,0.8)" />
          </>
        )}
        {/* Tapered bin body */}
        <path
          d="M20 21h24l-2.3 29.2a4 4 0 0 1-4 3.8H26.3a4 4 0 0 1-4-3.8L20 21Z"
          fill={hasItems ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.16)'}
          stroke="currentColor"
          strokeWidth="3.6"
          strokeLinejoin="round"
        />
        {/* Vertical ribs */}
        <path
          d="M27.5 28v18M32 28v18M36.5 28v18"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          opacity="0.88"
        />
      </svg>
      {hasItems && <span className="trash-tile__badge">{Math.min(itemCount, 99)}</span>}
    </span>
  );
}

export function FileTypeIcon({
  node,
  size = 18,
}: {
  node: Pick<VfsNode, 'type' | 'name' | 'mimeType'>;
  size?: number;
}) {
  if (node.type === 'directory') {
    return <FolderGraphic size={size} />;
  }
  const lower = node.name.toLowerCase();
  if (node.mimeType.startsWith('image/') || /\.(png|jpg|jpeg|webp|gif|svg)$/.test(lower)) {
    return <FileImage size={size} className="vfs-icon vfs-icon--img" />;
  }
  if (lower.endsWith('.json')) {
    return <FileJson size={size} className="vfs-icon vfs-icon--json" />;
  }
  if (/\.(js|ts|tsx|jsx|css|html|sh|py|c|h)$/.test(lower)) {
    return <FileCode2 size={size} className="vfs-icon vfs-icon--code" />;
  }
  return <FileText size={size} className="vfs-icon vfs-icon--text" />;
}
