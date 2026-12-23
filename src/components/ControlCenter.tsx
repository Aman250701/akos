import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Cpu,
  Eye,
  Info,
  Moon,
  Play,
  Sparkles,
  Square,
  Sun,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';
import type { NotificationItem, OsSettings } from '../kernel/types';

interface ControlCenterProps {
  open: boolean;
  onClose: () => void;
  settings: OsSettings;
  history: NotificationItem[];
}

const ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

export function ControlCenter({ open, onClose, settings, history }: ControlCenterProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        !(e.target as HTMLElement).closest('.top-bar__bell')
      ) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const vmRunning = vm.status === 'running' || vm.status === 'booting';
  const vmLabel = 'Alpine 3.25';

  return (
    <div ref={panelRef} className="control-center" role="dialog" aria-label="Control Center">
      <div className="cc-section">
        <div className="cc-section__title">Quick Settings</div>
        <div className="cc-toggles">
          <button
            type="button"
            className={`cc-tile ${settings.theme === 'dark' ? 'active' : ''}`}
            onClick={() =>
              void kernel.updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
          >
            {settings.theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
            <span>{settings.theme === 'dark' ? 'Dark Mode' : 'Light Mode'}</span>
          </button>

          <button
            type="button"
            className={`cc-tile ${settings.glassBlur ? 'active' : ''}`}
            onClick={() => void kernel.updateSettings({ glassBlur: !settings.glassBlur })}
          >
            <Sparkles size={15} />
            <span>Glass Blur</span>
          </button>

          <button
            type="button"
            className={`cc-tile ${settings.showDesktopIcons ? 'active' : ''}`}
            onClick={() =>
              void kernel.updateSettings({ showDesktopIcons: !settings.showDesktopIcons })
            }
          >
            <Eye size={15} />
            <span>Desktop Icons</span>
          </button>

          <button
            type="button"
            className={`cc-tile ${settings.autoBootLinux ? 'active' : ''}`}
            onClick={() =>
              void kernel.updateSettings({ autoBootLinux: !settings.autoBootLinux })
            }
          >
            <Cpu size={15} />
            <span>Auto-Boot VM</span>
          </button>

          <button
            type="button"
            className={`cc-tile ${settings.doNotDisturb ? 'active' : ''}`}
            onClick={() =>
              void kernel.updateSettings({ doNotDisturb: !settings.doNotDisturb })
            }
            aria-pressed={Boolean(settings.doNotDisturb)}
            title="Silence popup toasts (errors still appear; everything is kept in history)"
          >
            {settings.doNotDisturb ? <BellOff size={15} /> : <Bell size={15} />}
            <span>{settings.doNotDisturb ? 'DND On' : 'Do Not Disturb'}</span>
          </button>
        </div>
      </div>

      <div className="cc-section">
        <div className="cc-vm-card">
          <div className="cc-vm-card__info">
            <span className={`cc-dot cc-dot--${vm.status}`} />
            <div>
              <div className="cc-vm-card__title">{vmLabel}</div>
              <div className="cc-vm-card__sub">
                {vm.status === 'running'
                  ? `Live · ${vm.syncedFileCount} synced`
                  : vm.status === 'booting'
                    ? 'Booting in background…'
                    : vm.status === 'error'
                      ? 'Error — check Terminal'
                      : 'Stopped'}
              </div>
            </div>
          </div>
          <div className="cc-vm-card__actions">
            <button
              type="button"
              className="tool-btn"
              onClick={() => {
                onClose();
                kernel.openApp('terminal', { tab: 'linux' });
              }}
            >
              Open
            </button>
            <button
              type="button"
              className={`tool-btn ${vmRunning ? 'tool-btn--danger' : 'tool-btn--primary'}`}
              onClick={() => {
                if (vmRunning) void kernel.linux.stop();
                else void kernel.linux.start();
              }}
              aria-label={vmRunning ? 'Stop Linux VM' : 'Start Linux VM'}
            >
              {vmRunning ? <Square size={11} /> : <Play size={11} />}
            </button>
          </div>
        </div>
      </div>

      <div className="cc-section cc-section--grow">
        <div className="cc-section__head">
          <span className="cc-section__title">
            <Bell size={12} /> Notifications ({history.length})
          </span>
          {history.length > 0 && (
            <button
              type="button"
              className="cc-clear-btn"
              onClick={kernel.clearNotificationHistory}
            >
              <Trash2 size={11} />
              Clear all
            </button>
          )}
        </div>
        <div className="cc-history">
          {history.length === 0 ? (
            <div className="cc-empty">No notifications yet.</div>
          ) : (
            history.map((item) => {
              const Icon = ICONS[item.level];
              return (
                <div key={item.id} className={`cc-note cc-note--${item.level}`}>
                  <Icon size={14} className="cc-note__icon" />
                  <div className="cc-note__body">
                    <div className="cc-note__title">
                      <span>{item.title}</span>
                      <span className="cc-note__time">
                        {new Date(item.createdAt).toLocaleTimeString('en-US', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="cc-note__text">{item.body}</div>
                  </div>
                  <button
                    type="button"
                    className="toast__close"
                    onClick={() => kernel.removeHistoryNotification(item.id)}
                    aria-label="Remove notification"
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
