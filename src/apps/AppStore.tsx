import { useMemo, useState } from 'react';
import { Code2, Download, Play, Plus, Puzzle, Trash2 } from 'lucide-react';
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

export function AppStore({ vfsVersion }: { vfsVersion: number }) {
  const [tab, setTab] = useState<'store' | 'installed' | 'create'>('store');
  const [name, setName] = useState('Hello Plugin');
  const [desc, setDesc] = useState('A custom sandboxed AKOS plugin.');
  const [perms, setPerms] = useState<PluginPermission[]>(['notify', 'window']);
  const [html, setHtml] = useState(SAMPLE_PLUGIN_HTML);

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

  return (
    <div className="store">
      <div className="subtabs">
        <button type="button" className={`subtabs__btn ${tab === 'store' ? 'active' : ''}`} onClick={() => setTab('store')}>
          <Puzzle size={14} />
          <span>Catalog ({BUILTIN_PLUGINS.length})</span>
        </button>
        <button type="button" className={`subtabs__btn ${tab === 'installed' ? 'active' : ''}`} onClick={() => setTab('installed')}>
          <Play size={14} />
          <span>Installed ({installed.length})</span>
        </button>
        <button type="button" className={`subtabs__btn ${tab === 'create' ? 'active' : ''}`} onClick={() => setTab('create')}>
          <Code2 size={14} />
          <span>Create Plugin</span>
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

        {tab === 'installed' && (
          installed.length === 0 ? (
            <div className="explorer__empty">
              No plugins installed yet. Install one from Catalog or create your own!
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
