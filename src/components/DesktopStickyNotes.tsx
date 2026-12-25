import { useEffect, useRef, useState } from 'react';
import { Palette, Plus, X } from 'lucide-react';
import {
  STICKY_COLORS,
  STICKY_MAX_H,
  STICKY_MAX_W,
  STICKY_MIN_H,
  STICKY_MIN_W,
  clampStickyPosition,
  type StickyColorId,
  type StickyNote,
} from '../kernel/stickyNotes';

interface DesktopStickyNotesProps {
  notes: StickyNote[];
  focusNoteId: string | null;
  onFocusHandled: () => void;
  onChange: (next: StickyNote[]) => void;
  onAddNote: (x: number, y: number, color: StickyColorId) => void;
}

export function DesktopStickyNotes({
  notes,
  focusNoteId,
  onFocusHandled,
  onChange,
  onAddNote,
}: DesktopStickyNotesProps) {
  const [openPaletteId, setOpenPaletteId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const notesRef = useRef(notes);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    if (!focusNoteId) return;
    const ta = textareaRefs.current.get(focusNoteId);
    if (ta) {
      ta.focus();
      onFocusHandled();
    }
  }, [focusNoteId, notes, onFocusHandled]);

  const updateNote = (id: string, patch: Partial<StickyNote>) => {
    onChange(
      notesRef.current.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: Date.now() } : n)),
    );
  };

  const deleteNote = (id: string) => {
    if (openPaletteId === id) setOpenPaletteId(null);
    onChange(notesRef.current.filter((n) => n.id !== id));
  };

  const bringToFront = (id: string) => {
    const list = notesRef.current;
    if (list.length < 2 || list[list.length - 1].id === id) return;
    const target = list.find((n) => n.id === id);
    if (!target) return;
    onChange([...list.filter((n) => n.id !== id), target]);
  };

  const startDrag = (e: React.PointerEvent<HTMLElement>, note: StickyNote) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.stopPropagation();
    bringToFront(note.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const originX = note.x;
    const originY = note.y;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    setDraggingId(note.id);

    const onMove = (ev: PointerEvent) => {
      const next = clampStickyPosition(
        originX + (ev.clientX - startX),
        originY + (ev.clientY - startY),
        note.width,
        note.height,
      );
      updateNote(note.id, next);
    };

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      setDraggingId(null);
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>, note: StickyNote) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    bringToFront(note.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const originW = note.width;
    const originH = note.height;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);

    const onMove = (ev: PointerEvent) => {
      const width = Math.round(
        Math.max(STICKY_MIN_W, Math.min(STICKY_MAX_W, originW + (ev.clientX - startX))),
      );
      const height = Math.round(
        Math.max(STICKY_MIN_H, Math.min(STICKY_MAX_H, originH + (ev.clientY - startY))),
      );
      updateNote(note.id, { width, height });
    };

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  if (notes.length === 0) return null;

  return (
    <div className="sticky-layer" aria-label="Desktop sticky notes">
      {notes.map((note) => {
        const clamped = clampStickyPosition(note.x, note.y, note.width, note.height);
        const paletteOpen = openPaletteId === note.id;
        return (
          <article
            key={note.id}
            className={`sticky-note sticky-note--${note.color} ${draggingId === note.id ? 'sticky-note--dragging' : ''}`}
            style={{
              left: clamped.x,
              top: clamped.y,
              width: note.width,
              height: note.height,
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              bringToFront(note.id);
            }}
            onContextMenu={(e) => e.stopPropagation()}
          >
            <header
              className="sticky-note__head"
              onPointerDown={(e) => startDrag(e, note)}
              title="Drag to move note"
            >
              <button
                type="button"
                className="sticky-note__btn"
                onClick={() => onAddNote(note.x + 26, note.y + 26, note.color)}
                title="New sticky note"
                aria-label="New sticky note"
              >
                <Plus size={12} />
              </button>

              <div className="sticky-note__head-right">
                <button
                  type="button"
                  className={`sticky-note__btn ${paletteOpen ? 'is-active' : ''}`}
                  onClick={() => setOpenPaletteId((prev) => (prev === note.id ? null : note.id))}
                  title="Choose note color"
                  aria-label="Choose note color"
                  aria-expanded={paletteOpen}
                >
                  <Palette size={12} />
                </button>
                <button
                  type="button"
                  className="sticky-note__btn sticky-note__btn--close"
                  onClick={() => deleteNote(note.id)}
                  title="Delete sticky note"
                  aria-label="Delete sticky note"
                >
                  <X size={12} />
                </button>
              </div>
            </header>

            {paletteOpen && (
              <div className="sticky-note__palette" role="group" aria-label="Sticky note colors">
                {STICKY_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`sticky-note__swatch ${note.color === c.id ? 'active' : ''}`}
                    style={{ background: c.swatch }}
                    onClick={() => {
                      updateNote(note.id, { color: c.id });
                      setOpenPaletteId(null);
                    }}
                    title={c.label}
                    aria-label={`${c.label} color`}
                    aria-pressed={note.color === c.id}
                  />
                ))}
              </div>
            )}

            <textarea
              ref={(el) => {
                if (el) textareaRefs.current.set(note.id, el);
                else textareaRefs.current.delete(note.id);
              }}
              className="sticky-note__body"
              value={note.text}
              onChange={(e) => updateNote(note.id, { text: e.target.value })}
              placeholder="Write a note…"
              aria-label="Sticky note text"
              spellCheck={false}
            />

            <div
              className="sticky-note__resize"
              onPointerDown={(e) => startResize(e, note)}
              title="Drag to resize"
              aria-hidden="true"
            />
          </article>
        );
      })}
    </div>
  );
}
