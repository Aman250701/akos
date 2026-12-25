import { useEffect, useRef, useState } from 'react';
import {
  Circle,
  Download,
  Eraser,
  Minus,
  Pencil,
  RotateCcw,
  Save,
  Square,
  Trash2,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';
import type { WindowState } from '../kernel/types';
import { basename, joinPath } from '../kernel/vfs';

type Tool = 'pen' | 'eraser' | 'line' | 'rect' | 'circle';

const SWATCHES = [
  '#f8fafc',
  '#0f172a',
  '#38bdf8',
  '#6366f1',
  '#a855f7',
  '#f43f5e',
  '#fb923c',
  '#facc15',
  '#34d399',
];

export function Paint({ win }: { win: WindowState }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#38bdf8');
  const [size, setSize] = useState(4);
  const [filePath, setFilePath] = useState<string | null>(win.launchArgs?.filePath ?? null);
  const snapshotRef = useRef<ImageData | null>(null);
  const undoStack = useRef<ImageData[]>([]);
  const startPt = useRef<{ x: number; y: number } | null>(null);
  const drawing = useRef(false);

  const fillBackground = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    fillBackground(ctx, canvas.width, canvas.height);

    let cancelled = false;
    const initialPath = win.launchArgs?.filePath;
    if (initialPath) {
      void (async () => {
        try {
          const data = await kernel.vfs.readDataUrl(initialPath);
          if (!cancelled && data.startsWith('data:image/')) {
            const img = new Image();
            img.onload = () => {
              if (cancelled) return;
              fillBackground(ctx, canvas.width, canvas.height);
              const scale = Math.min(canvas.width / img.width, canvas.height / img.height, 1);
              const dw = img.width * scale;
              const dh = img.height * scale;
              ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
            };
            img.src = data;
            setFilePath(initialPath);
            kernel.setWindowTitle(win.id, `${basename(initialPath)} — Canvas Studio`);
          }
        } catch {
          // Leave blank canvas if file can't be read
        }
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [win.id, win.launchArgs?.filePath]);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const pushUndo = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    undoStack.current.push(data);
    // Cap undo stack to 8 frames (~18 MB max per 960x600 canvas)
    if (undoStack.current.length > 8) undoStack.current.shift();
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    pushUndo();
    const pt = getCoords(e);
    startPt.current = pt;
    drawing.current = true;
    snapshotRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size;
    ctx.strokeStyle = tool === 'eraser' ? '#0f172a' : color;

    if (tool === 'pen' || tool === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x + 0.01, pt.y + 0.01);
      ctx.stroke();
    }
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !startPt.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCoords(e);

    if (tool === 'pen' || tool === 'eraser') {
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      return;
    }

    if (snapshotRef.current) {
      ctx.putImageData(snapshotRef.current, 0, 0);
    }
    ctx.beginPath();
    if (tool === 'line') {
      ctx.moveTo(startPt.current.x, startPt.current.y);
      ctx.lineTo(pt.x, pt.y);
    } else if (tool === 'rect') {
      ctx.rect(
        startPt.current.x,
        startPt.current.y,
        pt.x - startPt.current.x,
        pt.y - startPt.current.y,
      );
    } else if (tool === 'circle') {
      const rx = Math.abs(pt.x - startPt.current.x);
      const ry = Math.abs(pt.y - startPt.current.y);
      const r = Math.hypot(rx, ry);
      ctx.arc(startPt.current.x, startPt.current.y, r, 0, Math.PI * 2);
    }
    ctx.stroke();
  };

  const handleUp = () => {
    drawing.current = false;
    startPt.current = null;
    snapshotRef.current = null;
  };

  const undo = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const last = undoStack.current.pop();
    if (canvas && ctx && last) {
      ctx.putImageData(last, 0, 0);
    }
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    pushUndo();
    fillBackground(ctx, canvas.width, canvas.height);
  };

  const saveToVfs = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const target =
      filePath && filePath.toLowerCase().endsWith('.png')
        ? filePath
        : joinPath('/home/user/Pictures', `sketch-${Date.now().toString().slice(-5)}.png`);
    await kernel.vfs.writeFile(target, dataUrl, { mimeType: 'image/png' });
    setFilePath(target);
    kernel.setWindowTitle(win.id, `${basename(target)} — Canvas Studio`);
    kernel.notify('Artwork saved', `Stored PNG at ${target}`, 'success', 'paint');
  };

  const downloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = filePath ? basename(filePath).replace(/\.svg$/i, '.png') : 'akos-sketch.png';
    a.click();
  };

  return (
    <div className="paint">
      <div className="paint__toolbar">
        <div className="seg-toggle">
          {(
            [
              ['pen', Pencil, 'Brush'],
              ['eraser', Eraser, 'Eraser'],
              ['line', Minus, 'Line'],
              ['rect', Square, 'Rectangle'],
              ['circle', Circle, 'Circle'],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              className={tool === id ? 'active' : ''}
              onClick={() => setTool(id)}
              title={label}
            >
              <Icon size={14} />
            </button>
          ))}
        </div>

        <div className="paint__swatches">
          {SWATCHES.map((sw) => (
            <button
              key={sw}
              type="button"
              className={`paint__swatch ${color === sw && tool !== 'eraser' ? 'active' : ''}`}
              style={{ background: sw }}
              onClick={() => {
                setColor(sw);
                if (tool === 'eraser') setTool('pen');
              }}
              aria-label={`Color ${sw}`}
            />
          ))}
          <input
            type="color"
            value={color}
            onChange={(e) => {
              setColor(e.target.value);
              if (tool === 'eraser') setTool('pen');
            }}
            className="paint__color-picker"
            title="Custom color"
          />
        </div>

        <label className="paint__size">
          <span>{size}px</span>
          <input
            type="range"
            min={1}
            max={36}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          />
        </label>

        <div className="explorer__spacer" />

        <button type="button" className="tool-btn" onClick={undo} title="Undo">
          <RotateCcw size={14} />
        </button>
        <button type="button" className="tool-btn" onClick={clear} title="Clear canvas">
          <Trash2 size={14} />
        </button>
        <button type="button" className="tool-btn tool-btn--primary" onClick={() => void saveToVfs()}>
          <Save size={14} />
          <span>Save PNG</span>
        </button>
        <button type="button" className="tool-btn" onClick={downloadPng} title="Export PNG to PC">
          <Download size={14} />
        </button>
      </div>

      <div className="paint__stage">
        <canvas
          ref={canvasRef}
          width={960}
          height={600}
          className="paint__canvas"
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerCancel={handleUp}
        />
      </div>
    </div>
  );
}
