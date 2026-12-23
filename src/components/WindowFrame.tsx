import { memo, useRef, useState, type ReactNode } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import { getDockSafeBottom, getTopBarHeight, isMobileViewport } from '../kernel/layout';
import type { SnapZone, WindowState } from '../kernel/types';
import { AppIcon } from './AppIcon';
import { WindowErrorBoundary } from './WindowErrorBoundary';

interface WindowFrameProps {
  win: WindowState;
  isActive: boolean;
  onSnapPreview: (zone: SnapZone) => void;
  children: ReactNode;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export const WindowFrame = memo(function WindowFrame({ win, isActive, onSnapPreview, children }: WindowFrameProps) {
  const [dragging, setDragging] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const lastSnapRef = useRef<SnapZone>(null);

  if (win.state === 'minimized') return null;

  const isMax = win.state === 'maximized';
  const topH = getTopBarHeight();
  const dockH = getDockSafeBottom();

  const style = isMax
    ? {
        left: 0,
        top: topH,
        width: '100vw',
        height: `calc(100dvh - ${topH + dockH}px - env(safe-area-inset-bottom, 0px))`,
        zIndex: win.zIndex,
      }
    : {
        left: win.x,
        top: win.y,
        width: win.width,
        height: win.height,
        zIndex: win.zIndex,
      };

  const detectSnapZone = (clientX: number, clientY: number): SnapZone => {
    if (isMobileViewport()) return null;
    if (clientY <= topH + 8) return 'top';
    if (clientX <= 16) return 'left';
    if (clientX >= window.innerWidth - 16) return 'right';
    return null;
  };

  const handleTitlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;

    kernel.focusWindow(win.id);
    // Mobile viewport renders single-window maximized shell — skip drag logic
    if (isMobileViewport()) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let baseX = win.x;
    let baseY = win.y;
    let widthForClamp = win.width;
    let unmaximized = false;
    let moved = false;

    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    setDragging(true);
    let latestBounds: Partial<WindowState> | null = null;
    let rafId = 0;

    const applyPreview = () => {
      rafId = 0;
      if (!latestBounds || !frameRef.current) return;
      if (latestBounds.x !== undefined) frameRef.current.style.left = `${latestBounds.x}px`;
      if (latestBounds.y !== undefined) frameRef.current.style.top = `${latestBounds.y}px`;
      if (latestBounds.width !== undefined) frameRef.current.style.width = `${latestBounds.width}px`;
      if (latestBounds.height !== undefined) frameRef.current.style.height = `${latestBounds.height}px`;
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;

      if (isMax && !unmaximized) {
        unmaximized = true;
        const restoreW = win.prevBounds?.width ?? win.width;
        const restoreH = win.prevBounds?.height ?? win.height;
        widthForClamp = restoreW;
        baseX = Math.max(0, Math.min(window.innerWidth - restoreW, ev.clientX - restoreW / 2));
        baseY = Math.max(topH, ev.clientY - 18);
        kernel.updateWindowBounds(win.id, {
          x: baseX,
          y: baseY,
          width: restoreW,
          height: restoreH,
        });
      }

      const nextX = unmaximized
        ? Math.max(-widthForClamp + 120, Math.min(window.innerWidth - 120, ev.clientX - widthForClamp / 2))
        : Math.max(-widthForClamp + 120, Math.min(window.innerWidth - 120, baseX + dx));
      const nextY = unmaximized
        ? Math.max(topH, Math.min(window.innerHeight - dockH - 40, ev.clientY - 18))
        : Math.max(topH, Math.min(window.innerHeight - dockH - 40, baseY + dy));

      latestBounds = { x: nextX, y: nextY };
      if (!rafId) rafId = window.requestAnimationFrame(applyPreview);

      const zone = detectSnapZone(ev.clientX, ev.clientY);
      if (zone !== lastSnapRef.current) {
        lastSnapRef.current = zone;
        onSnapPreview(zone);
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      try {
        handle.releasePointerCapture(e.pointerId);
      } catch {
        // Already released
      }
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      setDragging(false);

      if (moved) {
        const zone = detectSnapZone(ev.clientX, ev.clientY);
        if (zone) {
          kernel.snapWindow(win.id, zone);
        } else if (latestBounds) {
          kernel.updateWindowBounds(win.id, { x: latestBounds.x, y: latestBounds.y });
        }
      }
      if (lastSnapRef.current !== null) {
        lastSnapRef.current = null;
        onSnapPreview(null);
      }
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  const handleResizeStart = (dir: ResizeDir, e: React.PointerEvent<HTMLDivElement>) => {
    if (isMobileViewport()) return;
    e.preventDefault();
    e.stopPropagation();
    kernel.focusWindow(win.id);
    setDragging(true);

    const startX = e.clientX;
    const startY = e.clientY;
    const startBounds = { x: win.x, y: win.y, width: win.width, height: win.height };
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    let latestResize = startBounds;
    let rafId = 0;

    const applyResize = () => {
      rafId = 0;
      if (!frameRef.current) return;
      frameRef.current.style.left = `${latestResize.x}px`;
      frameRef.current.style.top = `${latestResize.y}px`;
      frameRef.current.style.width = `${latestResize.width}px`;
      frameRef.current.style.height = `${latestResize.height}px`;
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let { x, y, width, height } = startBounds;

      if (dir.includes('e')) {
        width = Math.max(win.minWidth, Math.min(window.innerWidth - x, startBounds.width + dx));
      }
      if (dir.includes('s')) {
        height = Math.max(
          win.minHeight,
          Math.min(window.innerHeight - dockH - y, startBounds.height + dy),
        );
      }
      if (dir.includes('w')) {
        const maxWidth = startBounds.x + startBounds.width;
        const nextW = Math.max(win.minWidth, Math.min(maxWidth, startBounds.width - dx));
        x = startBounds.x + (startBounds.width - nextW);
        width = nextW;
      }
      if (dir.includes('n')) {
        const maxTop = startBounds.y + startBounds.height - win.minHeight;
        const nextY = Math.max(topH, Math.min(maxTop, startBounds.y + dy));
        height = startBounds.height + (startBounds.y - nextY);
        y = nextY;
      }

      latestResize = { x, y, width, height };
      if (!rafId) rafId = window.requestAnimationFrame(applyResize);
    };

    const onUp = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      try {
        handle.releasePointerCapture(e.pointerId);
      } catch {
        // Already released
      }
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      setDragging(false);
      kernel.updateWindowBounds(win.id, latestResize);
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  return (
    <section
      ref={frameRef}
      className={`window ${isActive ? 'window--active' : ''} ${isMax ? 'window--maximized' : ''} ${dragging ? 'window--dragging' : ''}`}
      style={style}
      onPointerDown={() => {
        if (!isActive) kernel.focusWindow(win.id);
      }}
      aria-label={win.title}
    >
      <div
        className="window__titlebar"
        onPointerDown={handleTitlePointerDown}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          if (!isMobileViewport()) kernel.toggleMaximizeWindow(win.id);
        }}
      >
        <div className="window__title-left">
          <AppIcon appId={win.appId} size="xs" />
          <span className="window__title">{win.title}</span>
        </div>
        <div className="window__controls">
          <button
            type="button"
            className="win-btn win-btn--min"
            onClick={() => kernel.minimizeWindow(win.id)}
            title="Minimize"
            aria-label="Minimize window"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            className="win-btn win-btn--max"
            onClick={() => kernel.toggleMaximizeWindow(win.id)}
            title={isMax ? 'Restore' : 'Maximize'}
            aria-label={isMax ? 'Restore window' : 'Maximize window'}
          >
            {isMax ? <Copy size={11} /> : <Square size={11} />}
          </button>
          <button
            type="button"
            className="win-btn win-btn--close"
            onClick={() => kernel.closeWindow(win.id)}
            title="Close"
            aria-label="Close window"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="window__content">
        <WindowErrorBoundary
          windowTitle={win.title}
          onClose={() => kernel.closeWindow(win.id)}
        >
          {children}
        </WindowErrorBoundary>
      </div>

      {!isMax &&
        RESIZE_DIRS.map((dir) => (
          <div
            key={dir}
            className={`window__resize window__resize--${dir}`}
            onPointerDown={(e) => handleResizeStart(dir, e)}
          />
        ))}
    </section>
  );
});
