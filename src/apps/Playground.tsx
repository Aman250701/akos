import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FolderPlus, Globe, Monitor, MoreHorizontal, Play, RotateCcw, Save, Smartphone, Trash2 } from 'lucide-react';
import { CodeMirrorEditor } from '../components/CodeMirrorEditor';
import { ContextMenu } from '../components/ContextMenu';
import { buildStandaloneHtmlDoc } from '../kernel/htmlExport';
import { kernel } from '../kernel/kernel';
import type { ContextMenuEntry, WindowState } from '../kernel/types';
import { dirname, downloadBlob, joinPath } from '../kernel/vfs';

interface PlaygroundProps {
  win: WindowState;
  vfsVersion: number;
}

type LangTab = 'html' | 'css' | 'js';

interface ConsoleEntry {
  level: 'log' | 'warn' | 'error';
  text: string;
}

const PROJECTS_ROOT = '/home/user/Documents/projects';

const STARTER_HTML = `<main class="card">
  <h1>Hello from AKOS</h1>
  <p>Edit HTML, CSS, and JS — saved straight to your VFS.</p>
  <button id="btn">Count: 0</button>
</main>
`;

const STARTER_CSS = `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: system-ui, sans-serif;
  background: radial-gradient(circle at top, #1e293b, #090e1a);
  color: #f8fafc;
}

.card {
  padding: 28px 34px;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(15, 23, 42, 0.72);
  text-align: center;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
}

button {
  margin-top: 10px;
  padding: 9px 18px;
  border: 0;
  border-radius: 999px;
  background: #38bdf8;
  color: #06131f;
  font-weight: 700;
  cursor: pointer;
}
`;

const STARTER_JS = `let count = 0;
const btn = document.getElementById('btn');
btn.addEventListener('click', () => {
  count += 1;
  btn.textContent = 'Count: ' + count;
  console.log('Clicked!', count);
});
console.log('Playground ready inside AKOS sandbox.');
`;

const STARTER_TEMPLATES: Record<string, { label: string; html: string; css: string; js: string }> = {
  counter: {
    label: 'Counter Card',
    html: STARTER_HTML,
    css: STARTER_CSS,
    js: STARTER_JS,
  },
  clock: {
    label: 'Digital Clock',
    html: `<main class="clock-card">\n  <div class="label">Live Clock</div>\n  <div id="time">00:00:00</div>\n  <div id="date"></div>\n</main>\n`,
    css: `body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1120;color:#f1f5f9;font-family:system-ui,sans-serif}\n.clock-card{padding:28px 36px;border-radius:18px;border:1px solid #334155;background:#111827;text-align:center}\n.label{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#38bdf8}\n#time{font:700 44px ui-monospace,monospace;margin:8px 0}\n#date{font-size:13px;color:#94a3b8}\n`,
    js: `function tick() {\n  const now = new Date();\n  document.getElementById('time').textContent = now.toLocaleTimeString();\n  document.getElementById('date').textContent = now.toDateString();\n}\ntick();\nsetInterval(tick, 1000);\nconsole.log('Clock started');\n`,
  },
  todo: {
    label: 'Quick Todo',
    html: `<main class="wrap">\n  <h2>Tasks</h2>\n  <form id="f"><input id="inp" placeholder="Add task..." /><button>Add</button></form>\n  <ul id="list"></ul>\n</main>\n`,
    css: `body{margin:0;padding:24px;background:#0f172a;color:#f8fafc;font-family:system-ui,sans-serif}\n.wrap{max-width:340px;margin:0 auto}\nform{display:flex;gap:6px;margin-bottom:12px}\ninput{flex:1;padding:8px 10px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#f8fafc}\nbutton{padding:8px 12px;border:0;border-radius:8px;background:#38bdf8;color:#06131f;font-weight:700;cursor:pointer}\nul{padding:0;list-style:none;display:grid;gap:6px}\nli{padding:8px 10px;border-radius:8px;background:#1e293b;cursor:pointer}\nli.done{text-decoration:line-through;opacity:.5}\n`,
    js: `const f = document.getElementById('f'), inp = document.getElementById('inp'), list = document.getElementById('list');\nf.onsubmit = (e) => {\n  e.preventDefault();\n  const v = inp.value.trim();\n  if (!v) return;\n  const li = document.createElement('li');\n  li.textContent = v;\n  li.onclick = () => li.classList.toggle('done');\n  list.appendChild(li);\n  inp.value = '';\n  console.log('Added:', v);\n};\n`,
  },
};

function makeNonce(winId: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `pg-${winId}-${rand}`;
}

function buildSrcDoc(html: string, css: string, js: string, nonce: string): string {
  const safeJs = js.replace(/<\/script/gi, '<\\/script');
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>${safeCss}</style>
</head>
<body>
${html}
<script>
(function() {
  const NONCE = ${JSON.stringify(nonce)};
  const send = (level, args) => {
    const text = args.map((a) => {
      try {
        return typeof a === 'object' ? JSON.stringify(a) : String(a);
      } catch {
        return String(a);
      }
    }).join(' ');
    parent.postMessage({ source: 'akos-playground', nonce: NONCE, level, text }, '*');
  };
  ['log', 'warn', 'error'].forEach((lvl) => {
    const orig = console[lvl].bind(console);
    console[lvl] = (...args) => { orig(...args); send(lvl, args); };
  });
  window.addEventListener('error', (e) => send('error', [e.message || 'Runtime error']));
})();
</script>
<script>
try {
${safeJs}
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
}
</script>
</body>
</html>`;
}

export function Playground({ win, vfsVersion }: PlaygroundProps) {
  const nonceRef = useRef(makeNonce(win.id));
  const [projectDir, setProjectDir] = useState(`${PROJECTS_ROOT}/starter`);
  const [tab, setTab] = useState<LangTab>('html');
  const [html, setHtml] = useState(STARTER_HTML);
  const [css, setCss] = useState(STARTER_CSS);
  const [js, setJs] = useState(STARTER_JS);
  const [srcDoc, setSrcDoc] = useState(() =>
    buildSrcDoc(STARTER_HTML, STARTER_CSS, STARTER_JS, nonceRef.current),
  );
  const [autoRun, setAutoRun] = useState(true);
  const [mobile, setMobile] = useState(false);
  const [logs, setLogs] = useState<ConsoleEntry[]>([]);
  const [runId, setRunId] = useState(0);
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  const firstAutoRef = useRef(true);
  const theme = kernel.getSnapshot().settings.theme;

  const projects = useMemo(() => {
    try {
      return kernel.vfs
        .readdir(PROJECTS_ROOT)
        .filter((n) => n.type === 'directory')
        .map((n) => n.path);
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vfsVersion]);

  const loadProject = (dir: string) => {
    setProjectDir(dir);
    try {
      const h = kernel.vfs.exists(joinPath(dir, 'index.html'))
        ? kernel.vfs.readFile(joinPath(dir, 'index.html'))
        : STARTER_HTML;
      const c = kernel.vfs.exists(joinPath(dir, 'style.css'))
        ? kernel.vfs.readFile(joinPath(dir, 'style.css'))
        : STARTER_CSS;
      const j = kernel.vfs.exists(joinPath(dir, 'script.js'))
        ? kernel.vfs.readFile(joinPath(dir, 'script.js'))
        : STARTER_JS;
      setHtml(h);
      setCss(c);
      setJs(j);
      setLogs([]);
      setSrcDoc(buildSrcDoc(h, c, j, nonceRef.current));
    } catch {
      // Keep existing editor buffers
    }
  };

  useEffect(() => {
    const filePath = win.launchArgs?.filePath;
    if (filePath && kernel.vfs.exists(filePath)) {
      const parent = dirname(filePath);
      const h = kernel.vfs.readFile(filePath);
      const c = kernel.vfs.exists(joinPath(parent, 'style.css'))
        ? kernel.vfs.readFile(joinPath(parent, 'style.css'))
        : '';
      const j = kernel.vfs.exists(joinPath(parent, 'script.js'))
        ? kernel.vfs.readFile(joinPath(parent, 'script.js'))
        : '';
      setProjectDir(parent);
      setTab('html');
      setHtml(h);
      setCss(c);
      setJs(j);
      setLogs([]);
      setSrcDoc(buildSrcDoc(h, c, j, nonceRef.current));
      return;
    }
    const dir = win.launchArgs?.cwd ?? `${PROJECTS_ROOT}/starter`;
    if (kernel.vfs.exists(dir)) {
      loadProject(dir);
    } else {
      void (async () => {
        await kernel.vfs.mkdir(dir, true);
        await kernel.vfs.writeFile(joinPath(dir, 'index.html'), STARTER_HTML, { silent: true });
        await kernel.vfs.writeFile(joinPath(dir, 'style.css'), STARTER_CSS, { silent: true });
        await kernel.vfs.writeFile(joinPath(dir, 'script.js'), STARTER_JS, { silent: true });
        setProjectDir(dir);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [win.id, win.launchArgs?.filePath]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const data = e.data as { source?: string; nonce?: string; level?: ConsoleEntry['level']; text?: string };
      if (data?.source !== 'akos-playground' || data.nonce !== nonceRef.current) return;
      setLogs((prev) =>
        [...prev, { level: data.level ?? 'log', text: String(data.text ?? '') }].slice(-60),
      );
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  useEffect(() => {
    if (!autoRun) return;
    if (firstAutoRef.current) {
      firstAutoRef.current = false;
      return;
    }
    const id = window.setTimeout(() => {
      setLogs([]);
      setSrcDoc(buildSrcDoc(html, css, js, nonceRef.current));
      setRunId((n) => n + 1);
    }, 450);
    return () => window.clearTimeout(id);
  }, [html, css, js, autoRun]);

  const runNow = () => {
    setLogs([]);
    setSrcDoc(buildSrcDoc(html, css, js, nonceRef.current));
    setRunId((n) => n + 1);
  };

  const saveProject = async () => {
    await kernel.vfs.mkdir(projectDir, true);
    await kernel.vfs.writeFile(joinPath(projectDir, 'index.html'), html);
    await kernel.vfs.writeFile(joinPath(projectDir, 'style.css'), css);
    await kernel.vfs.writeFile(joinPath(projectDir, 'script.js'), js);
    kernel.notify('Project saved', `Saved HTML/CSS/JS to ${projectDir}`, 'success', 'playground');
  };

  const createProject = async () => {
    const dir = joinPath(PROJECTS_ROOT, `app-${Date.now().toString().slice(-4)}`);
    await kernel.vfs.mkdir(dir, true);
    await kernel.vfs.writeFile(joinPath(dir, 'index.html'), STARTER_HTML);
    await kernel.vfs.writeFile(joinPath(dir, 'style.css'), STARTER_CSS);
    await kernel.vfs.writeFile(joinPath(dir, 'script.js'), STARTER_JS);
    loadProject(dir);
  };

  const curValue = tab === 'html' ? html : tab === 'css' ? css : js;
  const curFile = tab === 'html' ? 'index.html' : tab === 'css' ? 'style.css' : 'script.js';
  const setCurValue = tab === 'html' ? setHtml : tab === 'css' ? setCss : setJs;

  return (
    <div
      className="playground"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void saveProject();
        }
      }}
    >
      <div className="pg-toolbar">
        <select
          className="pg-select"
          value={projectDir}
          onChange={(e) => loadProject(e.target.value)}
          aria-label="Select project folder"
        >
          {!projects.includes(projectDir) && (
            <option value={projectDir}>{projectDir.split('/').pop()}</option>
          )}
          {projects.map((p) => (
            <option key={p} value={p}>
              {p.split('/').pop()}
            </option>
          ))}
        </select>

        <button type="button" className="tool-btn" onClick={() => void createProject()} title="New project">
          <FolderPlus size={14} />
          <span>New</span>
        </button>

        <button type="button" className="tool-btn tool-btn--primary" onClick={() => void saveProject()}>
          <Save size={14} />
          <span>Save</span>
        </button>

        <button type="button" className="tool-btn tool-btn--run" onClick={runNow}>
          <Play size={13} />
          <span>Run</span>
        </button>

        <span className="toolbar-sep" />

        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            const name = projectDir.split('/').pop() || 'playground';
            const doc = buildStandaloneHtmlDoc({ title: name, bodyHtml: html, css, js });
            void navigator.clipboard?.writeText(doc).then(() => {
              kernel.notify('Copied HTML', 'Standalone HTML copied to clipboard.', 'success', 'playground');
            }).catch(() => {
              kernel.notify('Copy failed', 'Clipboard permission denied.', 'warning', 'playground');
            });
          }}
          title="Copy standalone HTML to clipboard"
        >
          <Copy size={13} />
          <span>Copy</span>
        </button>

        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            setHtml(STARTER_HTML);
            setCss(STARTER_CSS);
            setJs(STARTER_JS);
            setLogs([]);
            setSrcDoc(buildSrcDoc(STARTER_HTML, STARTER_CSS, STARTER_JS, nonceRef.current));
            setRunId((n) => n + 1);
            kernel.notify('Reset template', 'Restored starter HTML/CSS/JS.', 'info', 'playground');
          }}
          title="Reset to default starter template"
        >
          <RotateCcw size={13} />
          <span>Reset</span>
        </button>

        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            void saveProject().then(() => {
              kernel.openApp('browser', { filePath: joinPath(projectDir, 'index.html') });
            });
          }}
          title="Save and open live preview in AKOS Browser"
        >
          <Globe size={13} />
          <span>Browser</span>
        </button>

        <div className="explorer__spacer" />

        <div className="seg-toggle">
          <button type="button" className={!mobile ? 'active' : ''} onClick={() => setMobile(false)} title="Desktop preview">
            <Monitor size={13} />
          </button>
          <button type="button" className={mobile ? 'active' : ''} onClick={() => setMobile(true)} title="Mobile preview">
            <Smartphone size={13} />
          </button>
        </div>

        <button
          type="button"
          className={`tool-btn ${moreMenu ? 'tool-btn--active' : ''}`}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMoreMenu({ x: rect.right - 205, y: rect.bottom + 4 });
          }}
          title="Templates, auto-run & export"
          aria-label="More playground options"
        >
          <MoreHorizontal size={15} />
        </button>
      </div>

      {moreMenu && (() => {
        const entries: ContextMenuEntry[] = [
          {
            id: 'templates',
            label: 'Starter Templates',
            submenu: Object.entries(STARTER_TEMPLATES).map(([id, tpl]) => ({
              id: `tpl-${id}`,
              label: tpl.label,
              onSelect: () => {
                setHtml(tpl.html);
                setCss(tpl.css);
                setJs(tpl.js);
                setLogs([]);
                setSrcDoc(buildSrcDoc(tpl.html, tpl.css, tpl.js, nonceRef.current));
                setRunId((n) => n + 1);
              },
            })),
          },
          {
            id: 'autorun',
            label: 'Auto-run Preview',
            checked: autoRun,
            dividerBefore: true,
            onSelect: () => setAutoRun((v) => !v),
          },
          {
            id: 'export',
            label: 'Export Standalone HTML',
            dividerBefore: true,
            onSelect: () => {
              const name = projectDir.split('/').pop() || 'playground';
              const doc = buildStandaloneHtmlDoc({ title: name, bodyHtml: html, css, js });
              downloadBlob(new Blob([doc], { type: 'text/html;charset=utf-8' }), `${name}.html`);
              kernel.notify('Exported HTML', `Downloaded standalone ${name}.html.`, 'success', 'playground');
            },
          },
        ];
        return (
          <ContextMenu
            x={moreMenu.x}
            y={moreMenu.y}
            entries={entries}
            onClose={() => setMoreMenu(null)}
          />
        );
      })()}

      <div className="pg-split">
        <div className="pg-editor-pane">
          <div className="pg-tabs">
            {(['html', 'css', 'js'] as const).map((id) => (
              <button
                key={id}
                type="button"
                className={`pg-tab ${tab === id ? 'active' : ''}`}
                onClick={() => setTab(id)}
              >
                {id === 'html' ? 'index.html' : id === 'css' ? 'style.css' : 'script.js'}
              </button>
            ))}
          </div>
          <div className="pg-cm">
            <CodeMirrorEditor
              value={curValue}
              fileName={curFile}
              theme={theme}
              wrap
              onChange={setCurValue}
              onSave={() => void saveProject()}
            />
          </div>
        </div>

        <div className="pg-preview-pane">
          <div className="pg-frame-wrap">
            <iframe
              key={runId}
              title="AKOS Web Playground Preview"
              sandbox="allow-scripts"
              srcDoc={srcDoc}
              className={`pg-iframe ${mobile ? 'pg-iframe--mobile' : ''}`}
            />
          </div>
          <div className="pg-console">
            <div className="pg-console__head">
              <span>Console ({logs.length})</span>
              <button type="button" className="cc-clear-btn" onClick={() => setLogs([])}>
                <Trash2 size={11} /> Clear
              </button>
            </div>
            <div className="pg-console__body">
              {logs.length === 0 ? (
                <span className="muted small">
                  Sandboxed iframe (allow-scripts only — no host DOM or storage access). console.log &amp; errors appear here.
                </span>
              ) : (
                logs.map((entry, idx) => (
                  <div key={idx} className={`pg-log pg-log--${entry.level}`}>
                    {entry.text}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
