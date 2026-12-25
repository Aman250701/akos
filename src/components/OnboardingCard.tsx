import { useState } from 'react';
import { Cpu, FolderUp, Search, X } from 'lucide-react';

const ONBOARDING_KEY = 'akos_onboarding_dismissed_v1';

interface OnboardingCardProps {
  onOpenLauncher: () => void;
  onOpenTerminal: () => void;
  onOpenExplorer: () => void;
}

export function OnboardingCard({
  onOpenLauncher,
  onOpenTerminal,
  onOpenExplorer,
}: OnboardingCardProps) {
  const [visible, setVisible] = useState(() => {
    try {
      return window.localStorage.getItem(ONBOARDING_KEY) !== '1';
    } catch {
      return false;
    }
  });

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <aside className="onboarding-card" aria-label="Getting started with AKOS">
      <div className="onboarding-card__head">
        <strong>Welcome to AKOS</strong>
        <button type="button" className="icon-btn" onClick={dismiss} aria-label="Dismiss welcome tips">
          <X size={13} />
        </button>
      </div>
      <div className="onboarding-card__steps">
        <button type="button" className="onboarding-step" onClick={onOpenTerminal}>
          <Cpu size={14} />
          <span>
            <strong>Real Alpine Linux</strong>
            <small>Run <code>apk add git</code>, <code>python3</code>, or <code>gcc</code> inside Terminal</small>
          </span>
        </button>
        <button type="button" className="onboarding-step" onClick={onOpenLauncher}>
          <Search size={14} />
          <span>
            <strong>Spotlight Palette (Ctrl+K)</strong>
            <small>Search apps, files, or type <code>&gt;</code> for quick commands</small>
          </span>
        </button>
        <button type="button" className="onboarding-step" onClick={onOpenExplorer}>
          <FolderUp size={14} />
          <span>
            <strong>Host Drag &amp; Drop + Sync</strong>
            <small>Drop PC files onto Desktop/Explorer — auto-synced to <code>/mnt/home/user</code></small>
          </span>
        </button>
      </div>
      <div className="onboarding-card__foot">
        <button type="button" className="btn btn--primary" onClick={dismiss}>
          Got it
        </button>
      </div>
    </aside>
  );
}
