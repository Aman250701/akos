import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator } from './apps/Calculator';
import { Explorer } from './apps/Explorer';
import { Settings } from './apps/Settings';
import { TaskManager } from './apps/TaskManager';
import { Terminal } from './apps/Terminal';
import { BootScreen } from './components/BootScreen';
import { ClockDropdown } from './components/ClockDropdown';
import { ControlCenter } from './components/ControlCenter';
import { Desktop } from './components/Desktop';
import { Dock } from './components/Dock';
import { Launcher } from './components/Launcher';
import { DiffModal } from './components/DiffModal';
import { MobileFullscreenPrompt } from './components/MobileFullscreenPrompt';
import { Notifications } from './components/Notifications';
import { OnboardingCard } from './components/OnboardingCard';
import { TopBar } from './components/TopBar';
import { WindowFrame } from './components/WindowFrame';
import { WindowSwitcher } from './components/WindowSwitcher';
import { useKernelBoot, useKernelState } from './kernel/hooks';
import { kernel } from './kernel/kernel';
import { getDockSafeBottom, getTopBarHeight } from './kernel/layout';
import type { SnapZone, WindowState } from './kernel/types';

// Lazy-load heavy modules (CodeMirror 6, media viewer, canvas studio, plugin SDK)
const Editor = lazy(() => import('./apps/Editor').then((m) => ({ default: m.Editor })));
const Playground = lazy(() => import('./apps/Playground').then((m) => ({ default: m.Playground })));
const Gallery = lazy(() => import('./apps/Gallery').then((m) => ({ default: m.Gallery })));
const Paint = lazy(() => import('./apps/Paint').then((m) => ({ default: m.Paint })));
const AppStore = lazy(() => import('./apps/AppStore').then((m) => ({ default: m.AppStore })));
const PluginFrame = lazy(() =>
  import('./components/PluginFrame').then((m) => ({ default: m.PluginFrame })),
);

function AppFallback() {
  return (
    <div className="app-loading" role="status">
      <span className="app-loading__dot" />
      <span>Loading app…</span>
    </div>
  );
}

function renderApp(win: WindowState, state: ReturnType<typeof kernel.getSnapshot>) {
  switch (win.appId) {
    case 'explorer':
      return <Explorer win={win} vfsVersion={state.vfsVersion} />;
    case 'terminal':
      return <Terminal win={win} />;
    case 'editor':
      return (
        <Suspense fallback={<AppFallback />}>
          <Editor win={win} vfsVersion={state.vfsVersion} />
        </Suspense>
      );
    case 'playground':
      return (
        <Suspense fallback={<AppFallback />}>
          <Playground win={win} vfsVersion={state.vfsVersion} />
        </Suspense>
      );
    case 'paint':
      return (
        <Suspense fallback={<AppFallback />}>
          <Paint win={win} />
        </Suspense>
      );
    case 'gallery':
      return (
        <Suspense fallback={<AppFallback />}>
          <Gallery win={win} vfsVersion={state.vfsVersion} />
        </Suspense>
      );
    case 'calculator':
      return <Calculator />;
    case 'tasks':
      return <TaskManager vfsVersion={state.vfsVersion} />;
    case 'store':
      return (
        <Suspense fallback={<AppFallback />}>
          {win.launchArgs?.pluginId ? (
            <PluginFrame win={win} pluginId={win.launchArgs.pluginId} />
          ) : (
            <AppStore vfsVersion={state.vfsVersion} />
          )}
        </Suspense>
      );
    case 'settings':
      return (
        <Settings
          settings={state.settings}
          vfsVersion={state.vfsVersion}
          initialSection={win.launchArgs?.section}
        />
      );
  }
}

export function App() {
  useKernelBoot();
  const state = useKernelState();
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [controlOpen, setControlOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [snapZone, setSnapZone] = useState<SnapZone>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherWins, setSwitcherWins] = useState<WindowState[]>([]);
  const [switcherIdx, setSwitcherIdx] = useState(0);
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const [diffModal, setDiffModal] = useState<{ left?: string } | null>(null);
  const switcherRef = useRef({ open: false, wins: [] as WindowState[], idx: 0 });
  switcherRef.current = { open: switcherOpen, wins: switcherWins, idx: switcherIdx };

  useEffect(() => {
    const onSwUpdate = () => setSwUpdateReady(true);
    const onOpenDiff = (e: Event) => {
      const detail = (e as CustomEvent<{ left?: string }>).detail;
      setDiffModal({ left: detail?.left });
    };
    window.addEventListener('akos:sw-update', onSwUpdate);
    window.addEventListener('akos:open-diff', onOpenDiff);
    return () => {
      window.removeEventListener('akos:sw-update', onSwUpdate);
      window.removeEventListener('akos:open-diff', onOpenDiff);
    };
  }, []);

  // Track virtual keyboard inset on iPad/mobile via visualViewport
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const syncInset = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty('--kb-inset', `${inset}px`);
    };
    syncInset();
    vv.addEventListener('resize', syncInset);
    vv.addEventListener('scroll', syncInset);
    return () => {
      vv.removeEventListener('resize', syncInset);
      vv.removeEventListener('scroll', syncInset);
      document.documentElement.style.removeProperty('--kb-inset');
    };
  }, []);

  useEffect(() => {
    if (!state.booted) return;
    const isEditableOrTerminal = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
        return true;
      }
      return Boolean(target.closest('.cm-editor, .xterm, [data-akos-capture-keys]'));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const cur = kernel.getSnapshot();
      const sw = switcherRef.current;
      const shortcutMode = cur.settings.launcherShortcut ?? 'both';
      const allowCtrlK = shortcutMode === 'both' || shortcutMode === 'ctrl+k';
      const allowAltSpace = shortcutMode === 'both' || shortcutMode === 'alt+space';

      if (allowCtrlK && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setLauncherOpen((v) => !v);
      } else if (allowAltSpace && e.altKey && e.code === 'Space') {
        e.preventDefault();
        setLauncherOpen((v) => !v);
      } else if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        kernel.openApp('terminal');
      } else if (e.ctrlKey && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const next = e.key === 'ArrowLeft' ? (cur.activeWorkspace + 2) % 3 : (cur.activeWorkspace + 1) % 3;
        kernel.switchWorkspace(next);
        kernel.notify(`Workspace ${next + 1}`, 'Use Ctrl+Alt+Left/Right to switch.', 'info');
      } else if (e.altKey && e.key === 'Tab') {
        e.preventDefault();
        const wsWins = cur.windows.filter((w) => w.workspace === cur.activeWorkspace);
        if (wsWins.length === 0) return;
        if (!sw.open) {
          const ordered = [...wsWins].sort((a, b) => b.zIndex - a.zIndex);
          const startIdx = ordered.length > 1 ? (e.shiftKey ? ordered.length - 1 : 1) : 0;
          setSwitcherWins(ordered);
          setSwitcherIdx(startIdx);
          setSwitcherOpen(true);
        } else {
          setSwitcherIdx((i) =>
            e.shiftKey
              ? (i - 1 + sw.wins.length) % sw.wins.length
              : (i + 1) % sw.wins.length,
          );
        }
      } else if (e.key === 'Escape' && sw.open) {
        e.preventDefault();
        setSwitcherOpen(false);
      } else if (
        (cur.settings.enableAltSnap ?? true) &&
        e.altKey &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
      ) {
        // Never hijack word-jump/line-move inside CodeMirror, xterm, or form inputs
        if (isEditableOrTerminal(e.target)) return;
        const active = cur.windows.find((w) => w.id === cur.activeWindowId);
        if (!active) return;
        e.preventDefault();
        if (e.key === 'ArrowLeft') kernel.snapWindow(active.id, 'left');
        else if (e.key === 'ArrowRight') kernel.snapWindow(active.id, 'right');
        else if (e.key === 'ArrowUp') kernel.toggleMaximizeWindow(active.id);
        else if (e.key === 'ArrowDown') {
          if (active.state === 'maximized') kernel.toggleMaximizeWindow(active.id);
          else kernel.minimizeWindow(active.id);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const sw = switcherRef.current;
      if (e.key === 'Alt' && sw.open) {
        const chosen = sw.wins[sw.idx];
        setSwitcherOpen(false);
        if (chosen) kernel.focusWindow(chosen.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [state.booted]);

  const visibleWindows = state.windows.filter((w) => w.workspace === state.activeWorkspace);
  const occupiedWorkspaces = useMemo(
    () => [...new Set(state.windows.map((w) => w.workspace))],
    [state.windows],
  );
  const activeWindow = visibleWindows.find((w) => w.id === state.activeWindowId) ?? null;
  const procCount = state.processCount;

  const openLauncher = useCallback(() => setLauncherOpen(true), []);
  const toggleControl = useCallback(() => {
    setCalendarOpen(false);
    setControlOpen((v) => !v);
  }, []);
  const toggleCalendar = useCallback(() => {
    setControlOpen(false);
    setCalendarOpen((v) => !v);
  }, []);

  const topH = getTopBarHeight();
  const dockH = getDockSafeBottom();
  const snapStyle =
    snapZone === 'left'
      ? { left: 8, top: topH + 8, width: 'calc(50vw - 12px)', height: `calc(100dvh - ${topH + dockH + 16}px)` }
      : snapZone === 'right'
        ? { left: 'calc(50vw + 4px)', top: topH + 8, width: 'calc(50vw - 12px)', height: `calc(100dvh - ${topH + dockH + 16}px)` }
        : snapZone === 'top'
          ? { left: 6, top: topH + 6, width: 'calc(100vw - 12px)', height: `calc(100dvh - ${topH + dockH + 12}px)` }
          : null;

  return (
    <div className="os-root">
      <Desktop
        settings={state.settings}
        vfsVersion={state.vfsVersion}
        booted={state.booted}
        onOpenLauncher={openLauncher}
      />

      {state.booted && (
        <>
          <TopBar
            settings={state.settings}
            activeWindow={activeWindow}
            activeWorkspace={state.activeWorkspace}
            occupiedWorkspaces={occupiedWorkspaces}
            processCount={procCount}
            notificationCount={state.notificationHistory.length}
            controlOpen={controlOpen}
            calendarOpen={calendarOpen}
            onToggleControl={toggleControl}
            onToggleCalendar={toggleCalendar}
            onOpenLauncher={openLauncher}
          />

          <ControlCenter
            open={controlOpen}
            onClose={() => setControlOpen(false)}
            settings={state.settings}
            history={state.notificationHistory}
          />

          <ClockDropdown
            open={calendarOpen}
            onClose={() => setCalendarOpen(false)}
            settings={state.settings}
          />

          {snapStyle && <div className="snap-preview" style={snapStyle} />}

          {visibleWindows.map((win) => (
            <WindowFrame
              key={win.id}
              win={win}
              isActive={win.id === state.activeWindowId}
              onSnapPreview={setSnapZone}
            >
              {renderApp(win, state)}
            </WindowFrame>
          ))}

          <Dock
            windows={state.windows}
            activeWindowId={state.activeWindowId}
            pinnedApps={state.settings.pinnedApps}
            onOpenLauncher={openLauncher}
          />

          <Launcher
            open={launcherOpen}
            onClose={() => setLauncherOpen(false)}
            vfsVersion={state.vfsVersion}
            favoriteApps={state.settings.favoriteApps}
          />

          {switcherOpen && (
            <WindowSwitcher
              windows={switcherWins}
              selectedIndex={switcherIdx}
              onSelect={(winId) => {
                setSwitcherOpen(false);
                kernel.focusWindow(winId);
              }}
            />
          )}

          <Notifications items={state.notifications} />
          <OnboardingCard
            onOpenLauncher={openLauncher}
            onOpenTerminal={() => kernel.openApp('terminal', { tab: 'linux' })}
            onOpenExplorer={() => kernel.openApp('explorer')}
          />
          {swUpdateReady && (
            <div className="sw-update-banner" role="status">
              <span>New version of AKOS is ready.</span>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => window.location.reload()}
              >
                Reload
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setSwUpdateReady(false)}
              >
                Later
              </button>
            </div>
          )}
          {diffModal && (
            <DiffModal initialLeft={diffModal.left} onClose={() => setDiffModal(null)} />
          )}
          <MobileFullscreenPrompt booted={state.booted} />
        </>
      )}

      {!state.booted && <BootScreen logs={state.bootLogs} onSkip={kernel.finishBoot} />}
    </div>
  );
}

export default App;
