import { useMemo, useState, useSyncExternalStore } from 'react';
import { Code2, Download, Package, Play, Plus, Puzzle, Terminal, Trash2 } from 'lucide-react';
import { kernel } from '../kernel/kernel';
import {
  BUILTIN_PLUGINS,
  loadInstalledPlugins,
  saveInstalledPlugins,
  type PluginManifest,
  type PluginPermission,
} from '../kernel/pluginSdk';

const SAMPLE_PLUGIN_HTML = `<!doctype html>
<html><body style="font-family:system-ui;background:#0f172a;color:#f8fafc;padding:20px">
  <h2>My Custom AKOS Plugin</h2>
  <button id="hi">Send Notification</button>
  <script>
    document.getElementById('hi').onclick = () => {
      akos.notify('Hello from Plugin!', 'Running safely inside a sandboxed iframe.', 'success');
    };
  </script>
</body></html>`;

interface ApkPackageInfo {
  pkg: string;
  title: string;
  desc: string;
  tag: string;
}

const APK_PACKAGES: ApkPackageInfo[] = [
  { pkg: 'python3', title: 'Python 3', desc: 'CPython interpreter & standard library for scripting.', tag: 'runtime' },
  { pkg: 'git', title: 'Git', desc: 'Distributed version control system for repositories.', tag: 'vcs' },
  { pkg: 'build-base', title: 'GCC / build-base', desc: 'C/C++ compiler toolchain (`gcc`, `g++`, `make`, `musl-dev`).', tag: 'compiler' },
  { pkg: 'nodejs', title: 'Node.js', desc: 'JavaScript runtime inside the Alpine Linux guest.', tag: 'runtime' },
  { pkg: 'vim', title: 'Vim', desc: 'Full modal text editor for terminal editing.', tag: 'editor' },
  { pkg: 'curl', title: 'cURL', desc: 'Command-line HTTP/HTTPS client and transfer tool.', tag: 'net' },
  { pkg: 'jq', title: 'jq', desc: 'Lightweight CLI processor for slicing JSON streams.', tag: 'utility' },
  { pkg: 'htop', title: 'htop', desc: 'Interactive terminal process viewer and system monitor.', tag: 'system' },
];

export function AppStore({ vfsVersion }: { vfsVersion: number }) {
  const [tab, setTab] = useState<'store' | 'apk' | 'installed' | 'create'>('store');
  const [name, setName] = useState('Hello Plugin');
  const [desc, setDesc] = useState('A custom sandboxed AKOS plugin.');
  const [perms, setPerms] = useState<PluginPermission[]>(['notify', 'window']);
  const [html, setHtml] = useState(SAMPLE_PLUGIN_HTML);
  const [customPkg, setCustomPkg] = useState('');

  const vm = useSyncExternalStore(
    kernel.linux.subscribe,
    kernel.linux.getSnapshot,
    kernel.linux.getSnapshot,
  );

  const installed = useMemo<PluginManifest[]>(() => {
    void vfsVersion;
    return loadInstalledPlugins(kernel.vfs);
  }, [vfsVersion]);

  const installedIds = new Set(installed.map((p) => p.id));

  const installPlugin = async (manifest: PluginManifest) => {
    const next = [...installed.filter((p) => p.id !== manifest.id), manifest];
    await saveInstalledPlugins(kernel.vfs, next);
    kernel.notify('Plugin installed', `${manifest.name} is ready to launch.`, 'success', 'store');
  };

  const uninstallPlugin = async (id: string) => {
    const next = installed.filter((p) => p.id !== id);
    await saveInstalledPlugins(kernel.vfs, next);
    kernel.notify('Plugin removed', `Uninstalled ${id}.`, 'info', 'store');
  };

  const launchPlugin = (manifest: PluginManifest) => {
    kernel.openApp('store', { pluginId: manifest.id });
  };

  const exportPlugin = (manifest: PluginManifest) => {
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${manifest.id}.akos-plugin.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const togglePerm = (perm: PluginPermission) => {
    setPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const createCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim() || 'Custom Plugin';
    const id = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `plugin-${Date.now()}`;
    const manifest: PluginManifest = {
      id,
      name: trimmed,
      description: desc.trim() || 'Custom sandboxed plugin',
      version: '1.0.0',
      author: kernel.getSnapshot().settings.username,
      permissions: perms,
      html,
    };
    await installPlugin(manifest);
    setTab('installed');
  };

  const runApkInstall = (pkgName: string) => {
    const clean = pkgName.trim().replace(/[^a-zA-Z0-9_.+-]/g, '');
    if (!clean) return;
    if (vm.distro !== 'alpine') {
      kernel.linux.setDistro('alpine');
    }
    const cmd = `ls /var/cache/apk/APKINDEX* >/dev/null 2>&1 || apk update; apk add ${clean}`;
    kernel.openApp('terminal', { tab: 'linux' });
    kernel.linux.runCommand(cmd);
    kernel.notify(
      `Installing ${clean}`,
      vm.shellReady
        ? `Running apk add ${clean} in Alpine Linux.`
        : 'Queued in Alpine Linux VM — will install once booted.',
      'info',
      'terminal',
    );
  };

  return (
    <div className="store">
      <div className="subtabs">
        <button type="button" className={`subtabs__btn ${tab === 'store' ? 'active' : ''}`} onClick={() => setTab('store')}>
          <Puzzle size={14} />
          <span>Plugins ({BUILTIN_PLUGINS.length})</span>
        </button>
        <button type="button" className={`subtabs__btn ${tab === 'apk' ? 'active' : ''}`} onClick={() => setTab('apk')}>
          <Package size={14} />
          <span>Linux (apk)</span>
        </button>
        <button type="button" className={`subtabs__btn ${tab === 'installed' ? 'active' : ''}`} onClick={() => setTab('installed')}>
          <Play size={14} />
          <span>Installed ({installed.length})</span>
        </button>
        <button type="button" className={`subtabs__btn ${tab === 'create' ? 'active' : ''}`} onClick={() => setTab('create')}>
          <Code2 size={14} />
          <span>Create</span>
        </button>
      </div>

      <div className="store__body">
        {tab === 'store' && (
          <div className="store__grid">
            {BUILTIN_PLUGINS.map((plugin) => {
              const isInst = installedIds.has(plugin.id);
              return (
                <div key={plugin.id} className="store-card">
                  <div className="store-card__head">
                    <div>
                      <div className="store-card__title">{plugin.name}</div>
                      <div className="muted small">v{plugin.version} · {plugin.author}</div>
                    </div>
                    <span className={`pill pill--${isInst ? 'ok' : 'muted'}`}>
                      {isInst ? 'Installed' : 'Sandboxed'}
                    </span>
                  </div>
                  <p className="store-card__desc">{plugin.description}</p>
                  <div className="store-card__perms">
                    {plugin.permissions.map((perm) => (
                      <span key={perm} className="perm-chip mono">{perm}</span>
                    ))}
                  </div>
                  <div className="store-card__actions">
                    {isInst ? (
                      <>
                        <button type="button" className="btn btn--primary" onClick={() => launchPlugin(plugin)}>
                          <Play size={13} />
                          <span>Launch</span>
                        </button>
                        <button type="button" className="btn btn--danger" onClick={() => void uninstallPlugin(plugin.id)}>
                          <Trash2 size={13} />
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn btn--primary" onClick={() => void installPlugin(plugin)}>
                        <Plus size={14} />
                        <span>Install</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'apk' && (
          <div className="apk-pane">
            <div className="apk-banner">
              <div>
                <div className="strong">Alpine Linux 3.25 Package Installer</div>
                <div className="muted small">
                  {vm.distro !== 'alpine'
                    ? 'Buildroot 6.8 is selected — clicking Install switches to Alpine 3.25 and queues apk add.'
                    : vm.shellReady
                      ? 'Alpine Linux VM is live. Packages install directly over the active network relay.'
                      : vm.status === 'booting'
                        ? 'Alpine Linux VM is still booting — installs are queued and run automatically when ready.'
                        : 'Alpine Linux VM is stopped — clicking Install starts it and runs apk add automatically.'}
                </div>
              </div>
              <button
                type="button"
                className="tool-btn"
                onClick={() => kernel.openApp('terminal', { tab: 'linux' })}
              >
                <Terminal size={13} />
                <span>Open VM</span>
              </button>
            </div>

            <form
              className="apk-custom"
              onSubmit={(e) => {
                e.preventDefault();
                if (!customPkg.trim()) return;
                runApkInstall(customPkg);
                setCustomPkg('');
              }}
            >
              <input
                type="text"
                value={customPkg}
                onChange={(e) => setCustomPkg(e.target.value)}
                placeholder="Install any Alpine package name (e.g. neofetch, tree, bash)…"
              />
              <button type="submit" className="btn btn--primary" disabled={!customPkg.trim()}>
                <Plus size={14} />
                <span>apk add</span>
              </button>
            </form>

            <div className="store__grid">
              {APK_PACKAGES.map((item) => (
                <div key={item.pkg} className="store-card">
                  <div className="store-card__head">
                    <div>
                      <div className="store-card__title">{item.title}</div>
                      <div className="muted small mono">{item.pkg}</div>
                    </div>
                    <span className="pill pill--muted">{item.tag}</span>
                  </div>
                  <p className="store-card__desc">{item.desc}</p>
                  <div className="store-card__actions">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => runApkInstall(item.pkg)}
                    >
                      <Package size={13} />
                      <span>Install</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'installed' && (
          installed.length === 0 ? (
            <div className="explorer__empty">
              No plugins installed yet. Install one from Plugins or create your own!
            </div>
          ) : (
            <div className="store__grid">
              {installed.map((plugin) => (
                <div key={plugin.id} className="store-card">
                  <div className="store-card__head">
                    <div>
                      <div className="store-card__title">{plugin.name}</div>
                      <div className="muted small mono">{plugin.id} · v{plugin.version}</div>
                    </div>
                  </div>
                  <p className="store-card__desc">{plugin.description}</p>
                  <div className="store-card__perms">
                    {plugin.permissions.map((perm) => (
                      <span key={perm} className="perm-chip mono">{perm}</span>
                    ))}
                  </div>
                  <div className="store-card__actions">
                    <button type="button" className="btn btn--primary" onClick={() => launchPlugin(plugin)}>
                      <Play size={13} />
                      <span>Launch</span>
                    </button>
                    <button type="button" className="btn btn--ghost" onClick={() => exportPlugin(plugin)} title="Export JSON">
                      <Download size={13} />
                    </button>
                    <button type="button" className="btn btn--danger" onClick={() => void uninstallPlugin(plugin.id)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'create' && (
          <form className="store-create" onSubmit={(e) => void createCustom(e)}>
            <div className="store-create__row">
              <label>
                <span>Plugin Name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                <span>Description</span>
                <input value={desc} onChange={(e) => setDesc(e.target.value)} />
              </label>
            </div>

            <div>
              <div className="small muted" style={{ marginBottom: 6 }}>Permissions (enforced by AKOS host)</div>
              <div className="store-card__perms">
                {(['vfs:read', 'vfs:write', 'notify', 'window'] as const).map((perm) => (
                  <button
                    key={perm}
                    type="button"
                    className={`perm-chip perm-chip--btn mono ${perms.includes(perm) ? 'active' : ''}`}
                    onClick={() => togglePerm(perm)}
                  >
                    {perm}
                  </button>
                ))}
              </div>
            </div>

            <label className="store-create__code">
              <span>HTML / JS Bundle (<code>window.akos</code> SDK auto-injected)</span>
              <textarea value={html} onChange={(e) => setHtml(e.target.value)} spellCheck={false} />
            </label>

            <div>
              <button type="submit" className="btn btn--primary">
                <Plus size={14} />
                <span>Install Custom Plugin</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
