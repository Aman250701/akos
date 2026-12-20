import {
  Activity,
  Calculator,
  Code2,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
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

const GLYPH_MAP: Record<AppId, typeof Folder> = {
  explorer: FolderOpen,
  terminal: Terminal,
  editor: FileText,
  playground: Code2,
  paint: Palette,
  gallery: ImageIcon,
  calculator: Calculator,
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

export function FileTypeIcon({
  node,
  size = 18,
}: {
  node: Pick<VfsNode, 'type' | 'name' | 'mimeType'>;
  size?: number;
}) {
  if (node.type === 'directory') {
    return <Folder size={size} className="vfs-icon vfs-icon--dir" />;
  }
  const lower = node.name.toLowerCase();
  if (node.mimeType.startsWith('image/') || /\.(png|jpg|jpeg|webp|gif|svg)$/.test(lower)) {
    return <FileImage size={size} className="vfs-icon vfs-icon--img" />;
  }
  if (lower.endsWith('.json')) {
    return <FileJson size={size} className="vfs-icon vfs-icon--json" />;
  }
  if (/\.(js|ts|tsx|jsx|css|html|sh)$/.test(lower)) {
    return <FileCode2 size={size} className="vfs-icon vfs-icon--code" />;
  }
  return <FileText size={size} className="vfs-icon vfs-icon--text" />;
}
