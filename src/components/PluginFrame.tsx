import { useEffect, useMemo, useRef } from 'react';
import { kernel } from '../kernel/kernel';
import { loadInstalledPlugins, type PluginManifest } from '../kernel/pluginSdk';
import type { NotificationLevel, WindowState } from '../kernel/types';
import { normalizePath } from '../kernel/vfs';

interface PluginFrameProps {
  win: WindowState;
  pluginId: string;
}

function injectSdk(manifest: PluginManifest, nonce: string): string {
  const sdk = `<script>
(function() {
  const NONCE = ${JSON.stringify(nonce)};
  let seq = 1;
  const pending = new Map();
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.source !== 'akos-host' || d.nonce !== NONCE) return;
    const item = pending.get(d.reqId);
    if (!item) return;
    pending.delete(d.reqId);
    if (d.error) item.reject(new Error(d.error));
    else item.resolve(d.result);
  });
  function call(op, payload) {
    const reqId = seq++;
    return new Promise((resolve, reject) => {
      pending.set(reqId, { resolve, reject });
      parent.postMessage({ source: 'akos-plugin', nonce: NONCE, reqId, op, payload }, '*');
    });
  }
  window.akos = {
    notify: (title, body, level) => call('notify', { title, body, level }),
    setTitle: (title) => call('window:title', { title }),
    app: { info: () => call('app:info', {}) },
    vfs: {
      readdir: (path) => call('vfs:readdir', { path }),
      readFile: (path) => call('vfs:read', { path }),
      writeFile: (path, content) => call('vfs:write', { path, content }),
    },
  };
})();
</script>`;
  if (/<head[^>]*>/i.test(manifest.html)) {
    return manifest.html.replace(/<head[^>]*>/i, (m) => `${m}\n${sdk}`);
  }
  return `${sdk}\n${manifest.html}`;
}

function assertSafeUserPath(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Invalid path');
  const norm = normalizePath(raw);
  if (!norm.startsWith('/home/user')) {
    throw new Error('Sandbox blocks paths outside /home/user');
  }
  if (norm.startsWith('/home/user/.trash')) {
    throw new Error('Plugins cannot access Recycle Bin');
  }
  return norm;
}

export function PluginFrame({ win, pluginId }: PluginFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const nonceRef = useRef(`plg-${win.id}-${Math.random().toString(36).slice(2, 8)}`);

  const plugin = useMemo(() => {
    return loadInstalledPlugins(kernel.vfs).find((p) => p.id === pluginId) ?? null;
  }, [pluginId]);

  useEffect(() => {
    if (!plugin) return;
    kernel.setWindowTitle(win.id, plugin.name);

    const onMessage = async (e: MessageEvent) => {
      if (e.source !== iframeRef.current?.contentWindow) return;
      const msg = e.data as {
        source?: string;
        nonce?: string;
        reqId?: number;
        op?: string;
        payload?: Record<string, unknown>;
      };
      if (!msg || msg.source !== 'akos-plugin' || msg.nonce !== nonceRef.current) return;

      const reply = (result?: unknown, error?: string) => {
        iframeRef.current?.contentWindow?.postMessage(
          { source: 'akos-host', nonce: nonceRef.current, reqId: msg.reqId, result, error },
          '*',
        );
      };

      try {
        switch (msg.op) {
          case 'app:info':
            reply({ id: plugin.id, name: plugin.name, version: plugin.version, permissions: plugin.permissions });
            break;
          case 'notify':
            if (!plugin.permissions.includes('notify')) throw new Error('Missing permission: notify');
            kernel.notify(
              String(msg.payload?.title ?? plugin.name),
              String(msg.payload?.body ?? ''),
              (msg.payload?.level as NotificationLevel) ?? 'info',
              'store',
            );
            reply(true);
            break;
          case 'window:title':
            if (!plugin.permissions.includes('window')) throw new Error('Missing permission: window');
            kernel.setWindowTitle(win.id, String(msg.payload?.title ?? plugin.name));
            reply(true);
            break;
          case 'vfs:readdir': {
            if (!plugin.permissions.includes('vfs:read')) throw new Error('Missing permission: vfs:read');
            const dir = assertSafeUserPath(msg.payload?.path);
            reply(kernel.vfs.readdir(dir).map((n) => ({ name: n.name, path: n.path, type: n.type, size: n.size })));
            break;
          }
          case 'vfs:read': {
            if (!plugin.permissions.includes('vfs:read')) throw new Error('Missing permission: vfs:read');
            const file = assertSafeUserPath(msg.payload?.path);
            reply(kernel.vfs.exists(file) ? kernel.vfs.readFile(file) : '');
            break;
          }
          case 'vfs:write': {
            if (!plugin.permissions.includes('vfs:write')) throw new Error('Missing permission: vfs:write');
            const file = assertSafeUserPath(msg.payload?.path);
            await kernel.vfs.writeFile(file, String(msg.payload?.content ?? ''));
            reply(true);
            break;
          }
          default:
            reply(undefined, `Unknown syscall: ${msg.op}`);
        }
      } catch (err) {
        reply(undefined, err instanceof Error ? err.message : String(err));
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [plugin, win.id]);

  if (!plugin) {
    return (
      <div className="explorer__empty">
        Plugin &ldquo;{pluginId}&rdquo; is not installed. Open App Store &amp; SDK to reinstall it.
      </div>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      title={plugin.name}
      sandbox="allow-scripts"
      srcDoc={injectSdk(plugin, nonceRef.current)}
      className="plugin-iframe"
    />
  );
}
