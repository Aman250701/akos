import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, RotateCcw, Search, SunMoon, Terminal } from 'lucide-react';
import { APP_MANIFESTS } from '../kernel/appRegistry';
import { kernel } from '../kernel/kernel';
import type { AppId, VfsNode } from '../kernel/types';
import { AppIcon, FileTypeIcon } from './AppIcon';

interface LauncherProps {
  open: boolean;
  onClose: () => void;
  vfsVersion: number;
}

type SearchResult =
  | { kind: 'app'; id: string; appId: AppId; title: string; subtitle: string }
  | { kind: 'file'; id: string; node: VfsNode; title: string; subtitle: string }
  | { kind: 'action'; id: string; title: string; subtitle: string; run: () => void };

export function Launcher({ open, onClose, vfsVersion }: LauncherProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(id);
  }, [open]);

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim().toLowerCase();
    const apps: SearchResult[] = APP_MANIFESTS.filter(
      (m) =>
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.shortName.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q),
    ).map((m) => ({
      kind: 'app',
      id: `app-${m.id}`,
      appId: m.id,
      title: m.name,
      subtitle: m.description,
    }));

    const files: SearchResult[] = q
      ? kernel.vfs
          .search(q)
          .slice(0, 8)
          .map((node) => ({
            kind: 'file',
            id: `file-${node.path}`,
            node,
            title: node.name,
            subtitle: node.path,
          }))
      : [];

    const allActions: SearchResult[] = [
      {
        kind: 'action',
        id: 'act-theme',
        title: 'Toggle Dark / Light Theme',
        subtitle: 'Switch desktop appearance instantly',
        run: () => {
          const cur = kernel.getSnapshot().settings.theme;
          void kernel.updateSettings({ theme: cur === 'dark' ? 'light' : 'dark' });
        },
      },
      {
        kind: 'action',
        id: 'act-term',
        title: 'New Terminal Session',
        subtitle: 'Open a fresh AKOS shell window',
        run: () => kernel.openApp('terminal'),
      },
      {
        kind: 'action',
        id: 'act-reboot',
        title: 'Replay Boot Sequence',
        subtitle: 'Re-run kernel startup log splash',
        run: () => kernel.replayBoot(),
      },
    ];
    const actions = allActions.filter(
      (a) => !q || a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q),
    );

    return [...apps, ...files, ...actions];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, vfsVersion]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const execute = (item: SearchResult | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === 'app') {
      kernel.openApp(item.appId);
    } else if (item.kind === 'file') {
      kernel.openPath(item.node.path);
    } else {
      item.run();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(results[selectedIndex]);
    }
  };

  return (
    <div className="launcher-backdrop" onPointerDown={onClose}>
      <div
        className="launcher"
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="AKOS Launcher"
      >
        <div className="launcher__search">
          <Search size={18} className="launcher__search-icon" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps, files in VFS, or system actions…"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="launcher__esc">Esc</kbd>
        </div>

        <div className="launcher__body">
          {results.length === 0 ? (
            <div className="launcher__empty">No matching apps or files for “{query}”.</div>
          ) : (
            results.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`launcher__item ${idx === selectedIndex ? 'launcher__item--selected' : ''}`}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => execute(item)}
              >
                <span className="launcher__item-icon">
                  {item.kind === 'app' && <AppIcon appId={item.appId} size="sm" />}
                  {item.kind === 'file' && <FileTypeIcon node={item.node} size={18} />}
                  {item.kind === 'action' && (
                    <span className="launcher__action-tile">
                      {item.id === 'act-theme' && <SunMoon size={16} />}
                      {item.id === 'act-term' && <Terminal size={16} />}
                      {item.id === 'act-reboot' && <RotateCcw size={16} />}
                    </span>
                  )}
                </span>
                <span className="launcher__item-text">
                  <span className="launcher__item-title">{item.title}</span>
                  <span className="launcher__item-sub">{item.subtitle}</span>
                </span>
                <span className="launcher__item-meta">
                  {item.kind === 'app' ? 'App' : item.kind === 'file' ? 'File' : 'Action'}
                  {idx === selectedIndex && <CornerDownLeft size={12} />}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="launcher__footer">
          <span>↑↓ Navigate</span>
          <span>↵ Launch</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
