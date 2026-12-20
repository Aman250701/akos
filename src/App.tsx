import { useEffect, useState } from 'react';
import { Calculator } from './apps/Calculator';
import { Editor } from './apps/Editor';
import { Explorer } from './apps/Explorer';
import { Paint } from './apps/Paint';
import { Settings } from './apps/Settings';
import { TaskManager } from './apps/TaskManager';
import { Terminal } from './apps/Terminal';
import { BootScreen } from './components/BootScreen';
import { Desktop } from './components/Desktop';
import { Dock } from './components/Dock';
import { Launcher } from './components/Launcher';
import { Notifications } from './components/Notifications';
import { TopBar } from './components/TopBar';
import { WindowFrame } from './components/WindowFrame';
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
    case 'paint':
      return <Paint win={win} />;
    case 'calculator':
      return <Calculator />;
    case 'tasks':
      return <TaskManager procVersion={state.procVersion} vfsVersion={state.vfsVersion} />;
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
  const [snapZone, setSnapZone] = useState<SnapZone>(null);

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
      } else if (e.altKey && e.key === 'Tab') {
        e.preventDefault();
        kernel.cycleFocus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.booted]);

  const activeWindow = state.windows.find((w) => w.id === state.activeWindowId) ?? null;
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
            processCount={procCount}
            onOpenLauncher={() => setLauncherOpen(true)}
          />

          {snapStyle && <div className="snap-preview" style={snapStyle} />}

          {state.windows.map((win) => (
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

          <Notifications items={state.notifications} />
        </>
      )}

      {!state.booted && <BootScreen logs={state.bootLogs} onSkip={kernel.finishBoot} />}
    </div>
  );
}

export default App;
