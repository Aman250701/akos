import { useEffect, useState } from 'react';
import { AppStore } from './apps/AppStore';
import { Calculator } from './apps/Calculator';
import { Editor } from './apps/Editor';
import { Explorer } from './apps/Explorer';
import { Gallery } from './apps/Gallery';
import { Paint } from './apps/Paint';
import { Playground } from './apps/Playground';
import { Settings } from './apps/Settings';
import { TaskManager } from './apps/TaskManager';
import { Terminal } from './apps/Terminal';
import { BootScreen } from './components/BootScreen';
import { ControlCenter } from './components/ControlCenter';
import { Desktop } from './components/Desktop';
import { Dock } from './components/Dock';
import { Launcher } from './components/Launcher';
import { Notifications } from './components/Notifications';
import { PluginFrame } from './components/PluginFrame';
import { TopBar } from './components/TopBar';
import { WindowFrame } from './components/WindowFrame';
import { WindowSwitcher } from './components/WindowSwitcher';
import { useKernelBoot, useKernelState } from './kernel/hooks';
import { kernel } from './kernel/kernel';
import type { SnapZone, WindowState } from './kernel/types';

function renderApp(win: WindowState, state: ReturnType<typeof kernel.getSnapshot>) {
  switch (win.appId) {
    case 'explorer':
      return <Explorer win={win} vfsVersion={state.vfsVersion} />;
    case 'terminal':
      return <Terminal win={win} />;
    case 'editor':
      return <Editor win={win} vfsVersion={state.vfsVersion} />;
    case 'playground':
      return <Playground win={win} vfsVersion={state.vfsVersion} />;
    case 'paint':
      return <Paint win={win} />;
    case 'gallery':
      return <Gallery win={win} vfsVersion={state.vfsVersion} />;
    case 'calculator':
      return <Calculator />;
    case 'tasks':
      return <TaskManager procVersion={state.procVersion} vfsVersion={state.vfsVersion} />;
    case 'store':
      if (win.launchArgs?.pluginId) {
        return <PluginFrame win={win} pluginId={win.launchArgs.pluginId} />;
      }
      return <AppStore vfsVersion={state.vfsVersion} />;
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
  const [snapZone, setSnapZone] = useState<SnapZone>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherWins, setSwitcherWins] = useState<WindowState[]>([]);
  const [switcherIdx, setSwitcherIdx] = useState(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!state.booted) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setLauncherOpen((v) => !v);
      } else if (e.altKey && e.code === 'Space') {
        e.preventDefault();
        setLauncherOpen((v) => !v);
      } else if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        kernel.openApp('terminal');
      } else if (e.ctrlKey && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const cur = kernel.getSnapshot().activeWorkspace;
        const next = e.key === 'ArrowLeft' ? (cur + 2) % 3 : (cur + 1) % 3;
        kernel.switchWorkspace(next);
        kernel.notify(`Workspace ${next + 1}`, 'Use Ctrl+Alt+Left/Right to switch.', 'info');
      } else if (e.altKey && e.key === 'Tab') {
        e.preventDefault();
        const cur = kernel.getSnapshot();
        const wsWins = cur.windows.filter((w) => w.workspace === cur.activeWorkspace);
        if (wsWins.length === 0) return;
        if (!switcherOpen) {
          const ordered = [...wsWins].sort((a, b) => b.zIndex - a.zIndex);
          const startIdx = ordered.length > 1 ? (e.shiftKey ? ordered.length - 1 : 1) : 0;
          setSwitcherWins(ordered);
          setSwitcherIdx(startIdx);
          setSwitcherOpen(true);
        } else {
          setSwitcherIdx((i) =>
            e.shiftKey
              ? (i - 1 + switcherWins.length) % switcherWins.length
              : (i + 1) % switcherWins.length,
          );
        }
      } else if (e.key === 'Escape' && switcherOpen) {
        e.preventDefault();
        setSwitcherOpen(false);
      } else if (e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        const cur = kernel.getSnapshot();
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
      if (e.key === 'Alt' && switcherOpen) {
        const chosen = switcherWins[switcherIdx];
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
  }, [state.booted, switcherOpen, switcherWins, switcherIdx]);

  const visibleWindows = state.windows.filter((w) => w.workspace === state.activeWorkspace);
  const occupiedWorkspaces = [...new Set(state.windows.map((w) => w.workspace))];
  const activeWindow = visibleWindows.find((w) => w.id === state.activeWindowId) ?? null;
  const procCount = kernel.procs.list().length;

  const snapStyle =
    snapZone === 'left'
      ? { left: 8, top: 42, width: 'calc(50vw - 12px)', height: 'calc(100vh - 128px)' }
      : snapZone === 'right'
        ? { left: 'calc(50vw + 4px)', top: 42, width: 'calc(50vw - 12px)', height: 'calc(100vh - 128px)' }
        : snapZone === 'top'
          ? { left: 6, top: 40, width: 'calc(100vw - 12px)', height: 'calc(100vh - 124px)' }
          : null;

  return (
    <div className="os-root">
      <Desktop
        settings={state.settings}
        vfsVersion={state.vfsVersion}
        booted={state.booted}
        onOpenLauncher={() => setLauncherOpen(true)}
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
            onToggleControl={() => setControlOpen((v) => !v)}
            onOpenLauncher={() => setLauncherOpen(true)}
          />

          <ControlCenter
            open={controlOpen}
            onClose={() => setControlOpen(false)}
            settings={state.settings}
            history={state.notificationHistory}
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
            onOpenLauncher={() => setLauncherOpen(true)}
          />

          <Launcher
            open={launcherOpen}
            onClose={() => setLauncherOpen(false)}
            vfsVersion={state.vfsVersion}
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
        </>
      )}

      {!state.booted && <BootScreen logs={state.bootLogs} onSkip={kernel.finishBoot} />}
    </div>
  );
}

export default App;
