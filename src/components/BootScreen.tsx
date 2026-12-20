import { useEffect, useState, useSyncExternalStore } from 'react';
import { kernel } from '../kernel/kernel';
import type { BootLogLine } from '../kernel/types';

interface BootScreenProps {
  logs: BootLogLine[];
  onSkip: () => void;
}

const BOOT_HOLD_SEC = 18;

export function BootScreen({ logs, onSkip }: BootScreenProps) {
  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );
  const [elapsedSec, setElapsedSec] = useState(0);

  const vmActive = vm.status === 'booting' || vm.status === 'running';
  const canEnter = vm.shellReady || !vmActive || elapsedSec >= BOOT_HOLD_SEC;

  useEffect(() => {
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.min(BOOT_HOLD_SEC, Math.floor((Date.now() - start) / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!canEnter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        onSkip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEnter, onSkip]);

  const progress = vmActive
    ? Math.min(100, Math.round(Math.max((logs.length / 7) * 30, (elapsedSec / BOOT_HOLD_SEC) * 100)))
    : Math.min(100, Math.round((logs.length / 7) * 100));

  const remaining = Math.max(0, BOOT_HOLD_SEC - elapsedSec);
  const distroLabel = vm.distro === 'alpine' ? 'Alpine Linux 3.25' : 'Buildroot Linux 6.8';

  return (
    <div
      className="boot-screen"
      onClick={canEnter ? onSkip : undefined}
      role="status"
      aria-live="polite"
    >
      <div className="boot-glow" />
      <div className="boot-center">
        <div className="boot-logo">
          <svg viewBox="0 0 64 64" width="54" height="54" aria-hidden="true">
            <defs>
              <linearGradient id="akos-boot-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="100%" stopColor="#818cf8" />
              </linearGradient>
            </defs>
            <path
              d="M32 10L52 50H42.2L37.6 40.5H26.4L21.8 50H12L32 10ZM32 23.5L28.9 33H35.1L32 23.5Z"
              fill="url(#akos-boot-grad)"
            />
          </svg>
        </div>
        <h1 className="boot-wordmark">AKOS</h1>
        <p className="boot-subtitle">
          {vm.shellReady
            ? `${distroLabel} ready — launching desktop`
            : vmActive
              ? `Booting ${distroLabel} subsystem… (${remaining}s)`
              : 'Browser Microkernel · v0.1.0'}
        </p>

        <div className="boot-progress-track">
          <div className="boot-progress-fill" style={{ width: `${progress}%` }} />
        </div>

        <div className="boot-console">
          {logs.map((line, i) => (
            <div key={i} className="boot-log-line">
              <span className="boot-ts">[{line.ts}]</span>
              <span className={`boot-badge boot-badge--${line.status}`}>
                {line.status === 'ok' ? 'OK' : 'INFO'}
              </span>
              <span className="boot-tag">{line.tag}</span>
              <span className="boot-msg">{line.message}</span>
            </div>
          ))}
          {vmActive && (
            <div className="boot-log-line">
              <span className="boot-ts">[ linux]</span>
              <span className="boot-badge boot-badge--info">VM</span>
              <span className="boot-tag">v86</span>
              <span className="boot-msg">
                {vm.shellReady
                  ? `${distroLabel} prompt ready`
                  : vm.progressText || `Booting ${distroLabel} (continues in background)…`}
              </span>
            </div>
          )}
        </div>

        {canEnter ? (
          <>
            <button
              type="button"
              className="boot-enter-btn"
              onClick={(e) => {
                e.stopPropagation();
                onSkip();
              }}
            >
              Enter Desktop Now
            </button>
            <span className="boot-hint">
              Linux continues booting silently in the background · Press Esc to enter
            </span>
          </>
        ) : (
          <span className="boot-hint">
            Initializing desktop and Linux subsystem — please wait ({remaining}s)…
          </span>
        )}
      </div>
    </div>
  );
}
