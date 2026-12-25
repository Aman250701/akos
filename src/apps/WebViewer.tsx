import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Clock,
  ExternalLink,
  FileCode2,
  FileText,
  Globe,
  Home,
  Plus,
  RotateCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { MarkdownPreview } from './editor/MarkdownPreview';
import { kernel } from '../kernel/kernel';
import { bundleHtmlProject } from '../kernel/projectPreview';
import type { WindowState } from '../kernel/types';
import {
  NEWTAB_URL,
  deriveTabTitle,
  loadBookmarks,
  loadHistory,
  normalizeAddressInput,
  saveBookmarks,
  saveHistory,
  type BrowserBookmark,
  type BrowserHistoryItem,
} from './browser/browserStore';

interface WebViewerProps {
  win: WindowState;
  vfsVersion: number;
}

interface BrowserTab {
  id: string;
  history: string[];
  idx: number;
  reloadKey: number;
}

function makeTab(id: string, initialUrl: string): BrowserTab {
  return { id, history: [initialUrl], idx: 0, reloadKey: 0 };
}

function collectLocalDocs(): Array<{ name: string; path: string; ext: string }> {
  const roots = ['/home/user/Desktop', '/home/user/Documents'];
  const out: Array<{ name: string; path: string; ext: string }> = [];
  for (const root of roots) {
    try {
      for (const node of kernel.vfs.readdir(root)) {
        if (node.type !== 'file') continue;
        const m = node.name.match(/\.(md|html?|pdf|txt)$/i);
        if (!m) continue;
        out.push({ name: node.name, path: node.path, ext: m[1].toLowerCase() });
      }
    } catch {
      // Ignore unreadable directory
    }
  }
  return out.slice(0, 8);
}

export function WebViewer({ win, vfsVersion }: WebViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const tabSeqRef = useRef(1);

  const initialTarget = win.launchArgs?.url
    ? win.launchArgs.url
    : win.launchArgs?.filePath
      ? `vfs://${win.launchArgs.filePath}`
      : NEWTAB_URL;

  const [tabs, setTabs] = useState<BrowserTab[]>(() => [makeTab('tab-1', initialTarget)]);
  const [activeTabId, setActiveTabId] = useState('tab-1');
  const [input, setInput] = useState(initialTarget === NEWTAB_URL ? '' : initialTarget);
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>(() => loadBookmarks());
  const [historyItems, setHistoryItems] = useState<BrowserHistoryItem[]>(() => loadHistory());
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [bmLabel, setBmLabel] = useState('');
  const [bmUrl, setBmUrl] = useState('');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [bundledHtml, setBundledHtml] = useState<{
    path: string;
    html: string;
    inlinedCount: number;
    version: number;
  } | null>(null);
  const [iframeNoticeDismissed, setIframeNoticeDismissed] = useState(false);
  const [loadingFrame, setLoadingFrame] = useState(false);
  const [newTabQuery, setNewTabQuery] = useState('');

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const current = activeTab.history[activeTab.idx] ?? NEWTAB_URL;
  const isNewTab = current === NEWTAB_URL;
  const isVfs = current.startsWith('vfs://');
  const vfsPath = isVfs ? current.slice('vfs://'.length) : '';
  const isPdf = isVfs && /\.pdf$/i.test(vfsPath);
  const isHtmlVfs = isVfs && /\.html?$/i.test(vfsPath);
  const isSafeHttp = !isVfs && !isNewTab && /^https?:\/\//i.test(current);
  const isBookmarked = bookmarks.some((b) => b.target === current);

  const localDocs = useMemo(() => {
    void vfsVersion;
    return collectLocalDocs();
  }, [vfsVersion]);

  const vfsContent = useMemo(() => {
    void vfsVersion;
    if (!isVfs || isPdf) return null;
    try {
      if (!kernel.vfs.exists(vfsPath)) return { error: `File not found: ${vfsPath}` };
      return {
        text: kernel.vfs.readFile(vfsPath),
        isHtml: /\.html?$/i.test(vfsPath),
        isMd: /\.md$/i.test(vfsPath),
      };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [isPdf, isVfs, vfsPath, vfsVersion]);

  // Bundle local HTML projects (inline relative CSS, JS, and images) with live reload on VFS save
  useEffect(() => {
    if (!isHtmlVfs) {
      setBundledHtml(null);
      return;
    }
    let cancelled = false;
    void bundleHtmlProject(
      vfsPath,
      (p) => {
        try {
          return kernel.vfs.exists(p) ? kernel.vfs.readFile(p) : null;
        } catch {
          return null;
        }
      },
      async (p) => {
        try {
          return kernel.vfs.exists(p) ? await kernel.vfs.readDataUrl(p) : null;
        } catch {
          return null;
        }
      },
    ).then((res) => {
      if (!cancelled) {
        setBundledHtml({
          path: vfsPath,
          html: res.html,
          inlinedCount: res.inlinedCount,
          version: vfsVersion,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isHtmlVfs, vfsPath, vfsVersion, activeTab.reloadKey]);

  // Load PDF data URL asynchronously when opening a local .pdf
  useEffect(() => {
    if (!isPdf) {
      setPdfUrl(null);
      return;
    }
    let cancelled = false;
    void kernel.vfs
      .readDataUrl(vfsPath)
      .then((data) => {
        if (!cancelled) setPdfUrl(data);
      })
      .catch(() => {
        if (!cancelled) setPdfUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isPdf, vfsPath, vfsVersion]);

  useEffect(() => {
    kernel.setWindowTitle(win.id, `${deriveTabTitle(current)} — Browser`);
  }, [current, win.id]);

  useEffect(() => {
    setInput(current === NEWTAB_URL ? '' : current);
    setLoadingFrame(isSafeHttp);
  }, [activeTab.id, activeTab.reloadKey, current, isSafeHttp]);

  const recordHistory = useCallback((target: string) => {
    if (target === NEWTAB_URL) return;
    const item: BrowserHistoryItem = {
      target,
      title: deriveTabTitle(target),
      visitedAt: Date.now(),
    };
    setHistoryItems((prev) => {
      const next = [item, ...prev.filter((h) => h.target !== target)].slice(0, 30);
      saveHistory(next);
      return next;
    });
  }, []);

  const navigate = useCallback(
    (raw: string, openInNewTab = false) => {
      const norm = normalizeAddressInput(raw);
      if (norm.kind === 'search') {
        window.open(norm.searchUrl, '_blank', 'noopener,noreferrer');
        kernel.notify(
          'Opened web search',
          `Searched "${norm.query}" in a new browser tab.`,
          'info',
          'browser',
        );
        return;
      }
      const nextTarget = norm.target;
      if (openInNewTab) {
        tabSeqRef.current += 1;
        const id = `tab-${tabSeqRef.current}`;
        setTabs((prev) => [...prev, makeTab(id, nextTarget)]);
        setActiveTabId(id);
      } else {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== activeTab.id) return t;
            const nextHist = [...t.history.slice(0, t.idx + 1), nextTarget];
            return { ...t, history: nextHist, idx: nextHist.length - 1 };
          }),
        );
      }
      setInput(nextTarget === NEWTAB_URL ? '' : nextTarget);
      setIframeNoticeDismissed(false);
      recordHistory(nextTarget);
    },
    [activeTab.id, recordHistory],
  );

  const openBlankTab = useCallback(() => {
    tabSeqRef.current += 1;
    const id = `tab-${tabSeqRef.current}`;
    setTabs((prev) => [...prev, makeTab(id, NEWTAB_URL)]);
    setActiveTabId(id);
    setInput('');
    setNewTabQuery('');
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        if (prev.length === 1) {
          return [makeTab(prev[0].id, NEWTAB_URL)];
        }
        const idx = prev.findIndex((t) => t.id === id);
        const next = prev.filter((t) => t.id !== id);
        if (activeTabId === id) {
          const fallback = next[Math.max(0, idx - 1)];
          if (fallback) setActiveTabId(fallback.id);
        }
        return next;
      });
    },
    [activeTabId],
  );

  const toggleBookmark = () => {
    if (isNewTab) return;
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.target === current);
      const next = exists
        ? prev.filter((b) => b.target !== current)
        : [...prev, { label: deriveTabTitle(current), target: current }];
      saveBookmarks(next);
      return next;
    });
  };

  const removeBookmark = (target: string) => {
    setBookmarks((prev) => {
      const next = prev.filter((b) => b.target !== target);
      saveBookmarks(next);
      return next;
    });
  };

  const submitNewBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    const norm = normalizeAddressInput(bmUrl);
    if (norm.kind !== 'navigate' || norm.target === NEWTAB_URL) return;
    const label = bmLabel.trim() || deriveTabTitle(norm.target);
    setBookmarks((prev) => {
      const next = [...prev.filter((b) => b.target !== norm.target), { label, target: norm.target }];
      saveBookmarks(next);
      return next;
    });
    setBmLabel('');
    setBmUrl('');
    setAddingBookmark(false);
  };

  // Keyboard shortcuts when Browser window is active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || !root.closest('.window--active')) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 't') {
        e.preventDefault();
        openBlankTab();
      } else if (k === 'w') {
        e.preventDefault();
        closeTab(activeTab.id);
      } else if (k === 'l') {
        e.preventDefault();
        addressRef.current?.focus();
        addressRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab.id, closeTab, openBlankTab]);

  return (
    <div ref={rootRef} className="web-viewer">
      <div className="browser-tabs" role="tablist" aria-label="Browser tabs">
        {tabs.map((tab) => {
          const url = tab.history[tab.idx] ?? NEWTAB_URL;
          const active = tab.id === activeTab.id;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              className={`browser-tab ${active ? 'active' : ''}`}
              onClick={() => setActiveTabId(tab.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setActiveTabId(tab.id);
              }}
              title={url === NEWTAB_URL ? 'New Tab' : url}
            >
              {url === NEWTAB_URL ? (
                <Home size={12} className="browser-tab__icon" />
              ) : url.startsWith('vfs://') ? (
                <FileText size={12} className="browser-tab__icon" />
              ) : (
                <Globe size={12} className="browser-tab__icon" />
              )}
              <span className="browser-tab__title">{deriveTabTitle(url)}</span>
              <button
                type="button"
                className="browser-tab__close"
                aria-label={`Close ${deriveTabTitle(url)} tab`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="browser-tab-add"
          onClick={openBlankTab}
          title="New Tab (Ctrl+T)"
          aria-label="New Tab"
        >
          <Plus size={13} />
        </button>
      </div>

      <div className="web-viewer__bar">
        <button
          type="button"
          className="icon-btn"
          disabled={activeTab.idx <= 0}
          onClick={() =>
            setTabs((prev) =>
              prev.map((t) => (t.id === activeTab.id ? { ...t, idx: Math.max(0, t.idx - 1) } : t)),
            )
          }
          title="Back"
          aria-label="Back"
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={activeTab.idx >= activeTab.history.length - 1}
          onClick={() =>
            setTabs((prev) =>
              prev.map((t) =>
                t.id === activeTab.id
                  ? { ...t, idx: Math.min(t.history.length - 1, t.idx + 1) }
                  : t,
              ),
            )
          }
          title="Forward"
          aria-label="Forward"
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() =>
            setTabs((prev) =>
              prev.map((t) =>
                t.id === activeTab.id ? { ...t, reloadKey: t.reloadKey + 1 } : t,
              ),
            )
          }
          title="Reload"
          aria-label="Reload"
        >
          <RotateCw size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => navigate(NEWTAB_URL)}
          title="New Tab / Home"
          aria-label="Home"
        >
          <Home size={13} />
        </button>

        <form
          className="web-viewer__form"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(input);
          }}
        >
          {isNewTab ? (
            <Search size={13} />
          ) : isVfs ? (
            <FileText size={13} />
          ) : (
            <Globe size={13} />
          )}
          <input
            ref={addressRef}
            type="text"
            list={`browser-suggestions-${win.id}`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Enter URL, /home/user path, or search query…"
            spellCheck={false}
            aria-label="Address bar"
          />
          <datalist id={`browser-suggestions-${win.id}`}>
            {bookmarks.map((b) => (
              <option key={b.target} value={b.target}>
                {b.label}
              </option>
            ))}
            {localDocs.map((d) => (
              <option key={d.path} value={`vfs://${d.path}`}>
                {d.name}
              </option>
            ))}
          </datalist>
          {!isNewTab && (
            <button
              type="button"
              className={`browser-star-btn ${isBookmarked ? 'active' : ''}`}
              onClick={toggleBookmark}
              title={isBookmarked ? 'Remove bookmark' : 'Bookmark this page'}
              aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark page'}
            >
              <Star size={13} fill={isBookmarked ? 'currentColor' : 'none'} />
            </button>
          )}
        </form>

        {isHtmlVfs && (
          <span
            className="pill pill--ok"
            title={
              bundledHtml && bundledHtml.inlinedCount > 0
                ? `Live project preview — inlined ${bundledHtml.inlinedCount} relative asset${bundledHtml.inlinedCount === 1 ? '' : 's'} (auto-reloads on save)`
                : 'Live HTML preview (auto-reloads on save)'
            }
          >
            {bundledHtml && bundledHtml.inlinedCount > 0
              ? `Live · ${bundledHtml.inlinedCount}`
              : 'Live'}
          </span>
        )}
        {isSafeHttp && (
          <a
            href={current}
            target="_blank"
            rel="noopener noreferrer"
            className="tool-btn"
            title="Open in host browser tab"
          >
            <ExternalLink size={12} />
            <span>Open</span>
          </a>
        )}
      </div>

      <div className="web-viewer__bookmarks">
        <Bookmark size={11} className="muted" aria-hidden="true" />
        {bookmarks.map((b) => (
          <button
            key={b.target}
            type="button"
            className={`web-viewer__bm ${current === b.target ? 'active' : ''}`}
            onClick={() => navigate(b.target)}
            title={b.target}
          >
            {b.label}
          </button>
        ))}
      </div>

      {isSafeHttp && loadingFrame && <div className="browser-loading-bar" aria-hidden="true" />}

      {isSafeHttp && !iframeNoticeDismissed && (
        <div className="web-viewer__notice browser-notice">
          <span>
            Sites like Google or GitHub block embedding via <code>X-Frame-Options</code>. If blank,
            click <strong>Open</strong> to view in a browser tab.
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setIframeNoticeDismissed(true)}
            aria-label="Dismiss notice"
          >
            <X size={12} />
          </button>
        </div>
      )}

      <div className="web-viewer__content">
        {isNewTab ? (
          <div className="browser-home">
            <div className="browser-home__hero">
              <div className="browser-home__mark">
                <Globe size={24} />
              </div>
              <h2>AKOS Browser</h2>
              <p>Lightweight tabbed viewer for local docs, HTML apps, and embeddable sites.</p>
            </div>

            <form
              className="browser-home__search"
              onSubmit={(e) => {
                e.preventDefault();
                navigate(newTabQuery);
              }}
            >
              <Search size={15} />
              <input
                type="text"
                value={newTabQuery}
                onChange={(e) => setNewTabQuery(e.target.value)}
                placeholder="Search the web (opens tab) or enter URL / /home/user path…"
                aria-label="New tab search or URL"
              />
              <button type="submit" className="btn btn--primary">
                Go
              </button>
            </form>

            <section className="browser-home__section">
              <div className="browser-home__section-head">
                <span>Bookmarks</span>
                <button
                  type="button"
                  className="browser-link-btn"
                  onClick={() => setAddingBookmark((v) => !v)}
                >
                  {addingBookmark ? 'Cancel' : '+ Add bookmark'}
                </button>
              </div>

              {addingBookmark && (
                <form className="browser-add-bm" onSubmit={submitNewBookmark}>
                  <input
                    type="text"
                    placeholder="Label (e.g. Docs)"
                    value={bmLabel}
                    onChange={(e) => setBmLabel(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="https://... or /home/user/..."
                    value={bmUrl}
                    onChange={(e) => setBmUrl(e.target.value)}
                    required
                  />
                  <button type="submit" className="btn btn--primary">
                    Save
                  </button>
                </form>
              )}

              <div className="browser-bm-grid">
                {bookmarks.map((b) => (
                  <div key={b.target} className="browser-bm-tile">
                    <button
                      type="button"
                      className="browser-bm-tile__main"
                      onClick={() => navigate(b.target)}
                      title={b.target}
                    >
                      <span className="browser-bm-tile__glyph">
                        {b.target.startsWith('vfs://') ? (
                          <FileText size={16} />
                        ) : (
                          b.label.slice(0, 1).toUpperCase()
                        )}
                      </span>
                      <span className="browser-bm-tile__label">{b.label}</span>
                      <span className="browser-bm-tile__sub">{deriveTabTitle(b.target)}</span>
                    </button>
                    <button
                      type="button"
                      className="browser-bm-tile__del"
                      onClick={() => removeBookmark(b.target)}
                      title="Remove bookmark"
                      aria-label={`Remove ${b.label} bookmark`}
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <div className="browser-home__cols">
              {localDocs.length > 0 && (
                <section className="browser-home__section">
                  <div className="browser-home__section-head">
                    <span>Local Docs &amp; HTML</span>
                  </div>
                  <div className="browser-list">
                    {localDocs.map((doc) => (
                      <button
                        key={doc.path}
                        type="button"
                        className="browser-list__row"
                        onClick={() => navigate(`vfs://${doc.path}`)}
                      >
                        {doc.ext === 'html' || doc.ext === 'htm' ? (
                          <FileCode2 size={13} />
                        ) : (
                          <FileText size={13} />
                        )}
                        <span className="browser-list__name">{doc.name}</span>
                        <span className="browser-list__path">{doc.path}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {historyItems.length > 0 && (
                <section className="browser-home__section">
                  <div className="browser-home__section-head">
                    <span>
                      <Clock size={11} /> Recent
                    </span>
                    <button
                      type="button"
                      className="browser-link-btn"
                      onClick={() => {
                        setHistoryItems([]);
                        saveHistory([]);
                      }}
                    >
                      <Trash2 size={11} /> Clear
                    </button>
                  </div>
                  <div className="browser-list">
                    {historyItems.slice(0, 6).map((h) => (
                      <button
                        key={`${h.target}-${h.visitedAt}`}
                        type="button"
                        className="browser-list__row"
                        onClick={() => navigate(h.target)}
                      >
                        {h.target.startsWith('vfs://') ? (
                          <FileText size={13} />
                        ) : (
                          <Globe size={13} />
                        )}
                        <span className="browser-list__name">{h.title}</span>
                        <span className="browser-list__path">{h.target}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        ) : isVfs ? (
          isPdf ? (
            pdfUrl ? (
              <iframe
                key={`${current}-${activeTab.reloadKey}`}
                title={vfsPath}
                className="web-viewer__frame"
                src={pdfUrl}
              />
            ) : (
              <div className="explorer__empty">Loading PDF preview…</div>
            )
          ) : vfsContent?.error ? (
            <div className="explorer__empty">{vfsContent.error}</div>
          ) : vfsContent?.isHtml ? (
            <iframe
              key={`${current}-${activeTab.reloadKey}-${bundledHtml?.version ?? 0}`}
              title={vfsPath}
              className="web-viewer__frame"
              sandbox="allow-scripts allow-forms"
              srcDoc={
                bundledHtml && bundledHtml.path === vfsPath ? bundledHtml.html : vfsContent.text
              }
            />
          ) : vfsContent?.isMd ? (
            <div className="web-viewer__md">
              <MarkdownPreview source={vfsContent.text ?? ''} />
            </div>
          ) : (
            <pre className="browser-text-view">{vfsContent?.text ?? ''}</pre>
          )
        ) : isSafeHttp ? (
          <iframe
            key={`${current}-${activeTab.reloadKey}`}
            title={current}
            className="web-viewer__frame"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            src={current}
            onLoad={() => setLoadingFrame(false)}
          />
        ) : (
          <div className="explorer__empty">Enter an http(s):// URL or a /home/user file path.</div>
        )}
      </div>
    </div>
  );
}
