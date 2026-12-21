import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Film,
  Grid2x2,
  Music2,
  Palette,
  Pause,
  Play,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { isAudioFile, isImageFile, isPdfFile, isVideoFile } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import {
  basenameLocalPath,
  downloadLocalFileToHost,
  isLocalPath,
  readLocalFileBlob,
} from '../kernel/localMount';
import type { VfsNode, WindowState } from '../kernel/types';
import {
  TRASH_DIR,
  downloadVfsNodeToHost,
  formatBytes,
  importHostFilesToVfs,
  vfsContentToBlob,
} from '../kernel/vfs';

interface GalleryProps {
  win: WindowState;
  vfsVersion: number;
}

type FilterKind = 'all' | 'image' | 'audio' | 'video' | 'pdf';

export function Gallery({ win, vfsVersion }: GalleryProps) {
  const [filter, setFilter] = useState<FilterKind>('all');
  const [activePath, setActivePath] = useState<string | null>(win.launchArgs?.filePath ?? null);
  const [zoom, setZoom] = useState(1);
  const [slideshow, setSlideshow] = useState(false);
  const [localBlob, setLocalBlob] = useState<{
    path: string;
    url: string;
    name: string;
    size: number;
  } | null>(null);
  const [vfsBlobUrl, setVfsBlobUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const items = useMemo<VfsNode[]>(() => {
    const all = kernel.vfs
      .walk('/home/user')
      .filter(
        (n) =>
          n.type === 'file' &&
          !n.path.startsWith(`${TRASH_DIR}`) &&
          (isImageFile(n.path) || isAudioFile(n.path) || isVideoFile(n.path) || isPdfFile(n.path)),
      );
    if (filter === 'image') return all.filter((n) => isImageFile(n.path));
    if (filter === 'audio') return all.filter((n) => isAudioFile(n.path));
    if (filter === 'video') return all.filter((n) => isVideoFile(n.path));
    if (filter === 'pdf') return all.filter((n) => isPdfFile(n.path));
    return all;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vfsVersion, filter]);

  const activeIsLocal = isLocalPath(activePath);
  const activeIdx = !activeIsLocal && activePath ? items.findIndex((n) => n.path === activePath) : -1;
  const activeNode = activeIdx >= 0 ? items[activeIdx] : null;
  const displayPath = activeIsLocal ? activePath : activeNode?.path ?? null;
  const displayName = activeIsLocal
    ? basenameLocalPath(activePath!)
    : activeNode?.name ?? '';
  const displaySize = activeIsLocal
    ? localBlob?.path === activePath
      ? localBlob.size
      : 0
    : activeNode?.size ?? 0;

  useEffect(() => {
    if (!activeIsLocal || !activePath) {
      setLocalBlob((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return null;
      });
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    void readLocalFileBlob(activePath)
      .then((res) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(res.blob);
        setLocalBlob((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { path: activePath, url: createdUrl!, name: res.name, size: res.size };
        });
      })
      .catch((err) => {
        if (!cancelled) {
          kernel.notify('Open failed', err instanceof Error ? err.message : String(err), 'error', 'gallery');
        }
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [activeIsLocal, activePath]);

  useEffect(() => {
    if (!activeNode || !isPdfFile(activeNode.path)) {
      setVfsBlobUrl(null);
      return;
    }
    const url = URL.createObjectURL(vfsContentToBlob(activeNode));
    setVfsBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [activeNode]);

  const activeMediaSrc = activeIsLocal
    ? localBlob?.path === activePath
      ? localBlob.url
      : ''
    : activeNode && isPdfFile(activeNode.path)
      ? vfsBlobUrl ?? ''
      : activeNode?.content ?? '';

  useEffect(() => {
    if (!slideshow || !activeNode || items.length < 2) return;
    const id = window.setInterval(() => {
      const next = items[(activeIdx + 1) % items.length];
      if (next && isImageFile(next.path)) {
        setActivePath(next.path);
        setZoom(1);
      }
    }, 3000);
    return () => window.clearInterval(id);
  }, [slideshow, activeNode, activeIdx, items]);

  const step = (delta: number) => {
    if (items.length === 0) return;
    const nextIdx = (activeIdx + delta + items.length) % items.length;
    setActivePath(items[nextIdx].path);
    setZoom(1);
  };

  const handleImport = async (files: FileList) => {
    const count = await importHostFilesToVfs(kernel.vfs, '/home/user/Pictures', files);
    kernel.notify(
      'Media imported',
      `Added ${count} file${count === 1 ? '' : 's'} to /home/user/Pictures.`,
      'success',
      'gallery',
    );
  };

  return (
    <div
      className="gallery"
      tabIndex={0}
      onKeyDown={(e) => {
        if (!activeNode) return;
        if (e.key === 'ArrowRight') step(1);
        else if (e.key === 'ArrowLeft') step(-1);
        else if (e.key === 'Escape') {
          setActivePath(null);
          setSlideshow(false);
        }
      }}
    >
      <div className="gallery__toolbar">
        {displayPath ? (
          <button
            type="button"
            className="tool-btn"
            onClick={() => {
              setActivePath(null);
              setSlideshow(false);
              setZoom(1);
            }}
          >
            <Grid2x2 size={14} />
            <span>All Media</span>
          </button>
        ) : (
          <div className="seg-toggle">
            {(['all', 'image', 'audio', 'video', 'pdf'] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={filter === k ? 'active' : ''}
                onClick={() => setFilter(k)}
              >
                {k === 'pdf' ? 'PDF' : k}
              </button>
            ))}
          </div>
        )}

        <div className="explorer__spacer" />

        {displayPath && isImageFile(displayPath) && (
          <>
            <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} title="Zoom out">
              <ZoomOut size={14} />
            </button>
            <span className="mono small muted">{Math.round(zoom * 100)}%</span>
            <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} title="Zoom in">
              <ZoomIn size={14} />
            </button>
            {!activeIsLocal && (
              <>
                <button
                  type="button"
                  className={`tool-btn ${slideshow ? 'tool-btn--active' : ''}`}
                  onClick={() => setSlideshow((v) => !v)}
                  title="Toggle slideshow"
                >
                  {slideshow ? <Pause size={13} /> : <Play size={13} />}
                  <span>{slideshow ? 'Pause' : 'Slideshow'}</span>
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => activeNode && kernel.openApp('paint', { filePath: activeNode.path })}
                >
                  <Palette size={13} />
                  <span>Edit</span>
                </button>
              </>
            )}
          </>
        )}

        {displayPath && (
          <>
            <button
              type="button"
              className="tool-btn"
              onClick={() => {
                if (activeIsLocal) void downloadLocalFileToHost(displayPath);
                else if (activeNode) downloadVfsNodeToHost(activeNode);
              }}
            >
              <Download size={13} />
              <span>Download</span>
            </button>
            {activeNode && (
              <button
                type="button"
                className="tool-btn tool-btn--danger"
                onClick={() => {
                  void kernel.vfs.moveToTrash(activeNode.path).then(() => {
                    setActivePath(null);
                    kernel.notify('Moved to Recycle Bin', activeNode.name, 'info', 'gallery');
                  });
                }}
              >
                <Trash2 size={13} />
              </button>
            )}
          </>
        )}

        <button type="button" className="tool-btn tool-btn--primary" onClick={() => fileRef.current?.click()}>
          <Upload size={13} />
          <span>Import</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="image/*,audio/*,video/*,application/pdf"
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void handleImport(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {displayPath ? (
        <div className="gallery__stage">
          {!activeIsLocal && items.length > 1 && (
            <button type="button" className="gallery__nav gallery__nav--prev" onClick={() => step(-1)} aria-label="Previous item">
              <ChevronLeft size={20} />
            </button>
          )}

          <div className="gallery__viewer">
            {isImageFile(displayPath) && activeMediaSrc && (
              <img
                src={activeMediaSrc}
                alt={displayName}
                className="gallery__image"
                style={{ transform: `scale(${zoom})` }}
              />
            )}
            {isAudioFile(displayPath) && activeMediaSrc && (
              <div className="gallery__audio-card">
                <Music2 size={46} className="gallery__audio-icon" />
                <div className="strong">{displayName}</div>
                <div className="muted small mono">{formatBytes(displaySize)}</div>
                <audio controls autoPlay src={activeMediaSrc} className="gallery__audio" />
              </div>
            )}
            {isVideoFile(displayPath) && activeMediaSrc && (
              <video controls autoPlay src={activeMediaSrc} className="gallery__video" />
            )}
            {isPdfFile(displayPath) && (
              activeMediaSrc ? (
                <iframe
                  src={activeMediaSrc}
                  title={displayName}
                  className="gallery__pdf"
                />
              ) : (
                <div className="explorer__empty">Loading PDF preview…</div>
              )
            )}
          </div>

          {!activeIsLocal && items.length > 1 && (
            <button type="button" className="gallery__nav gallery__nav--next" onClick={() => step(1)} aria-label="Next item">
              <ChevronRight size={20} />
            </button>
          )}
        </div>
      ) : (
        <div className="gallery__body">
          {items.length === 0 ? (
            <div className="explorer__empty">
              No media found. Click Import to add images, audio (.mp3/.wav), video (.mp4/.webm), or PDF documents.
            </div>
          ) : (
            <div className="gallery__grid">
              {items.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  className="gallery__card"
                  onClick={() => {
                    setActivePath(item.path);
                    setZoom(1);
                  }}
                >
                  <div className="gallery__thumb">
                    {isImageFile(item.path) && (
                      <img src={item.content ?? ''} alt={item.name} />
                    )}
                    {isAudioFile(item.path) && <Music2 size={32} className="gallery__media-icon" />}
                    {isVideoFile(item.path) && <Film size={32} className="gallery__media-icon" />}
                    {isPdfFile(item.path) && (
                      <div className="gallery__pdf-thumb">
                        <FileText size={32} className="gallery__media-icon" />
                        <span className="gallery__pdf-badge">PDF</span>
                      </div>
                    )}
                  </div>
                  <div className="gallery__meta">
                    <span className="gallery__name">{item.name}</span>
                    <span className="muted small mono">{formatBytes(item.size)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <footer className="editor__status">
        <span>{displayPath ? displayPath : `${items.length} media item${items.length === 1 ? '' : 's'}`}</span>
        <span className="muted">{displayPath ? formatBytes(displaySize) : 'Pictures · Documents · Downloads · Home'}</span>
      </footer>
    </div>
  );
}
