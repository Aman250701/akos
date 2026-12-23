import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2 } from 'lucide-react';

const PROMPT_KEY = 'akos_fs_prompt_shown';

function shouldOfferFullscreen(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (document.fullscreenElement) return false;
  if (typeof document.documentElement.requestFullscreen !== 'function') return false;
  try {
    if (window.sessionStorage.getItem(PROMPT_KEY) === '1') return false;
  } catch {
    // Ignore sessionStorage restrictions
  }
  const narrowOrTouch =
    window.innerWidth < 1024 ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
  return narrowOrTouch;
}

export function MobileFullscreenPrompt({ booted }: { booted: boolean }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!booted) return;
    if (shouldOfferFullscreen()) {
      setOpen(true);
    }
  }, [booted]);

  if (!open) return null;

  const dismiss = () => {
    try {
      window.sessionStorage.setItem(PROMPT_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    setOpen(false);
  };

  const enterFullscreen = async () => {
    dismiss();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Browser may decline fullscreen if restricted
    }
  };

  return createPortal(
    <div className="modal-backdrop" onPointerDown={dismiss}>
      <div
        className="akos-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Switch to full screen"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="akos-modal__head">
          <span className="confirm-icon">
            <Maximize2 size={20} />
          </span>
          <div>
            <h3>Switch to full screen?</h3>
            <p>
              AKOS gives you more workspace on phones and tablets when running in full screen mode.
            </p>
          </div>
        </div>
        <div className="akos-modal__actions">
          <button type="button" className="btn btn--ghost" onClick={dismiss}>
            No
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void enterFullscreen()}
            autoFocus
          >
            Yes, Full Screen
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
