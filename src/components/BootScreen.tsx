import { useEffect } from 'react';
import type { BootLogLine } from '../kernel/types';

interface BootScreenProps {
  logs: BootLogLine[];
  onSkip: () => void;
}

export function BootScreen({ logs, onSkip }: BootScreenProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        onSkip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSkip]);

  const progress = Math.min(100, Math.round((logs.length / 7) * 100));

  return (
    <div className="boot-screen" onClick={onSkip} role="status" aria-live="polite">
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
        <p className="boot-subtitle">Browser Microkernel · v0.1.0</p>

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
        </div>

        <span className="boot-hint">Click or press Esc to skip</span>
      </div>
    </div>
  );
}
