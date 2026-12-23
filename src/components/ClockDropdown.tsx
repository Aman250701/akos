import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Moon,
  Settings,
  Sparkles,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';
import type { OsSettings } from '../kernel/types';

interface ClockDropdownProps {
  open: boolean;
  onClose: () => void;
  settings: OsSettings;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

interface CalendarCell {
  date: Date;
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  key: string;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function ClockDropdown({ open, onClose, settings }: ClockDropdownProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [viewMonth, setViewMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(() => new Date());

  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );

  useEffect(() => {
    if (!open) return;
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const d = new Date();
    setViewMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    setSelectedDate(d);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        !(e.target as HTMLElement).closest('.top-bar__clock')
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

  const cells = useMemo<CalendarCell[]>(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const startDate = new Date(year, month, 1 - firstWeekday);
    const out: CalendarCell[] = [];
    for (let i = 0; i < 42; i++) {
      const date = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
      out.push({
        date,
        inMonth: date.getMonth() === month,
        isToday: isSameDay(date, now),
        isSelected: isSameDay(date, selectedDate),
        key: `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`,
      });
    }
    return out;
  }, [viewMonth, now, selectedDate]);

  if (!open) return null;

  const isViewingCurrentMonth =
    viewMonth.getFullYear() === now.getFullYear() && viewMonth.getMonth() === now.getMonth();
  const monthLabel = viewMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const bigTime = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  const fullDate = now.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const hostOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const netStatusLabel = !hostOnline
    ? 'Host offline'
    : !vm.networkEnabled
      ? 'VM net off'
      : vm.networkState === 'connected' && vm.eth0Ip
        ? vm.eth0Ip
        : vm.networkState === 'connecting'
          ? 'Connecting…'
          : 'Ready (VM off)';

  return (
    <div
      ref={panelRef}
      className="control-center clock-dropdown"
      role="dialog"
      aria-label="Calendar and Quick Settings"
    >
      <div className="clock-dd__head">
        <div>
          <div className="clock-dd__time">{bigTime}</div>
          <div className="clock-dd__date">{fullDate}</div>
        </div>
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            onClose();
            kernel.openApp('settings');
          }}
          title="Open Settings"
        >
          <Settings size={13} />
          <span>Settings</span>
        </button>
      </div>

      <div className="cal-card">
        <div className="cal-header">
          <span className="cal-header__label">{monthLabel}</span>
          <div className="cal-header__actions">
            {!isViewingCurrentMonth && (
              <button
                type="button"
                className="cal-today-btn"
                onClick={() => {
                  const today = new Date();
                  setViewMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                  setSelectedDate(today);
                }}
              >
                Today
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              onClick={() =>
                setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))
              }
              aria-label="Previous month"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() =>
                setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))
              }
              aria-label="Next month"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        <div className="cal-grid cal-grid--weekdays">
          {WEEKDAYS.map((day) => (
            <span key={day} className="cal-weekday">
              {day}
            </span>
          ))}
        </div>

        <div className="cal-grid">
          {cells.map((cell) => (
            <button
              key={cell.key}
              type="button"
              className={[
                'cal-cell',
                !cell.inMonth ? 'cal-cell--outside' : '',
                cell.isToday ? 'cal-cell--today' : '',
                cell.isSelected ? 'cal-cell--selected' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => {
                setSelectedDate(cell.date);
                if (!cell.inMonth) {
                  setViewMonth(new Date(cell.date.getFullYear(), cell.date.getMonth(), 1));
                }
              }}
              aria-label={cell.date.toDateString()}
            >
              {cell.date.getDate()}
            </button>
          ))}
        </div>
      </div>

      <div className="cc-section">
        <div className="cc-section__title">Quick Toggles</div>
        <div className="cc-toggles">
          <button
            type="button"
            className={`cc-tile cc-tile--stacked ${vm.networkEnabled ? 'active' : ''}`}
            onClick={() => kernel.linux.setNetworkEnabled(!vm.networkEnabled)}
            title="Toggle Linux VM networking (eth0)"
          >
            {vm.networkEnabled ? <Wifi size={15} /> : <WifiOff size={15} />}
            <span className="cc-tile__text">
              <span>Network</span>
              <small>{netStatusLabel}</small>
            </span>
          </button>

          <button
            type="button"
            className={`cc-tile cc-tile--stacked ${settings.theme === 'dark' ? 'active' : ''}`}
            onClick={() =>
              void kernel.updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
            }
          >
            {settings.theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
            <span className="cc-tile__text">
              <span>Theme</span>
              <small>{settings.theme === 'dark' ? 'Dark' : 'Light'}</small>
            </span>
          </button>

          <button
            type="button"
            className={`cc-tile cc-tile--stacked ${settings.glassBlur ? 'active' : ''}`}
            onClick={() => void kernel.updateSettings({ glassBlur: !settings.glassBlur })}
          >
            <Sparkles size={15} />
            <span className="cc-tile__text">
              <span>Glass Blur</span>
              <small>{settings.glassBlur ? 'On' : 'Off'}</small>
            </span>
          </button>

          <button
            type="button"
            className={`cc-tile cc-tile--stacked ${settings.showClockSeconds ? 'active' : ''}`}
            onClick={() =>
              void kernel.updateSettings({ showClockSeconds: !settings.showClockSeconds })
            }
          >
            <Clock size={15} />
            <span className="cc-tile__text">
              <span>Seconds</span>
              <small>{settings.showClockSeconds ? 'Shown' : 'Hidden'}</small>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
