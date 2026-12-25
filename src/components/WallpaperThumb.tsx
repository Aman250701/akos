import { useEffect, useState } from 'react';
import { kernel } from '../kernel/kernel';
import type { VfsNode } from '../kernel/types';

interface WallpaperThumbProps {
  node: VfsNode;
  active: boolean;
  onSelect: () => void;
}

export function WallpaperThumb({ node, active, onSelect }: WallpaperThumbProps) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let created: string | null = null;
    if (node.hasBlob) {
      void kernel.vfs.readBlob(node.path).then((blob) => {
        if (cancelled || !blob) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      });
    } else if (node.content?.startsWith('data:')) {
      setUrl(node.content);
    }
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [node.path, node.hasBlob, node.content, node.updatedAt]);

  return (
    <button
      type="button"
      className={`wp-card ${active ? 'active' : ''}`}
      onClick={onSelect}
      title={node.path}
    >
      <div
        className="wp-card__preview wp-card__preview--img"
        style={url ? { backgroundImage: `url("${url}")` } : undefined}
      />
      <div className="wp-card__label">{node.name}</div>
    </button>
  );
}
