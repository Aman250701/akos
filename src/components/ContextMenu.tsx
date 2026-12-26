import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';
import type { ContextMenuEntry } from '../kernel/types';

interface ContextMenuProps {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}

interface SubmenuPanelProps {
  anchorRect: DOMRect;
  entries: ContextMenuEntry[];
  panelRef: React.RefObject<HTMLDivElement | null>;
  onSelectLeaf: (entry: ContextMenuEntry) => void;
}

function SubmenuPanel({ anchorRect, entries, panelRef, onSelectLeaf }: SubmenuPanelProps) {
  const [pos, setPos] = useState({ left: anchorRect.right - 2, top: anchorRect.top - 5 });

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let left = anchorRect.right - 2;
    if (left + rect.width > window.innerWidth - 8) {
      left = Math.max(8, anchorRect.left - rect.width + 2);
    }
    let top = anchorRect.top - 5;
    if (top + rect.height > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - rect.height - 8);
    }
    setPos({ left, top });
  }, [anchorRect, panelRef]);

  return createPortal(
    <div
      ref={panelRef}
      className="context-menu context-menu--sub"
      style={{ left: pos.left, top: pos.top }}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((sub) => (
        <div key={sub.id}>
          {sub.dividerBefore && <div className="context-menu__divider" />}
          <button
            type="button"
            className={`context-menu__item ${sub.danger ? 'context-menu__item--danger' : ''}`}
            disabled={sub.disabled}
            role="menuitem"
            onClick={() => onSelectLeaf(sub)}
          >
            <span className="context-menu__label">
              {sub.checked !== undefined && (
                <span className="context-menu__check" aria-hidden="true">
                  {sub.checked && <Check size={12} />}
                </span>
              )}
              <span>{sub.label}</span>
            </span>
            {sub.shortcut && <span className="context-menu__shortcut">{sub.shortcut}</span>}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function ContextMenu({ x, y, entries, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [openSub, setOpenSub] = useState<{ id: string; rect: DOMRect } | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const left = Math.min(x, window.innerWidth - rect.width - 8);
    const top = Math.min(y, window.innerHeight - rect.height - 8);
    setPos({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || subRef.current?.contains(target)) {
        return;
      }
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, [onClose]);

  const handleSelectLeaf = (entry: ContextMenuEntry) => {
    onClose();
    entry.onSelect?.();
  };

  const activeSubEntry = openSub
    ? entries.find((e) => e.id === openSub.id && e.submenu?.length)
    : undefined;

  return (
    <>
      {createPortal(
        <div
          ref={ref}
          className="context-menu"
          style={{ left: pos.left, top: pos.top }}
          role="menu"
          onContextMenu={(e) => e.preventDefault()}
        >
          {entries.map((entry) => {
            const hasSub = Boolean(entry.submenu && entry.submenu.length > 0);
            const isSubOpen = hasSub && openSub?.id === entry.id;
            return (
              <div
                key={entry.id}
                onMouseEnter={(e) => {
                  if (closeTimerRef.current !== null) {
                    window.clearTimeout(closeTimerRef.current);
                    closeTimerRef.current = null;
                  }
                  if (hasSub) {
                    setOpenSub({ id: entry.id, rect: e.currentTarget.getBoundingClientRect() });
                  } else {
                    setOpenSub(null);
                  }
                }}
              >
                {entry.dividerBefore && <div className="context-menu__divider" />}
                <button
                  type="button"
                  className={`context-menu__item ${entry.danger ? 'context-menu__item--danger' : ''} ${
                    isSubOpen ? 'context-menu__item--open' : ''
                  }`}
                  disabled={entry.disabled}
                  role="menuitem"
                  aria-haspopup={hasSub ? 'menu' : undefined}
                  aria-expanded={hasSub ? isSubOpen : undefined}
                  onClick={(e) => {
                    if (hasSub) {
                      setOpenSub({ id: entry.id, rect: e.currentTarget.getBoundingClientRect() });
                      return;
                    }
                    handleSelectLeaf(entry);
                  }}
                >
                  <span className="context-menu__label">
                    {entry.checked !== undefined && (
                      <span className="context-menu__check" aria-hidden="true">
                        {entry.checked && <Check size={12} />}
                      </span>
                    )}
                    <span>{entry.label}</span>
                  </span>
                  {hasSub ? (
                    <ChevronRight size={13} className="context-menu__arrow" aria-hidden="true" />
                  ) : (
                    entry.shortcut && (
                      <span className="context-menu__shortcut">{entry.shortcut}</span>
                    )
                  )}
                </button>
              </div>
            );
          })}
        </div>,
        document.body,
      )}
      {activeSubEntry && openSub && activeSubEntry.submenu && (
        <SubmenuPanel
          anchorRect={openSub.rect}
          entries={activeSubEntry.submenu}
          panelRef={subRef}
          onSelectLeaf={handleSelectLeaf}
        />
      )}
    </>
  );
}
