import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Brush,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Grid3x3,
  Highlighter,
  Layers,
  Minus,
  PaintBucket,
  PanelRightClose,
  PanelRightOpen,
  Pipette,
  Pencil,
  Plus,
  Redo2,
  Save,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { kernel } from '../kernel/kernel';
import type { WindowState } from '../kernel/types';
import { basename, dirname, joinPath } from '../kernel/vfs';
import {
  floodFillImageData,
  getToolCursorCss,
  rgbaToHex,
  type PaintTool,
} from './paint/paintTools';

interface LayerMeta {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
}

interface HistoryEntry {
  layerId: string;
  data: ImageData;
}

interface CanvasPreset {
  id: string;
  label: string;
  w: number;
  h: number;
}

interface ToolDef {
  id: PaintTool;
  label: string;
  shortcut: string;
  icon: typeof Pencil;
  dividerAfter?: boolean;
}

const CANVAS_PRESETS: CanvasPreset[] = [
  { id: '960x600', label: '960 × 600', w: 960, h: 600 },
  { id: '1280x720', label: '1280 × 720 (HD)', w: 1280, h: 720 },
  { id: '800x800', label: '800 × 800 (1:1)', w: 800, h: 800 },
  { id: '1080x1080', label: '1080 × 1080 (Square)', w: 1080, h: 1080 },
];

const SWATCHES = [
  '#f8fafc',
  '#94a3b8',
  '#0f172a',
  '#38bdf8',
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#f43f5e',
  '#fb923c',
  '#facc15',
  '#34d399',
  '#14b8a6',
];

const BG_PRESETS = [
  { value: 'transparent', label: 'Transparent' },
  { value: '#0f172a', label: 'Dark Slate' },
  { value: '#ffffff', label: 'Pure White' },
  { value: '#f8f5ec', label: 'Warm Paper' },
];

const ERASER_QUICK_SIZES = [8, 16, 32, 64];
const MAX_HISTORY = 15;

const TOOL_DEFS: ToolDef[] = [
  { id: 'pencil', label: 'Pencil', shortcut: 'B', icon: Pencil },
  { id: 'brush', label: 'Brush', shortcut: 'P', icon: Brush },
  { id: 'highlighter', label: 'Highlighter', shortcut: 'H', icon: Highlighter },
  { id: 'eraser', label: 'Eraser', shortcut: 'E', icon: Eraser, dividerAfter: true },
  { id: 'fill', label: 'Fill Bucket', shortcut: 'G', icon: PaintBucket },
  { id: 'eyedropper', label: 'Eyedropper', shortcut: 'I', icon: Pipette, dividerAfter: true },
  { id: 'line', label: 'Line', shortcut: 'L', icon: Minus },
  { id: 'arrow', label: 'Arrow', shortcut: 'A', icon: ArrowUpRight },
  { id: 'rect', label: 'Rectangle', shortcut: 'R', icon: Square },
  { id: 'circle', label: 'Ellipse', shortcut: 'O', icon: Circle },
  { id: 'text', label: 'Text', shortcut: 'T', icon: Type },
];

const TOOL_MAP = new Map<PaintTool, ToolDef>(TOOL_DEFS.map((t) => [t.id, t]));

function createOffscreenCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function drawArrowPath(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  strokeWidth: number,
) {
  const headLen = Math.max(10, strokeWidth * 3.2);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  ctx.stroke();
}

function snapAnglePoint(
  start: { x: number; y: number },
  end: { x: number; y: number },
): { x: number; y: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: start.x + Math.cos(angle) * len, y: start.y + Math.sin(angle) * len };
}

function getInitialBg(): string {
  if (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light') {
    return '#ffffff';
  }
  return '#0f172a';
}

const SAVE_FOLDER_PRESETS = [
  { label: 'Pictures', path: '/home/user/Pictures' },
  { label: 'Desktop', path: '/home/user/Desktop' },
  { label: 'Documents', path: '/home/user/Documents' },
  { label: 'Downloads', path: '/home/user/Downloads' },
];

function stripImageExt(name: string): string {
  return name.replace(/\.(png|jpe?g|webp|svg)$/i, '') || 'sketch';
}

function normalizeSaveFileName(raw: string, format: 'png' | 'jpeg'): string {
  const cleaned = raw.trim().replace(/[\\/]/g, '-');
  const ext = format === 'jpeg' ? '.jpg' : '.png';
  if (!cleaned) return `sketch${ext}`;
  const stem = cleaned.replace(/\.(png|jpe?g|webp|svg)$/i, '');
  return `${stem || 'sketch'}${ext}`;
}

interface SaveModalState {
  mode: 'save' | 'close';
  folder: string;
  fileName: string;
  format: 'png' | 'jpeg';
}

export function Paint({ win }: { win: WindowState }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const layerCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const layerSeqRef = useRef(1);
  const rafRef = useRef(0);
  const prevToolRef = useRef<PaintTool>('pencil');
  const textCommittedRef = useRef(false);

  const [docSize, setDocSize] = useState<{ w: number; h: number }>({ w: 960, h: 600 });
  const [layers, setLayers] = useState<LayerMeta[]>(() => [
    { id: 'layer-1', name: 'Layer 1', visible: true, opacity: 1 },
  ]);
  const [activeLayerId, setActiveLayerId] = useState('layer-1');
  const [tool, setTool] = useState<PaintTool>('pencil');
  const [color, setColor] = useState('#38bdf8');
  const [recentColors, setRecentColors] = useState<string[]>([]);
  const [bgColor, setBgColor] = useState<string>(getInitialBg);
  const [brushSize, setBrushSize] = useState(4);
  const [eraserSize, setEraserSize] = useState(24);
  const [eraserShape, setEraserShape] = useState<'round' | 'square'>('round');
  const [toolOpacity, setToolOpacity] = useState(100);
  const [shapeFilled, setShapeFilled] = useState(false);
  const [fontSize, setFontSize] = useState(26);
  const [fillTolerance, setFillTolerance] = useState(24);
  const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');
  const [fitScale, setFitScale] = useState(0.72);
  const [showGrid, setShowGrid] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [filePath, setFilePath] = useState<string | null>(win.launchArgs?.filePath ?? null);
  const [isDirty, setIsDirty] = useState(false);
  const [saveModal, setSaveModal] = useState<SaveModalState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [reticle, setReticle] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  const isDirtyRef = useRef(isDirty);
  const layersRef = useRef(layers);
  const bgColorRef = useRef(bgColor);
  const docSizeRef = useRef(docSize);
  const undoStackRef = useRef<HistoryEntry[]>([]);
  const redoStackRef = useRef<HistoryEntry[]>([]);
  const drawingRef = useRef(false);
  const startPtRef = useRef<{ x: number; y: number } | null>(null);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const freehandPtsRef = useRef<Array<{ x: number; y: number }>>([]);
  const strokeBeforeRef = useRef<HistoryEntry | null>(null);
  const loadedPathRef = useRef<string | null>(null);

  const effectiveScale = zoomMode === 'fit' ? fitScale : zoomMode;
  const activeLayer = useMemo(
    () => layers.find((l) => l.id === activeLayerId) ?? layers[0],
    [layers, activeLayerId],
  );
  const activeToolDef = TOOL_MAP.get(tool) ?? TOOL_DEFS[0];
  const activeSize = tool === 'eraser' ? eraserSize : tool === 'text' ? fontSize : brushSize;

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    const label = filePath ? basename(filePath) : 'Untitled';
    kernel.setWindowTitle(win.id, `${isDirty ? '• ' : ''}${label} — Canvas Studio`);
  }, [filePath, isDirty, win.id]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);

  useEffect(() => {
    bgColorRef.current = bgColor;
  }, [bgColor]);

  useEffect(() => {
    docSizeRef.current = docSize;
  }, [docSize]);

  const ensureLayerCanvas = useCallback((id: string, w: number, h: number): HTMLCanvasElement => {
    let canvas = layerCanvasesRef.current.get(id);
    if (!canvas) {
      canvas = createOffscreenCanvas(w, h);
      layerCanvasesRef.current.set(id, canvas);
    } else if (canvas.width !== w || canvas.height !== h) {
      const next = createOffscreenCanvas(w, h);
      const ctx = next.getContext('2d');
      if (ctx) {
        const ox = Math.floor((w - canvas.width) / 2);
        const oy = Math.floor((h - canvas.height) / 2);
        ctx.drawImage(canvas, ox, oy);
      }
      layerCanvasesRef.current.set(id, next);
      canvas = next;
    }
    return canvas;
  }, []);

  const compositeNow = useCallback(
    (layerList?: LayerMeta[], bg?: string, size?: { w: number; h: number }) => {
      const display = displayCanvasRef.current;
      if (!display) return;
      const ctx = display.getContext('2d');
      if (!ctx) return;

      const list = layerList ?? layersRef.current;
      const fillBg = bg ?? bgColorRef.current;
      const dims = size ?? docSizeRef.current;

      ctx.clearRect(0, 0, dims.w, dims.h);
      if (fillBg !== 'transparent') {
        ctx.fillStyle = fillBg;
        ctx.fillRect(0, 0, dims.w, dims.h);
      }

      for (const layer of list) {
        if (!layer.visible) continue;
        const src = ensureLayerCanvas(layer.id, dims.w, dims.h);
        ctx.save();
        ctx.globalAlpha = layer.opacity;
        ctx.drawImage(src, 0, 0);
        ctx.restore();
      }
    },
    [ensureLayerCanvas],
  );

  const scheduleComposite = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      compositeNow();
    });
  }, [compositeNow]);

  useEffect(() => {
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    for (const layer of layers) {
      ensureLayerCanvas(layer.id, docSize.w, docSize.h);
    }
    compositeNow(layers, bgColor, docSize);
  }, [layers, bgColor, docSize, ensureLayerCanvas, compositeNow]);

  // Measure available stage space so Fit zoom and eraser reticle diameter match exact display pixels
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const updateFit = () => {
      const padX = 40;
      const padY = 40;
      const availW = Math.max(120, stage.clientWidth - padX);
      const availH = Math.max(120, stage.clientHeight - padY);
      const next = Math.min(availW / docSize.w, availH / docSize.h, 1.5);
      setFitScale(Math.max(0.15, Math.round(next * 100) / 100));
    };
    updateFit();
    const ro = new ResizeObserver(updateFit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [docSize.w, docSize.h, inspectorOpen]);

  // Load file from launchArgs if provided
  useEffect(() => {
    const initialPath = win.launchArgs?.filePath;
    if (!initialPath || loadedPathRef.current === initialPath) return;
    loadedPathRef.current = initialPath;

    let cancelled = false;
    void (async () => {
      try {
        const data = await kernel.vfs.readDataUrl(initialPath);
        if (cancelled || !data.startsWith('data:image/')) return;
        const img = new Image();
        img.onload = () => {
          if (cancelled) return;
          const targetW = Math.min(1280, Math.max(320, img.width));
          const targetH = Math.min(900, Math.max(240, img.height));
          const scale = Math.min(targetW / img.width, targetH / img.height, 1);
          const drawW = Math.round(img.width * scale);
          const drawH = Math.round(img.height * scale);
          const baseCanvas = createOffscreenCanvas(targetW, targetH);
          const ctx = baseCanvas.getContext('2d');
          ctx?.drawImage(img, (targetW - drawW) / 2, (targetH - drawH) / 2, drawW, drawH);

          layerCanvasesRef.current.clear();
          layerCanvasesRef.current.set('layer-1', baseCanvas);
          undoStackRef.current = [];
          redoStackRef.current = [];
          setUndoCount(0);
          setRedoCount(0);
          setDocSize({ w: targetW, h: targetH });
          setLayers([{ id: 'layer-1', name: basename(initialPath), visible: true, opacity: 1 }]);
          setActiveLayerId('layer-1');
          setFilePath(initialPath);
          setIsDirty(false);
        };
        img.src = data;
      } catch {
        // Leave blank canvas if file can't be read
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [win.id, win.launchArgs?.filePath]);

  const recordRecentColor = useCallback((hex: string) => {
    const normalized = hex.toLowerCase();
    setRecentColors((prev) => [normalized, ...prev.filter((c) => c !== normalized)].slice(0, 8));
  }, []);

  const selectColor = useCallback(
    (hex: string) => {
      setColor(hex);
      recordRecentColor(hex);
      if (tool === 'eraser') setTool(prevToolRef.current === 'eraser' ? 'pencil' : prevToolRef.current);
    },
    [recordRecentColor, tool],
  );

  const selectTool = useCallback(
    (next: PaintTool) => {
      if (next !== 'eraser' && next !== 'eyedropper') {
        prevToolRef.current = next;
      }
      setTool(next);
      setTextDraft(null);
      const ov = overlayCanvasRef.current;
      const octx = ov?.getContext('2d');
      if (ov && octx) octx.clearRect(0, 0, ov.width, ov.height);
    },
    [],
  );

  const pushUndoSnapshot = useCallback((layerId: string, data: ImageData) => {
    undoStackRef.current.push({ layerId, data });
    if (undoStackRef.current.length > MAX_HISTORY) undoStackRef.current.shift();
    redoStackRef.current = [];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(0);
    setIsDirty(true);
  }, []);

  const snapshotLayer = useCallback(
    (layerId: string): HistoryEntry | null => {
      const dims = docSizeRef.current;
      const canvas = ensureLayerCanvas(layerId, dims.w, dims.h);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      return { layerId, data: ctx.getImageData(0, 0, dims.w, dims.h) };
    },
    [ensureLayerCanvas],
  );

  const undo = useCallback(() => {
    const entry = undoStackRef.current.pop();
    if (!entry) return;
    const current = snapshotLayer(entry.layerId);
    if (current) {
      redoStackRef.current.push(current);
      if (redoStackRef.current.length > MAX_HISTORY) redoStackRef.current.shift();
    }
    const canvas = layerCanvasesRef.current.get(entry.layerId);
    canvas?.getContext('2d')?.putImageData(entry.data, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    compositeNow();
  }, [compositeNow, snapshotLayer]);

  const redo = useCallback(() => {
    const entry = redoStackRef.current.pop();
    if (!entry) return;
    const current = snapshotLayer(entry.layerId);
    if (current) {
      undoStackRef.current.push(current);
      if (undoStackRef.current.length > MAX_HISTORY) undoStackRef.current.shift();
    }
    const canvas = layerCanvasesRef.current.get(entry.layerId);
    canvas?.getContext('2d')?.putImageData(entry.data, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    compositeNow();
  }, [compositeNow, snapshotLayer]);

  const getCoords = (clientX: number, clientY: number) => {
    const canvas = displayCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * docSizeRef.current.w,
      y: ((clientY - rect.top) / rect.height) * docSizeRef.current.h,
    };
  };

  const renderShape = (
    ctx: CanvasRenderingContext2D,
    activeTool: PaintTool,
    start: { x: number; y: number },
    endRaw: { x: number; y: number },
    shiftHeld: boolean,
  ) => {
    let end = endRaw;
    if (shiftHeld && (activeTool === 'line' || activeTool === 'arrow')) {
      end = snapAnglePoint(start, endRaw);
    }

    ctx.save();
    ctx.globalAlpha = toolOpacity / 100;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;

    if (activeTool === 'line') {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    } else if (activeTool === 'arrow') {
      drawArrowPath(ctx, start.x, start.y, end.x, end.y, brushSize);
    } else if (activeTool === 'rect') {
      let w = end.x - start.x;
      let h = end.y - start.y;
      if (shiftHeld) {
        const s = Math.max(Math.abs(w), Math.abs(h));
        w = Math.sign(w || 1) * s;
        h = Math.sign(h || 1) * s;
      }
      if (shapeFilled) ctx.fillRect(start.x, start.y, w, h);
      else ctx.strokeRect(start.x, start.y, w, h);
    } else if (activeTool === 'circle') {
      let w = end.x - start.x;
      let h = end.y - start.y;
      if (shiftHeld) {
        const s = Math.max(Math.abs(w), Math.abs(h));
        w = Math.sign(w || 1) * s;
        h = Math.sign(h || 1) * s;
      }
      const cx = start.x + w / 2;
      const cy = start.y + h / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2);
      if (shapeFilled) ctx.fill();
      else ctx.stroke();
    }
    ctx.restore();
  };

  const stampEraserSegment = (
    ctx: CanvasRenderingContext2D,
    from: { x: number; y: number },
    to: { x: number; y: number },
  ) => {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
    if (eraserShape === 'square') {
      const half = eraserSize / 2;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const dist = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(dist / Math.max(1, eraserSize / 6)));
      ctx.fillStyle = 'rgba(0,0,0,1)';
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        ctx.fillRect(from.x + dx * t - half, from.y + dy * t - half, eraserSize, eraserSize);
      }
    } else {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = eraserSize;
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x + 0.01, to.y + 0.01);
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawFreehandPath = (
    ctx: CanvasRenderingContext2D,
    activeTool: PaintTool,
    pts: Array<{ x: number; y: number }>,
  ) => {
    if (pts.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = color;
    ctx.lineJoin = 'round';

    if (activeTool === 'pencil') {
      ctx.globalAlpha = toolOpacity / 100;
      ctx.lineCap = 'round';
      ctx.lineWidth = brushSize;
    } else if (activeTool === 'brush') {
      ctx.globalAlpha = Math.max(0.08, (toolOpacity / 100) * 0.85);
      ctx.lineCap = 'round';
      ctx.lineWidth = brushSize;
      ctx.shadowBlur = Math.max(2, brushSize * 0.45);
      ctx.shadowColor = color;
    } else if (activeTool === 'highlighter') {
      ctx.globalAlpha = Math.min(0.42, (toolOpacity / 100) * 0.34);
      ctx.lineCap = 'butt';
      ctx.lineWidth = Math.max(8, brushSize * 2.2);
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 1) {
      ctx.lineTo(pts[0].x + 0.01, pts[0].y + 0.01);
    } else {
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
    }
    ctx.stroke();
    ctx.restore();
  };

  const commitTextDraft = useCallback(() => {
    if (!textDraft || textCommittedRef.current) return;
    textCommittedRef.current = true;
    const text = textDraft.value.trim();
    const pos = { x: textDraft.x, y: textDraft.y };
    setTextDraft(null);
    if (!text) return;

    const before = snapshotLayer(activeLayerId);
    const canvas = ensureLayerCanvas(activeLayerId, docSizeRef.current.w, docSizeRef.current.h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (before) pushUndoSnapshot(activeLayerId, before.data);
    ctx.save();
    ctx.globalAlpha = toolOpacity / 100;
    ctx.fillStyle = color;
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(text, pos.x, pos.y);
    ctx.restore();
    recordRecentColor(color);
    compositeNow();
  }, [
    activeLayerId,
    color,
    compositeNow,
    ensureLayerCanvas,
    fontSize,
    pushUndoSnapshot,
    recordRecentColor,
    snapshotLayer,
    textDraft,
    toolOpacity,
  ]);

  const updateReticle = (clientX: number, clientY: number, visible: boolean) => {
    const root = rootRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    setReticle({ x: clientX - rect.left, y: clientY - rect.top, visible });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const pt = getCoords(e.clientX, e.clientY);
    setCursorPos({ x: Math.round(pt.x), y: Math.round(pt.y) });
    updateReticle(e.clientX, e.clientY, true);

    if (tool === 'eyedropper') {
      const display = displayCanvasRef.current;
      const dctx = display?.getContext('2d');
      if (!display || !dctx) return;
      const px = Math.max(0, Math.min(docSize.w - 1, Math.floor(pt.x)));
      const py = Math.max(0, Math.min(docSize.h - 1, Math.floor(pt.y)));
      const pixel = dctx.getImageData(px, py, 1, 1).data;
      const hex = pixel[3] === 0 ? '#ffffff' : rgbaToHex(pixel[0], pixel[1], pixel[2]);
      setColor(hex);
      recordRecentColor(hex);
      setTool(prevToolRef.current === 'eyedropper' ? 'pencil' : prevToolRef.current);
      return;
    }

    if (tool === 'text') {
      if (textDraft) commitTextDraft();
      textCommittedRef.current = false;
      setTextDraft({ x: pt.x, y: pt.y, value: '' });
      return;
    }

    if (tool === 'fill') {
      const canvas = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const before = snapshotLayer(activeLayerId);
      const imgData = ctx.getImageData(0, 0, docSize.w, docSize.h);
      const changed = floodFillImageData(imgData, pt.x, pt.y, color, fillTolerance);
      if (changed) {
        if (before) pushUndoSnapshot(activeLayerId, before.data);
        ctx.putImageData(imgData, 0, 0);
        recordRecentColor(color);
        compositeNow();
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    startPtRef.current = pt;
    lastPtRef.current = pt;
    strokeBeforeRef.current = snapshotLayer(activeLayerId);

    const layerCanvas = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h);
    const lctx = layerCanvas.getContext('2d');
    if (!lctx) return;

    if (tool === 'eraser') {
      stampEraserSegment(lctx, pt, pt);
      scheduleComposite();
    } else if (tool === 'pencil' || tool === 'brush' || tool === 'highlighter') {
      freehandPtsRef.current = [pt];
      const ov = overlayCanvasRef.current;
      const octx = ov?.getContext('2d');
      if (ov && octx) {
        octx.clearRect(0, 0, ov.width, ov.height);
        drawFreehandPath(octx, tool, freehandPtsRef.current);
      }
      recordRecentColor(color);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getCoords(e.clientX, e.clientY);
    setCursorPos({ x: Math.round(pt.x), y: Math.round(pt.y) });
    updateReticle(e.clientX, e.clientY, true);

    if (!drawingRef.current || !startPtRef.current) return;

    if (tool === 'eraser') {
      const lctx = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h).getContext('2d');
      if (lctx && lastPtRef.current) {
        stampEraserSegment(lctx, lastPtRef.current, pt);
        lastPtRef.current = pt;
        scheduleComposite();
      }
      return;
    }

    if (tool === 'pencil' || tool === 'brush' || tool === 'highlighter') {
      freehandPtsRef.current.push(pt);
      const ov = overlayCanvasRef.current;
      const octx = ov?.getContext('2d');
      if (ov && octx) {
        octx.clearRect(0, 0, ov.width, ov.height);
        drawFreehandPath(octx, tool, freehandPtsRef.current);
      }
      return;
    }

    // Shape tools render live onto overlay canvas (zero getImageData overhead)
    const ov = overlayCanvasRef.current;
    const octx = ov?.getContext('2d');
    if (ov && octx) {
      octx.clearRect(0, 0, ov.width, ov.height);
      renderShape(octx, tool, startPtRef.current, pt, e.shiftKey);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;

    const start = startPtRef.current;
    const before = strokeBeforeRef.current;
    const pts = freehandPtsRef.current;
    startPtRef.current = null;
    lastPtRef.current = null;
    freehandPtsRef.current = [];
    strokeBeforeRef.current = null;

    if (tool === 'pencil' || tool === 'brush' || tool === 'highlighter') {
      const ov = overlayCanvasRef.current;
      const octx = ov?.getContext('2d');
      if (ov && octx) octx.clearRect(0, 0, ov.width, ov.height);

      const lctx = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h).getContext('2d');
      if (lctx && pts.length > 0) {
        if (before) pushUndoSnapshot(before.layerId, before.data);
        drawFreehandPath(lctx, tool, pts);
        compositeNow();
      }
      return;
    }

    if (tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'circle') {
      const ov = overlayCanvasRef.current;
      const octx = ov?.getContext('2d');
      if (ov && octx) octx.clearRect(0, 0, ov.width, ov.height);

      if (start) {
        const end = getCoords(e.clientX, e.clientY);
        const lctx = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h).getContext('2d');
        if (lctx) {
          if (before) pushUndoSnapshot(before.layerId, before.data);
          renderShape(lctx, tool, start, end, e.shiftKey);
          recordRecentColor(color);
          compositeNow();
        }
      }
      return;
    }

    if (before) {
      pushUndoSnapshot(before.layerId, before.data);
    }
    compositeNow();
  };

  const handlePointerLeave = () => {
    setCursorPos(null);
    setReticle((prev) => ({ ...prev, visible: false }));
  };

  // Layer actions
  const addLayer = () => {
    layerSeqRef.current += 1;
    const id = `layer-${layerSeqRef.current}`;
    const newLayer: LayerMeta = {
      id,
      name: `Layer ${layerSeqRef.current}`,
      visible: true,
      opacity: 1,
    };
    layerCanvasesRef.current.set(id, createOffscreenCanvas(docSize.w, docSize.h));
    setLayers((prev) => [...prev, newLayer]);
    setActiveLayerId(id);
    setIsDirty(true);
  };

  const duplicateLayer = () => {
    const srcMeta = layers.find((l) => l.id === activeLayerId);
    const srcCanvas = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h);
    if (!srcMeta) return;
    layerSeqRef.current += 1;
    const id = `layer-${layerSeqRef.current}`;
    const copy = createOffscreenCanvas(docSize.w, docSize.h);
    copy.getContext('2d')?.drawImage(srcCanvas, 0, 0);
    layerCanvasesRef.current.set(id, copy);
    const idx = layers.findIndex((l) => l.id === activeLayerId);
    const meta: LayerMeta = {
      id,
      name: `${srcMeta.name} copy`,
      visible: srcMeta.visible,
      opacity: srcMeta.opacity,
    };
    setLayers((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, meta);
      return next;
    });
    setActiveLayerId(id);
    setIsDirty(true);
  };

  const deleteLayer = (id: string) => {
    if (layers.length <= 1) return;
    const idx = layers.findIndex((l) => l.id === id);
    layerCanvasesRef.current.delete(id);
    undoStackRef.current = undoStackRef.current.filter((e) => e.layerId !== id);
    redoStackRef.current = redoStackRef.current.filter((e) => e.layerId !== id);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    const next = layers.filter((l) => l.id !== id);
    setLayers(next);
    if (activeLayerId === id) {
      setActiveLayerId(next[Math.max(0, idx - 1)].id);
    }
    setIsDirty(true);
  };

  const moveLayer = (id: string, delta: number) => {
    const idx = layers.findIndex((l) => l.id === id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= layers.length) return;
    setLayers((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
    setIsDirty(true);
  };

  const mergeDown = () => {
    const idx = layers.findIndex((l) => l.id === activeLayerId);
    if (idx <= 0) return;
    const upper = layers[idx];
    const lower = layers[idx - 1];
    const upperCanvas = ensureLayerCanvas(upper.id, docSize.w, docSize.h);
    const lowerCanvas = ensureLayerCanvas(lower.id, docSize.w, docSize.h);
    const lctx = lowerCanvas.getContext('2d');
    if (!lctx) return;

    const before = snapshotLayer(lower.id);
    if (before) pushUndoSnapshot(lower.id, before.data);
    lctx.save();
    lctx.globalAlpha = upper.opacity;
    lctx.drawImage(upperCanvas, 0, 0);
    lctx.restore();

    layerCanvasesRef.current.delete(upper.id);
    setLayers((prev) => prev.filter((l) => l.id !== upper.id));
    setActiveLayerId(lower.id);
    compositeNow();
  };

  const clearActiveLayer = () => {
    const canvas = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const before = snapshotLayer(activeLayerId);
    if (before) pushUndoSnapshot(activeLayerId, before.data);
    ctx.clearRect(0, 0, docSize.w, docSize.h);
    compositeNow();
  };

  const flipActiveLayer = (axis: 'h' | 'v') => {
    const canvas = ensureLayerCanvas(activeLayerId, docSize.w, docSize.h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const before = snapshotLayer(activeLayerId);
    if (before) pushUndoSnapshot(activeLayerId, before.data);

    const temp = createOffscreenCanvas(docSize.w, docSize.h);
    temp.getContext('2d')?.drawImage(canvas, 0, 0);
    ctx.clearRect(0, 0, docSize.w, docSize.h);
    ctx.save();
    if (axis === 'h') {
      ctx.translate(docSize.w, 0);
      ctx.scale(-1, 1);
    } else {
      ctx.translate(0, docSize.h);
      ctx.scale(1, -1);
    }
    ctx.drawImage(temp, 0, 0);
    ctx.restore();
    compositeNow();
  };

  const applyPreset = (presetId: string) => {
    const preset = CANVAS_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    undoStackRef.current = [];
    redoStackRef.current = [];
    setUndoCount(0);
    setRedoCount(0);
    setDocSize({ w: preset.w, h: preset.h });
    setIsDirty(true);
  };

  const stepZoom = (dir: 1 | -1) => {
    const current = zoomMode === 'fit' ? fitScale : zoomMode;
    const next = Math.max(0.25, Math.min(4, Math.round((current + dir * 0.25) * 100) / 100));
    setZoomMode(next);
  };

  const buildExportCanvas = (forceOpaqueBg: boolean): HTMLCanvasElement => {
    const out = createOffscreenCanvas(docSize.w, docSize.h);
    const ctx = out.getContext('2d');
    if (!ctx) return out;
    if (bgColor !== 'transparent') {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, docSize.w, docSize.h);
    } else if (forceOpaqueBg) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, docSize.w, docSize.h);
    }
    for (const layer of layers) {
      if (!layer.visible) continue;
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(ensureLayerCanvas(layer.id, docSize.w, docSize.h), 0, 0);
      ctx.restore();
    }
    return out;
  };

  const openSaveDialog = useCallback(
    (mode: 'save' | 'close') => {
      const isJpg = filePath ? /\.jpe?g$/i.test(filePath) : false;
      const format: 'png' | 'jpeg' = isJpg ? 'jpeg' : 'png';
      const defaultFolder = filePath ? dirname(filePath) : '/home/user/Pictures';
      const defaultStem = filePath
        ? stripImageExt(basename(filePath))
        : `sketch-${Date.now().toString().slice(-5)}`;
      setSaveError(null);
      setSaveModal({
        mode,
        folder: defaultFolder || '/home/user/Pictures',
        fileName: `${defaultStem}${format === 'jpeg' ? '.jpg' : '.png'}`,
        format,
      });
    },
    [filePath],
  );

  const writeCanvasToPath = useCallback(
    async (targetPath: string, format: 'png' | 'jpeg') => {
      const out = buildExportCanvas(format === 'jpeg');
      const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const dataUrl = out.toDataURL(mimeType, 0.92);
      await kernel.vfs.writeFile(targetPath, dataUrl, { mimeType });
      setFilePath(targetPath);
      setIsDirty(false);
      kernel.notify('Artwork saved', `Stored ${format === 'jpeg' ? 'JPG' : 'PNG'} at ${targetPath}`, 'success', 'paint');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bgColor, docSize.h, docSize.w, ensureLayerCanvas, layers],
  );

  const handleSaveAction = useCallback(() => {
    if (filePath && /\.(png|jpe?g)$/i.test(filePath)) {
      const format: 'png' | 'jpeg' = /\.jpe?g$/i.test(filePath) ? 'jpeg' : 'png';
      void writeCanvasToPath(filePath, format);
    } else {
      openSaveDialog('save');
    }
  }, [filePath, openSaveDialog, writeCanvasToPath]);

  const confirmSaveModal = async () => {
    if (!saveModal || saving) return;
    const folderRaw = saveModal.folder.trim();
    const folder = folderRaw.startsWith('/') ? folderRaw : joinPath('/home/user', folderRaw || 'Pictures');
    const finalName = normalizeSaveFileName(saveModal.fileName, saveModal.format);
    if (!finalName || finalName.startsWith('.')) {
      setSaveError('Please enter a valid file name.');
      return;
    }
    const target = joinPath(folder, finalName);
    setSaving(true);
    setSaveError(null);
    try {
      await writeCanvasToPath(target, saveModal.format);
      const shouldClose = saveModal.mode === 'close';
      setSaveModal(null);
      if (shouldClose) kernel.closeWindow(win.id);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save file.');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    return kernel.registerCloseGuard(win.id, () => {
      if (!isDirtyRef.current) return true;
      openSaveDialog('close');
      return false;
    });
  }, [openSaveDialog, win.id]);

  const downloadImage = (format: 'png' | 'jpeg', customStem?: string) => {
    const out = buildExportCanvas(format === 'jpeg');
    const a = document.createElement('a');
    a.href = out.toDataURL(format === 'jpeg' ? 'image/jpeg' : 'image/png', 0.92);
    const stem = customStem
      ? stripImageExt(customStem)
      : filePath
        ? stripImageExt(basename(filePath))
        : 'akos-studio';
    a.download = `${stem}.${format === 'jpeg' ? 'jpg' : 'png'}`;
    a.click();
  };

  // Keyboard shortcuts when Canvas Studio is the active window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root) return;
      const inActiveWindow = root.closest('.window--active') !== null;
      if (!inActiveWindow && !root.contains(document.activeElement)) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) openSaveDialog('save');
        else handleSaveAction();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      const key = e.key.toLowerCase();
      if (key === '[') {
        e.preventDefault();
        if (tool === 'eraser') setEraserSize((s) => Math.max(4, s - 4));
        else if (tool === 'text') setFontSize((s) => Math.max(12, s - 2));
        else setBrushSize((s) => Math.max(1, s - 2));
        return;
      }
      if (key === ']') {
        e.preventDefault();
        if (tool === 'eraser') setEraserSize((s) => Math.min(120, s + 4));
        else if (tool === 'text') setFontSize((s) => Math.min(96, s + 2));
        else setBrushSize((s) => Math.min(64, s + 2));
        return;
      }

      const match = TOOL_DEFS.find((t) => t.shortcut.toLowerCase() === key);
      if (match && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        selectTool(match.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveAction, openSaveDialog, redo, selectTool, tool, undo]);

  const currentPresetValue = CANVAS_PRESETS.some((p) => p.w === docSize.w && p.h === docSize.h)
    ? `${docSize.w}x${docSize.h}`
    : 'custom';
  const zoomPercent = Math.round(effectiveScale * 100);
  const reticleSize = Math.max(4, eraserSize * effectiveScale);
  const canvasW = Math.max(1, Math.round(docSize.w * effectiveScale));
  const canvasH = Math.max(1, Math.round(docSize.h * effectiveScale));
  const displayedLayers = useMemo(() => [...layers].reverse(), [layers]);
  const isLightBg = bgColor === '#ffffff' || bgColor === '#f8f5ec';

  return (
    <div ref={rootRef} className="paint" tabIndex={-1}>
      <div className="paint__topbar">
        <div className="paint__group">
          <button
            type="button"
            className="paint__icon-btn"
            onClick={undo}
            disabled={undoCount === 0}
            title={`Undo (Ctrl+Z)${undoCount ? ` · ${undoCount}` : ''}`}
            aria-label="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="paint__icon-btn"
            onClick={redo}
            disabled={redoCount === 0}
            title={`Redo (Ctrl+Y)${redoCount ? ` · ${redoCount}` : ''}`}
            aria-label="Redo"
          >
            <Redo2 size={14} />
          </button>
        </div>

        <span className="paint__sep" />

        <div className="paint__group">
          <button
            type="button"
            className="paint__icon-btn"
            onClick={() => flipActiveLayer('h')}
            title="Flip active layer horizontally"
            aria-label="Flip Horizontal"
          >
            <FlipHorizontal2 size={14} />
          </button>
          <button
            type="button"
            className="paint__icon-btn"
            onClick={() => flipActiveLayer('v')}
            title="Flip active layer vertically"
            aria-label="Flip Vertical"
          >
            <FlipVertical2 size={14} />
          </button>
          <button
            type="button"
            className="paint__icon-btn"
            onClick={clearActiveLayer}
            title="Clear active layer"
            aria-label="Clear Layer"
          >
            <Trash2 size={14} />
          </button>
        </div>

        <span className="paint__sep" />

        <select
          className="paint__select"
          value={currentPresetValue}
          onChange={(e) => applyPreset(e.target.value)}
          aria-label="Canvas size preset"
          title="Canvas dimensions"
        >
          {currentPresetValue === 'custom' && (
            <option value="custom">
              {docSize.w} × {docSize.h}
            </option>
          )}
          {CANVAS_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>

        <div className="paint__group paint__zoom">
          <button
            type="button"
            className="paint__icon-btn"
            onClick={() => stepZoom(-1)}
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className={`paint__pill-btn ${zoomMode === 'fit' ? 'active' : ''}`}
            onClick={() => setZoomMode('fit')}
            title="Fit canvas to view"
          >
            {zoomMode === 'fit' ? `Fit` : `${zoomPercent}%`}
          </button>
          <button
            type="button"
            className="paint__icon-btn"
            onClick={() => stepZoom(1)}
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn size={13} />
          </button>
        </div>

        <button
          type="button"
          className={`paint__icon-btn ${showGrid ? 'active' : ''}`}
          onClick={() => setShowGrid((g) => !g)}
          title="Toggle drafting grid"
          aria-label="Toggle grid"
          aria-pressed={showGrid}
        >
          <Grid3x3 size={14} />
        </button>

        <div className="explorer__spacer" />

        <button
          type="button"
          className={`tool-btn ${isDirty ? 'tool-btn--primary' : ''}`}
          onClick={handleSaveAction}
          title={filePath ? `Save to ${filePath} (Ctrl+S)` : 'Save to AKOS… (Ctrl+S)'}
        >
          <Save size={13} />
          <span>{isDirty ? 'Save •' : 'Save'}</span>
        </button>
        <button
          type="button"
          className="paint__icon-btn"
          onClick={() => openSaveDialog('save')}
          title="Save As… choose folder & filename (Ctrl+Shift+S)"
          aria-label="Save As"
        >
          <FolderOpen size={14} />
        </button>
        <button
          type="button"
          className="tool-btn"
          onClick={() => downloadImage('png')}
          title="Download PNG"
        >
          <Download size={13} />
          <span>PNG</span>
        </button>
        <button
          type="button"
          className="tool-btn"
          onClick={() => downloadImage('jpeg')}
          title="Download JPG"
        >
          <Download size={13} />
          <span>JPG</span>
        </button>
        <button
          type="button"
          className={`paint__icon-btn ${inspectorOpen ? 'active' : ''}`}
          onClick={() => setInspectorOpen((o) => !o)}
          title={inspectorOpen ? 'Hide inspector & layers' : 'Show inspector & layers'}
          aria-label="Toggle inspector"
        >
          {inspectorOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
        </button>
      </div>

      <div className="paint__body">
        <aside className="paint__rail" aria-label="Drawing tools">
          {TOOL_DEFS.map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            return (
              <div key={item.id} className="paint__rail-item">
                <button
                  type="button"
                  className={`paint__rail-btn ${active ? 'active' : ''}`}
                  onClick={() => selectTool(item.id)}
                  title={`${item.label} (${item.shortcut})`}
                  aria-label={item.label}
                  aria-pressed={active}
                >
                  <Icon size={16} />
                </button>
                {item.dividerAfter && <div className="paint__rail-divider" />}
              </div>
            );
          })}

          <div className="explorer__spacer" />

          <button
            type="button"
            className="paint__rail-swatch"
            style={{ background: color }}
            onClick={() => setInspectorOpen(true)}
            title={`Active color ${color.toUpperCase()}`}
            aria-label={`Active color ${color}`}
          />
        </aside>

        <main ref={stageRef} className="paint__stage">
          <div
            className={`paint__canvas-wrap ${bgColor === 'transparent' ? 'paint__checker' : ''}`}
            style={{ width: canvasW, height: canvasH }}
          >
            <canvas
              ref={displayCanvasRef}
              width={docSize.w}
              height={docSize.h}
              className="paint__canvas"
              style={{ cursor: getToolCursorCss(tool) }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerLeave}
            />
            <canvas
              ref={overlayCanvasRef}
              width={docSize.w}
              height={docSize.h}
              className="paint__overlay-canvas"
            />
            {showGrid && (
              <div
                className={`paint__grid-overlay ${isLightBg ? 'paint__grid-overlay--dark' : ''}`}
                style={{
                  backgroundSize: `${Math.max(12, Math.round(24 * effectiveScale))}px ${Math.max(
                    12,
                    Math.round(24 * effectiveScale),
                  )}px`,
                }}
              />
            )}
            {textDraft && (
              <input
                type="text"
                autoFocus
                className="paint__text-input"
                value={textDraft.value}
                placeholder="Type & press Enter"
                style={{
                  left: textDraft.x * effectiveScale,
                  top: textDraft.y * effectiveScale,
                  fontSize: Math.max(11, Math.round(fontSize * effectiveScale)),
                  color,
                }}
                onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                onBlur={commitTextDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitTextDraft();
                  } else if (e.key === 'Escape') {
                    textCommittedRef.current = true;
                    setTextDraft(null);
                  }
                }}
              />
            )}
          </div>
        </main>

        {inspectorOpen && (
          <aside className="paint__inspector" aria-label="Tool properties and layers">
            <section className="paint__section">
              <div className="paint__section-head">
                <span>{activeToolDef.label}</span>
                <kbd className="paint__kbd">{activeToolDef.shortcut}</kbd>
              </div>

              {tool === 'eraser' ? (
                <>
                  <label className="paint__slider-row">
                    <span>Size</span>
                    <strong>{eraserSize}px</strong>
                    <input
                      type="range"
                      min={4}
                      max={120}
                      value={eraserSize}
                      onChange={(e) => setEraserSize(Number(e.target.value))}
                      aria-label="Eraser size"
                    />
                  </label>
                  <div className="paint__chips">
                    {ERASER_QUICK_SIZES.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`paint__chip ${eraserSize === s ? 'active' : ''}`}
                        onClick={() => setEraserSize(s)}
                      >
                        {s}px
                      </button>
                    ))}
                  </div>
                  <div className="paint__toggle-row">
                    <button
                      type="button"
                      className={`paint__seg-btn ${eraserShape === 'round' ? 'active' : ''}`}
                      onClick={() => setEraserShape('round')}
                    >
                      Round
                    </button>
                    <button
                      type="button"
                      className={`paint__seg-btn ${eraserShape === 'square' ? 'active' : ''}`}
                      onClick={() => setEraserShape('square')}
                    >
                      Square
                    </button>
                  </div>
                </>
              ) : tool === 'text' ? (
                <>
                  <label className="paint__slider-row">
                    <span>Font size</span>
                    <strong>{fontSize}px</strong>
                    <input
                      type="range"
                      min={12}
                      max={96}
                      value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value))}
                      aria-label="Text font size"
                    />
                  </label>
                  <label className="paint__slider-row">
                    <span>Opacity</span>
                    <strong>{toolOpacity}%</strong>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={toolOpacity}
                      onChange={(e) => setToolOpacity(Number(e.target.value))}
                      aria-label="Tool opacity"
                    />
                  </label>
                </>
              ) : tool === 'fill' ? (
                <label className="paint__slider-row">
                  <span>Tolerance</span>
                  <strong>{fillTolerance}</strong>
                  <input
                    type="range"
                    min={0}
                    max={80}
                    value={fillTolerance}
                    onChange={(e) => setFillTolerance(Number(e.target.value))}
                    aria-label="Fill tolerance"
                  />
                </label>
              ) : (
                <>
                  <label className="paint__slider-row">
                    <span>Size</span>
                    <strong>{brushSize}px</strong>
                    <input
                      type="range"
                      min={1}
                      max={64}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                      aria-label="Brush size"
                    />
                  </label>
                  <label className="paint__slider-row">
                    <span>Opacity</span>
                    <strong>{toolOpacity}%</strong>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={toolOpacity}
                      onChange={(e) => setToolOpacity(Number(e.target.value))}
                      aria-label="Tool opacity"
                    />
                  </label>
                  {(tool === 'rect' || tool === 'circle') && (
                    <div className="paint__toggle-row">
                      <button
                        type="button"
                        className={`paint__seg-btn ${!shapeFilled ? 'active' : ''}`}
                        onClick={() => setShapeFilled(false)}
                      >
                        Outline
                      </button>
                      <button
                        type="button"
                        className={`paint__seg-btn ${shapeFilled ? 'active' : ''}`}
                        onClick={() => setShapeFilled(true)}
                      >
                        Filled
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="paint__section">
              <div className="paint__section-head">
                <span>Color</span>
                <span className="paint__hex">{color.toUpperCase()}</span>
              </div>
              <div className="paint__swatches">
                {SWATCHES.map((sw) => (
                  <button
                    key={sw}
                    type="button"
                    className={`paint__swatch ${color.toLowerCase() === sw && tool !== 'eraser' ? 'active' : ''}`}
                    style={{ background: sw }}
                    onClick={() => selectColor(sw)}
                    aria-label={`Color ${sw}`}
                    title={sw}
                  />
                ))}
              </div>
              <div className="paint__color-bar">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => selectColor(e.target.value)}
                  className="paint__color-picker"
                  aria-label="Custom color picker"
                  title="Pick custom color"
                />
                {recentColors.length > 0 && (
                  <div className="paint__recent">
                    {recentColors.map((rc) => (
                      <button
                        key={rc}
                        type="button"
                        className="paint__recent-dot"
                        style={{ background: rc }}
                        onClick={() => selectColor(rc)}
                        title={`Recent ${rc}`}
                        aria-label={`Recent color ${rc}`}
                      />
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="paint__section">
              <div className="paint__section-head">
                <span>Background</span>
              </div>
              <div className="paint__bg-row">
                {BG_PRESETS.map((bg) => (
                  <button
                    key={bg.value}
                    type="button"
                    className={`paint__bg-swatch ${bg.value === 'transparent' ? 'paint__checker' : ''} ${
                      bgColor === bg.value ? 'active' : ''
                    }`}
                    style={bg.value === 'transparent' ? undefined : { background: bg.value }}
                    onClick={() => {
                      if (bgColor !== bg.value) {
                        setBgColor(bg.value);
                        setIsDirty(true);
                      }
                    }}
                    title={bg.label}
                    aria-label={`Background ${bg.label}`}
                  />
                ))}
                <input
                  type="color"
                  value={bgColor === 'transparent' ? '#0f172a' : bgColor}
                  onChange={(e) => {
                    setBgColor(e.target.value);
                    setIsDirty(true);
                  }}
                  className="paint__color-picker"
                  aria-label="Custom background color"
                  title="Custom background"
                />
              </div>
            </section>

            <section className="paint__section paint__section--layers">
              <div className="paint__section-head">
                <span className="paint__layers-title">
                  <Layers size={12} /> Layers ({layers.length})
                </span>
                <div className="paint__layer-actions">
                  <button
                    type="button"
                    className="paint__mini-btn"
                    onClick={addLayer}
                    title="Add new layer"
                    aria-label="Add layer"
                  >
                    <Plus size={12} />
                  </button>
                  <button
                    type="button"
                    className="paint__mini-btn"
                    onClick={duplicateLayer}
                    title="Duplicate active layer"
                    aria-label="Duplicate layer"
                  >
                    <Copy size={11} />
                  </button>
                  <button
                    type="button"
                    className="paint__mini-btn"
                    onClick={mergeDown}
                    disabled={layers.findIndex((l) => l.id === activeLayerId) <= 0}
                    title="Merge active layer down"
                    aria-label="Merge down"
                  >
                    <ChevronDown size={12} />
                  </button>
                </div>
              </div>

              <div className="paint__layers-list">
                {displayedLayers.map((layer) => {
                  const realIdx = layers.findIndex((l) => l.id === layer.id);
                  const isSelected = layer.id === activeLayerId;
                  return (
                    <div
                      key={layer.id}
                      className={`paint__layer-row ${isSelected ? 'active' : ''}`}
                      onClick={() => setActiveLayerId(layer.id)}
                    >
                      <button
                        type="button"
                        className={`paint__mini-btn ${!layer.visible ? 'muted' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setLayers((prev) =>
                            prev.map((l) => (l.id === layer.id ? { ...l, visible: !l.visible } : l)),
                          );
                          setIsDirty(true);
                        }}
                        title={layer.visible ? 'Hide layer' : 'Show layer'}
                        aria-label={layer.visible ? 'Hide layer' : 'Show layer'}
                      >
                        {layer.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>

                      {renamingLayerId === layer.id ? (
                        <input
                          type="text"
                          autoFocus
                          className="paint__layer-rename"
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={() => {
                            const name = renameText.trim();
                            if (name && name !== layer.name) {
                              setLayers((prev) =>
                                prev.map((l) => (l.id === layer.id ? { ...l, name } : l)),
                              );
                              setIsDirty(true);
                            }
                            setRenamingLayerId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              (e.target as HTMLInputElement).blur();
                            } else if (e.key === 'Escape') {
                              setRenamingLayerId(null);
                            }
                          }}
                        />
                      ) : (
                        <span
                          className="paint__layer-name"
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenamingLayerId(layer.id);
                            setRenameText(layer.name);
                          }}
                          title="Double-click to rename"
                        >
                          {layer.name}
                        </span>
                      )}

                      <div className="paint__layer-row-btns" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="paint__mini-btn"
                          disabled={realIdx >= layers.length - 1}
                          onClick={() => moveLayer(layer.id, 1)}
                          title="Move layer up"
                          aria-label="Move layer up"
                        >
                          <ChevronUp size={11} />
                        </button>
                        <button
                          type="button"
                          className="paint__mini-btn"
                          disabled={realIdx <= 0}
                          onClick={() => moveLayer(layer.id, -1)}
                          title="Move layer down"
                          aria-label="Move layer down"
                        >
                          <ChevronDown size={11} />
                        </button>
                        <button
                          type="button"
                          className="paint__mini-btn danger"
                          disabled={layers.length <= 1}
                          onClick={() => deleteLayer(layer.id)}
                          title="Delete layer"
                          aria-label="Delete layer"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeLayer && (
                <label className="paint__slider-row paint__layer-opacity">
                  <span>Layer Opacity</span>
                  <strong>{Math.round(activeLayer.opacity * 100)}%</strong>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(activeLayer.opacity * 100)}
                    onChange={(e) => {
                      const op = Number(e.target.value) / 100;
                      setLayers((prev) =>
                        prev.map((l) => (l.id === activeLayer.id ? { ...l, opacity: op } : l)),
                      );
                      setIsDirty(true);
                    }}
                    aria-label="Active layer opacity"
                  />
                </label>
              )}
            </section>
          </aside>
        )}
      </div>

      <footer className="paint__status">
        <span>{cursorPos ? `${cursorPos.x}, ${cursorPos.y} px` : '—, —'}</span>
        <span>
          {docSize.w} × {docSize.h}
        </span>
        <span className="paint__status-grow">{activeLayer?.name ?? 'Layer 1'}</span>
        <span>
          {activeToolDef.label} · {activeSize}px
        </span>
        <span>{zoomMode === 'fit' ? `Fit (${zoomPercent}%)` : `${zoomPercent}%`}</span>
      </footer>

      {tool === 'eraser' && reticle.visible && !saveModal && (
        <div
          className={`paint__eraser-cursor ${eraserShape === 'square' ? 'is-square' : ''}`}
          style={{
            left: reticle.x,
            top: reticle.y,
            width: reticleSize,
            height: reticleSize,
          }}
        >
          <span className="paint__eraser-badge">{eraserSize}px</span>
        </div>
      )}

      {saveModal &&
        createPortal(
          <div
            className="modal-backdrop"
            onPointerDown={() => {
              if (!saving) setSaveModal(null);
            }}
          >
            <div
              className="akos-modal paint-save-modal"
              role="dialog"
              aria-modal="true"
              aria-label={
                saveModal.mode === 'close' ? 'Save changes before closing' : 'Save artwork'
              }
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !saving) setSaveModal(null);
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void confirmSaveModal();
                }
              }}
            >
              <div className="akos-modal__head">
                <div>
                  <h3>
                    {saveModal.mode === 'close'
                      ? 'Save changes before closing?'
                      : 'Save artwork'}
                  </h3>
                  <p>
                    {saveModal.mode === 'close'
                      ? 'Your canvas has unsaved changes. Pick a folder inside AKOS, download to your PC, or discard.'
                      : 'Choose the AKOS folder, file name, and format for this image.'}
                  </p>
                </div>
              </div>

              <div className="paint-save-modal__body">
                <div className="paint-save-modal__field">
                  <span className="paint-save-modal__label">Folder</span>
                  <div className="paint-save-modal__presets">
                    {SAVE_FOLDER_PRESETS.map((preset) => (
                      <button
                        key={preset.path}
                        type="button"
                        className={`paint__chip ${saveModal.folder === preset.path ? 'active' : ''}`}
                        onClick={() => setSaveModal({ ...saveModal, folder: preset.path })}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    className="akos-modal__input paint-save-modal__input"
                    value={saveModal.folder}
                    onChange={(e) => setSaveModal({ ...saveModal, folder: e.target.value })}
                    aria-label="Save folder path"
                    placeholder="/home/user/Pictures"
                  />
                </div>

                <div className="paint-save-modal__row">
                  <label className="paint-save-modal__field paint-save-modal__grow">
                    <span className="paint-save-modal__label">File name</span>
                    <input
                      type="text"
                      autoFocus
                      className="akos-modal__input paint-save-modal__input"
                      value={saveModal.fileName}
                      onFocus={(e) => {
                        const dot = e.currentTarget.value.lastIndexOf('.');
                        if (dot > 0) e.currentTarget.setSelectionRange(0, dot);
                      }}
                      onChange={(e) => setSaveModal({ ...saveModal, fileName: e.target.value })}
                      aria-label="File name"
                      placeholder="sketch.png"
                    />
                  </label>
                  <div className="paint-save-modal__field">
                    <span className="paint-save-modal__label">Format</span>
                    <div className="paint__toggle-row paint-save-modal__fmt">
                      {(['png', 'jpeg'] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          className={`paint__seg-btn ${saveModal.format === fmt ? 'active' : ''}`}
                          onClick={() => {
                            const stem = stripImageExt(saveModal.fileName);
                            setSaveModal({
                              ...saveModal,
                              format: fmt,
                              fileName: `${stem}.${fmt === 'jpeg' ? 'jpg' : 'png'}`,
                            });
                          }}
                        >
                          {fmt === 'jpeg' ? 'JPG' : 'PNG'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="paint-save-modal__preview" title="Destination path inside AKOS">
                  {joinPath(
                    saveModal.folder.trim().startsWith('/')
                      ? saveModal.folder.trim()
                      : joinPath('/home/user', saveModal.folder.trim() || 'Pictures'),
                    normalizeSaveFileName(saveModal.fileName, saveModal.format),
                  )}
                </div>

                {saveError && <div className="paint-save-modal__error">{saveError}</div>}
              </div>

              <div className="akos-modal__actions paint-save-modal__actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    downloadImage(saveModal.format, saveModal.fileName);
                  }}
                >
                  <Download size={13} />
                  <span>Download</span>
                </button>
                <div className="explorer__spacer" />
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setSaveModal(null)}
                  disabled={saving}
                >
                  Cancel
                </button>
                {saveModal.mode === 'close' && (
                  <button
                    type="button"
                    className="btn btn--danger"
                    onClick={() => {
                      setSaveModal(null);
                      setIsDirty(false);
                      isDirtyRef.current = false;
                      kernel.closeWindow(win.id);
                    }}
                    disabled={saving}
                  >
                    Don&apos;t Save
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void confirmSaveModal()}
                  disabled={saving}
                >
                  {saving
                    ? 'Saving…'
                    : saveModal.mode === 'close'
                      ? 'Save & Close'
                      : 'Save'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
