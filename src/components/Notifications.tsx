import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import type { NotificationItem } from '../kernel/types';

const ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

export function Notifications({ items }: { items: NotificationItem[] }) {
  if (items.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((item) => {
        const Icon = ICONS[item.level];
        return (
          <div key={item.id} className={`toast toast--${item.level}`}>
            <Icon size={16} className="toast__icon" />
            <div className="toast__content">
              <div className="toast__title">{item.title}</div>
              <div className="toast__body">{item.body}</div>
            </div>
            <button
              type="button"
              className="toast__close"
              onClick={() => kernel.dismissNotification(item.id)}
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
