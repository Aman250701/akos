import type { VirtualFileSystem } from './vfs';

export type PluginPermission = 'vfs:read' | 'vfs:write' | 'notify' | 'window';

export interface PluginManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  author: string;
  permissions: PluginPermission[];
  html: string;
}

export const PLUGINS_PATH = '/etc/akos/plugins.json';

export const BUILTIN_PLUGINS: PluginManifest[] = [
  {
    id: 'sticky-note',
    name: 'Sticky Note',
    description: 'Quick persistent scratchpad synced to /home/user/Documents/sticky.txt.',
    version: '1.0.0',
    author: 'AKOS',
    permissions: ['vfs:read', 'vfs:write', 'notify'],
    html: `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;height:100vh;display:flex;flex-direction:column;background:#1e1b0f;color:#fef3c7;font-family:system-ui,sans-serif}
header{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:#292412;border-bottom:1px solid #453c1b;font-size:12px}
button{border:0;border-radius:6px;padding:5px 10px;background:#f59e0b;color:#140f02;font-weight:700;cursor:pointer}
textarea{flex:1;border:0;outline:0;resize:none;padding:14px;background:transparent;color:#fef3c7;font:13.5px/1.6 system-ui,sans-serif}
</style></head><body>
<header><span>/home/user/Documents/sticky.txt</span><button id="save">Save</button></header>
<textarea id="pad" placeholder="Write a quick note..."></textarea>
<script>
const pad = document.getElementById('pad');
akos.vfs.readFile('/home/user/Documents/sticky.txt').then(t => { if (t) pad.value = t; });
document.getElementById('save').onclick = async () => {
  await akos.vfs.writeFile('/home/user/Documents/sticky.txt', pad.value);
  akos.notify('Sticky Note saved', 'Updated /home/user/Documents/sticky.txt', 'success');
};
</script></body></html>`,
  },
  {
    id: 'pomodoro',
    name: 'Pomodoro Timer',
    description: 'Focus timer that updates its own window title and notifies on completion.',
    version: '1.0.0',
    author: 'AKOS',
    permissions: ['notify', 'window'],
    html: `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;height:100vh;display:grid;place-items:center;background:#0b1120;color:#f1f5f9;font-family:system-ui,sans-serif;text-align:center}
.time{font:700 54px ui-monospace,monospace;letter-spacing:2px;color:#38bdf8;margin:8px 0 18px}
button{border:1px solid #334155;border-radius:9px;padding:8px 16px;margin:0 4px;background:#1e293b;color:#f8fafc;font-weight:600;cursor:pointer}
.pri{background:#38bdf8;border-color:transparent;color:#051320}
</style></head><body><div>
<div style="color:#94a3b8;font-size:12px;text-transform:uppercase;letter-spacing:1.5px">Focus Session</div>
<div class="time" id="t">25:00</div>
<div><button class="pri" id="go">Start</button><button id="rst">Reset</button></div>
</div><script>
let secs = 25 * 60, timer = null;
const el = document.getElementById('t'), go = document.getElementById('go');
function draw() {
  const m = String(Math.floor(secs / 60)).padStart(2,'0');
  const s = String(secs % 60).padStart(2,'0');
  el.textContent = m + ':' + s;
  akos.setTitle(timer ? '⏱ ' + m + ':' + s + ' — Pomodoro' : 'Pomodoro Timer');
}
go.onclick = () => {
  if (timer) { clearInterval(timer); timer = null; go.textContent = 'Start'; draw(); return; }
  go.textContent = 'Pause';
  timer = setInterval(() => {
    secs--;
    if (secs <= 0) { clearInterval(timer); timer = null; secs = 0; go.textContent = 'Start'; akos.notify('Pomodoro complete!', 'Time for a short break.', 'success'); }
    draw();
  }, 1000);
  draw();
};
document.getElementById('rst').onclick = () => { clearInterval(timer); timer = null; secs = 25 * 60; go.textContent = 'Start'; draw(); };
draw();
</script></body></html>`,
  },
  {
    id: 'vfs-inspector',
    name: 'Home Inspector',
    description: 'Lists files in /home/user/Desktop & Documents using read-only VFS syscalls.',
    version: '1.0.0',
    author: 'AKOS',
    permissions: ['vfs:read'],
    html: `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:16px;background:#090e1a;color:#e2e8f0;font-family:system-ui,sans-serif;font-size:13px}
h3{margin:0 0 10px;color:#38bdf8;font-size:14px}
.row{display:flex;justify-content:space-between;padding:6px 10px;margin-bottom:4px;border-radius:7px;background:#111827;border:1px solid #1f2937;font-family:ui-monospace,monospace;font-size:12px}
button{margin-bottom:12px;border:0;border-radius:7px;padding:6px 12px;background:#38bdf8;color:#051320;font-weight:700;cursor:pointer}
</style></head><body>
<button id="refresh">Refresh /home/user</button>
<h3>/home/user/Desktop</h3><div id="d"></div>
<h3 style="margin-top:14px">/home/user/Documents</h3><div id="doc"></div>
<script>
async function load() {
  const renderList = (id, items) => {
    const host = document.getElementById(id);
    host.textContent = '';
    for (const f of items) {
      const row = document.createElement('div');
      row.className = 'row';
      const name = document.createElement('span');
      name.textContent = f.name;
      const size = document.createElement('span');
      size.textContent = f.size + ' B';
      row.appendChild(name);
      row.appendChild(size);
      host.appendChild(row);
    }
  };
  const desktop = await akos.vfs.readdir('/home/user/Desktop');
  const docs = await akos.vfs.readdir('/home/user/Documents');
  renderList('d', desktop);
  renderList('doc', docs);
}
document.getElementById('refresh').onclick = load;
load();
</script></body></html>`,
  },
];

export function loadInstalledPlugins(vfs: VirtualFileSystem): PluginManifest[] {
  try {
    if (!vfs.exists(PLUGINS_PATH)) return [];
    const parsed = JSON.parse(vfs.readFile(PLUGINS_PATH)) as PluginManifest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveInstalledPlugins(
  vfs: VirtualFileSystem,
  plugins: PluginManifest[],
): Promise<void> {
  await vfs.writeFile(PLUGINS_PATH, JSON.stringify(plugins, null, 2) + '\n');
}
