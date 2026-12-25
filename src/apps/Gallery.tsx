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
  PictureInPicture2,
  Play,
  Repeat,
  RotateCw,
  Shuffle,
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
  downloadVfsNodeToHostAsync,
  formatBytes,
  importHostFilesToVfs,
  vfsContentToBlob,
} from '../kernel/vfs';

function VfsThumbImg({ node }: { node: VfsNode }) {
  const [src, setSrc] = useState<string>(node.hasBlob ? '' : node.content ?? '');

  useEffect(() => {
    if (!node.hasBlob) {
      setSrc(node.content ?? '');
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    void kernel.vfs.readBlob(node.path).then((blob) => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [node.path, node.hasBlob, node.content, node.updatedAt]);

  return src ? <img src={src} alt={node.name} /> : null;
}

interface GalleryProps {
  win: WindowState;
  vfsVersion: number;
}

type FilterKind = 'all' | 'image' | 'audio' | 'video' | 'pdf';

export function Gallery({ win, vfsVersion }: GalleryProps) {
  const [filter, setFilter] = useState<FilterKind>('all');
  const [activePath, setActivePath] = useState<string | null>(win.launchArgs?.filePath ?? null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [slideshow, setSlideshow] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatAll, setRepeatAll] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [localBlob, setLocalBlob] = useState<{
    path: string;
    url: string;
    name: string;
    size: number;
  } | null>(null);
  const [vfsBlobUrl, setVfsBlobUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMediaError(null);
    setRotation(0);
  }, [activePath]);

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
      setLocalBlob(null);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    void readLocalFileBlob(activePath)
      .then((res) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(res.blob);
        setLocalBlob({ path: activePath, url: createdUrl, name: res.name, size: res.size });
      })
      .catch((err) => {
        if (!cancelled) {
          setMediaError(err instanceof Error ? err.message : String(err));
          kernel.notify('Open failed', err instanceof Error ? err.message : String(err), 'error', 'gallery');
        }
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [activeIsLocal, activePath]);

  useEffect(() => {
    if (!activeNode || (!isPdfFile(activeNode.path) && !activeNode.hasBlob)) {
      setVfsBlobUrl(null);
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    const load = async () => {
      const blob = activeNode.hasBlob
        ? await kernel.vfs.readBlob(activeNode.path)
        : vfsContentToBlob(activeNode);
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setVfsBlobUrl(url);
    };
    void load();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [activeNode]);

  const activeMediaSrc = activeIsLocal
    ? localBlob?.path === activePath
      ? localBlob.url
      : ''
    : activeNode && (isPdfFile(activeNode.path) || activeNode.hasBlob)
      ? vfsBlobUrl ?? ''
      : activeNode?.content ?? '';

  useEffect(() => {
    if (!slideshow || !activeNode || items.length < 2) return;
    const id = window.setInterval(() => {
      for (let offset = 1; offset <= items.length; offset++) {
        const candidate = items[(activeIdx + offset) % items.length];
        if (candidate && isImageFile(candidate.path)) {
          setActivePath(candidate.path);
          setZoom(1);
          break;
        }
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
            <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} title="Zoom out" aria-label="Zoom out">
              <ZoomOut size={14} />
            </button>
            <button
              type="button"
              className="tool-btn mono small"
              onClick={() => setZoom(1)}
              title="Reset zoom to 100%"
              aria-label="Reset zoom"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} title="Zoom in" aria-label="Zoom in">
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              title="Rotate 90° clockwise"
              aria-label="Rotate 90 degrees"
            >
              <RotateCw size={14} />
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

        {displayPath && isPdfFile(displayPath) && activeMediaSrc && (
          <a
            href={activeMediaSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="tool-btn"
            style={{ textDecoration: 'none' }}
            title="Open PDF in a browser tab (helpful on iPad/Safari)"
          >
            <span>Open in Tab</span>
          </a>
        )}

        {displayPath && (
          <>
            <button
              type="button"
              className="tool-btn"
              onClick={() => {
                if (activeIsLocal) void downloadLocalFileToHost(displayPath);
                else if (activeNode) void downloadVfsNodeToHostAsync(kernel.vfs, activeNode);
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
            {mediaError ? (
              <div className="explorer__empty">
                Could not preview {displayName}: {mediaError}. Use Download above to open it on your device.
              </div>
            ) : (
              <>
                {isImageFile(displayPath) && (
                  activeMediaSrc ? (
                    <img
                      src={activeMediaSrc}
                      alt={displayName}
                      className="gallery__image"
                      style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }}
                      onError={() => setMediaError('Unsupported or corrupted image data')}
                    />
                  ) : (
                    <div className="explorer__empty">Loading image…</div>
                  )
                )}
                {isAudioFile(displayPath) && (
                  activeMediaSrc ? (
                    <div className="gallery__audio-card">
                      <Music2 size={46} className="gallery__audio-icon" />
                      <div className="strong">{displayName}</div>
                      <div className="muted small mono">{formatBytes(displaySize)}</div>
                      <audio
                        controls
                        autoPlay
                        src={activeMediaSrc}
                        className="gallery__audio"
                        onError={() => setMediaError('Unsupported audio format')}
                        onEnded={() => {
                          const audioItems = items.filter((n) => isAudioFile(n.path));
                          if (audioItems.length === 0) return;
                          if (shuffle && audioItems.length > 1) {
                            const others = audioItems.filter((n) => n.path !== displayPath);
                            const pick = others[Math.floor(Math.random() * others.length)];
                            if (pick) setActivePath(pick.path);
                            return;
                          }
                          const curIdx = audioItems.findIndex((n) => n.path === displayPath);
                          if (curIdx >= 0 && (curIdx < audioItems.length - 1 || repeatAll)) {
                            setActivePath(audioItems[(curIdx + 1) % audioItems.length].path);
                          }
                        }}
                      />
                      {!activeIsLocal && (
                        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                          <button
                            type="button"
                            className={`tool-btn ${shuffle ? 'tool-btn--active' : ''}`}
                            onClick={() => setShuffle((v) => !v)}
                            aria-pressed={shuffle}
                            title="Shuffle audio queue"
                          >
                            <Shuffle size={12} />
                            <span>Shuffle</span>
                          </button>
                          <button
                            type="button"
                            className={`tool-btn ${repeatAll ? 'tool-btn--active' : ''}`}
                            onClick={() => setRepeatAll((v) => !v)}
                            aria-pressed={repeatAll}
                            title="Repeat playlist"
                          >
                            <Repeat size={12} />
                            <span>Repeat</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="explorer__empty">Loading audio…</div>
                  )
                )}
                {isVideoFile(displayPath) && (
                  activeMediaSrc ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: '100%' }}>
                      <video
                        ref={videoRef}
                        controls
                        autoPlay
                        src={activeMediaSrc}
                        className="gallery__video"
                        onError={() => setMediaError('Unsupported video format')}
                      />
                      {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => {
                            const v = videoRef.current;
                            if (!v) return;
                            void (document.pictureInPictureElement
                              ? document.exitPictureInPicture()
                              : v.requestPictureInPicture()
                            ).catch(() => {
                              kernel.notify('PiP unavailable', 'Could not enter Picture-in-Picture.', 'info', 'gallery');
                            });
                          }}
                        >
                          <PictureInPicture2 size={13} />
                          <span>Picture-in-Picture</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="explorer__empty">Loading video…</div>
                  )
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
              </>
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
                    {isImageFile(item.path) && <VfsThumbImg node={item} />}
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
        <span className="muted">
          {displayPath
            ? `${formatBytes(displaySize)}${displaySize > 10 * 1024 * 1024 && !activeIsLocal ? ' · Large VFS file' : ''}${isPdfFile(displayPath) ? ' · Use Open in Tab if inline PDF is blank' : ''}`
            : 'Pictures · Documents · Downloads · Home'}
        </span>
      </footer>
    </div>
  );
}
