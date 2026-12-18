import { useEffect, useMemo, useRef, useState } from 'react';
import {
  MASK_SIZE,
  MASK_STEP_MM,
  applyMaskOp,
  centerMaskBits,
  countMaskOverlap,
  encodeMaskRle,
  genArc,
  genCircle,
  genRect,
  genRing,
  maskFromElectrodeSpec,
  maskMetrics,
  paintStroke,
  rotateMaskBits,
  shiftMaskBits,
} from '../core/electrodeMask';
import type { ElectrodeSpec } from '../core/types';
import { useStore } from './store';

const W = MASK_SIZE;
const H = MASK_SIZE;
const STEP = MASK_STEP_MM;
const SCALE = 3;
const CANVAS = W * SCALE;

type Tool = 'brush' | 'eraser' | 'shift';
type TemplateKind = 'circle' | 'rect' | 'ring' | 'arc';

function electrodeColor(index: number, hf: boolean, swapped: boolean) {
  if (hf) return '#e58a22';
  const anode = swapped ? 1 : 0;
  return index === anode ? '#c93b32' : '#2e67c8';
}

function mmToCanvas(x: number, y: number): [number, number] {
  return [(x + 70) * SCALE, (70 - y) * SCALE];
}

function canvasToMm(e: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement): [number, number] {
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) * CANVAS / r.width / SCALE - 70;
  const y = 70 - (e.clientY - r.top) * CANVAS / r.height / SCALE;
  return [x, y];
}

function drawMaskPreview(ctx: CanvasRenderingContext2D, bits: Uint8Array, size: number, color: string) {
  const scale = size / W;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#20242c';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = color;
  for (let iy = 0; iy < H; iy++) for (let ix = 0; ix < W; ix++) {
    if (!bits[iy * W + ix]) continue;
    ctx.fillRect(ix * scale, (H - 1 - iy) * scale, Math.ceil(scale), Math.ceil(scale));
  }
  ctx.strokeStyle = '#f5f7ff';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(size / 2 - 5, size / 2); ctx.lineTo(size / 2 + 5, size / 2);
  ctx.moveTo(size / 2, size / 2 - 5); ctx.lineTo(size / 2, size / 2 + 5);
  ctx.stroke();
}

export function MaskThumbnail({ spec, color }: { spec: ElectrodeSpec; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    try { drawMaskPreview(ctx, maskFromElectrodeSpec(spec), 56, color); }
    catch { ctx.clearRect(0, 0, 56, 56); }
  }, [spec, color]);
  return <canvas ref={ref} className="maskthumb" width={56} height={56} title="Превью произвольной формы" />;
}

export function ElectrodeMaskModal({ index, onClose }: { index: 0 | 1; onClose: () => void }) {
  const montage = useStore((s) => s.montage);
  const setMontage = useStore((s) => s.setMontage);
  const e = montage.electrodes[index];
  const other = montage.electrodes[index === 0 ? 1 : 0];
  const [bits, setBits] = useState<Uint8Array>(() => maskFromElectrodeSpec(e));
  const [rotDeg, setRotDeg] = useState(e.rot_deg);
  const [tool, setTool] = useState<Tool>('brush');
  const [brushD, setBrushD] = useState(10);
  const [mirrorX, setMirrorX] = useState(false);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const [template, setTemplate] = useState<TemplateKind>('ring');
  const [op, setOp] = useState<'replace' | 'add' | 'subtract'>('replace');
  const [par, setPar] = useState({ a: 18, b: 28, c: 150, d: -90, cx: 0, cy: 0 });
  const [undoStack, setUndoStack] = useState<Uint8Array[]>([]);
  const [redoStack, setRedoStack] = useState<Uint8Array[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<null | { last: [number, number]; erase: boolean; shiftStart: [number, number]; shiftBits: Uint8Array }>(null);

  const pushUndo = (x: Uint8Array) => {
    setUndoStack((q) => [...q.slice(-49), x.slice()]);
    setRedoStack([]);
  };
  const replaceBits = (x: Uint8Array, save = true) => {
    if (save) pushUndo(bits);
    setBits(x);
  };
  const undo = () => {
    const prev = undoStack[undoStack.length - 1];
    if (!prev) return;
    setUndoStack((q) => q.slice(0, -1));
    setRedoStack((q) => [...q, bits.slice()]);
    setBits(prev);
  };
  const redo = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setRedoStack((q) => q.slice(0, -1));
    setUndoStack((q) => [...q, bits.slice()]);
    setBits(next);
  };

  const ghost = useMemo(() => {
    if (other.landmark !== e.landmark) return null;
    try {
      const base = maskFromElectrodeSpec(other);
      return rotateMaskBits(base, W, H, other.rot_deg - rotDeg);
    } catch { return null; }
  }, [other, e.landmark, rotDeg]);
  const overlapCells = ghost ? countMaskOverlap(bits, ghost) : 0;
  const metrics = maskMetrics(bits, W, H, STEP);
  const color = electrodeColor(index, montage.mode === 'hf_trns', montage.polarity_swapped);
  const polarityMark = montage.polarity_swapped ? (index === 0 ? '(−)' : '(+)') : (index === 0 ? '(+)' : '(−)');

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); undo(); }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') { ev.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, CANVAS, CANVAS);
    ctx.fillStyle = '#15181f';
    ctx.fillRect(0, 0, CANVAS, CANVAS);
    for (let m = -70; m <= 70; m++) {
      const major = m % 10 === 0, mid = m % 5 === 0;
      ctx.strokeStyle = major ? '#3b4252' : mid ? '#282e3a' : '#20242d';
      ctx.lineWidth = major ? 1 : 0.5;
      const [x1] = mmToCanvas(m, 0);
      const [, y1] = mmToCanvas(0, m);
      ctx.beginPath(); ctx.moveTo(x1, 0); ctx.lineTo(x1, CANVAS); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, y1); ctx.lineTo(CANVAS, y1); ctx.stroke();
    }
    ctx.fillStyle = '#6f7890';
    ctx.font = '10px system-ui';
    for (let m = -60; m <= 60; m += 10) {
      if (!m) continue;
      const [x] = mmToCanvas(m, 0);
      const [, y] = mmToCanvas(0, m);
      ctx.fillText(String(m), x + 2, CANVAS / 2 - 3);
      ctx.fillText(String(m), CANVAS / 2 + 4, y + 3);
    }
    // Призрак второго электрода на той же точке.
    if (ghost) {
      ctx.fillStyle = 'rgba(125,180,255,0.22)';
      for (let iy = 0; iy < H; iy++) for (let ix = 0; ix < W; ix++) {
        if (ghost[iy * W + ix]) ctx.fillRect(ix * SCALE, (H - 1 - iy) * SCALE, SCALE, SCALE);
      }
    }
    ctx.fillStyle = color;
    ctx.globalAlpha = ghost ? 0.82 : 0.95;
    for (let iy = 0; iy < H; iy++) for (let ix = 0; ix < W; ix++) {
      if (bits[iy * W + ix]) ctx.fillRect(ix * SCALE, (H - 1 - iy) * SCALE, SCALE, SCALE);
    }
    ctx.globalAlpha = 1;
    // Перекрытие рисуется последним поверх обоих слоёв.
    if (ghost) {
      ctx.fillStyle = 'rgba(255, 30, 107, 0.92)';
      for (let iy = 0; iy < H; iy++) for (let ix = 0; ix < W; ix++) {
        const q = iy * W + ix;
        if (ghost[q] && bits[q]) ctx.fillRect(ix * SCALE, (H - 1 - iy) * SCALE, SCALE, SCALE);
      }
    }
    // Яркий origin и оси.
    const [ox, oy] = mmToCanvas(0, 0);
    ctx.strokeStyle = '#f5f7ff';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ox - 8, oy); ctx.lineTo(ox + 8, oy);
    ctx.moveTo(ox, oy - 8); ctx.lineTo(ox, oy + 8);
    ctx.stroke();
    ctx.fillStyle = '#f5f7ff';
    ctx.font = '11px system-ui';
    ctx.fillText('origin (0, 0)', ox + 8, oy - 8);
    const [xx, xy] = mmToCanvas(64, 0);
    const [, yy] = mmToCanvas(0, 64);
    ctx.fillText('+X', xx - 14, xy - 5);
    ctx.fillText('+Y (вверх)', ox + 6, yy + 10);
    if (cursor) {
      const [cx, cy] = mmToCanvas(cursor[0], cursor[1]);
      ctx.strokeStyle = tool === 'eraser' ? '#ff7070' : '#f7f0a0';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, brushD / 2 * SCALE, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [bits, ghost, cursor, brushD, tool, color]);

  const applyTemplate = () => {
    let shape: Uint8Array;
    if (template === 'circle') shape = genCircle(par.a, par.cx, par.cy);
    else if (template === 'rect') shape = genRect(par.a, par.b, par.cx, par.cy);
    else if (template === 'ring') shape = genRing(par.a, par.b, par.cx, par.cy);
    else shape = genArc(par.a, par.b, par.c, par.d, par.cx, par.cy);
    replaceBits(applyMaskOp(bits, shape, op));
  };

  const strokeAt = (x: number, y: number, erase: boolean) => {
    const drag = dragRef.current;
    if (!drag) return;
    const prevPt = drag.last;
    drag.last = [x, y];
    setBits((prev) => {
      const next = prev.slice();
      paintStroke(next, W, H, STEP, prevPt[0], prevPt[1], x, y, brushD / 2, erase ? 0 : 1, mirrorX);
      return next;
    });
  };

  const pointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const [x, y] = canvasToMm(ev, ev.currentTarget);
    setCursor([x, y]);
    const erase = tool === 'eraser' || ev.button === 2;
    dragRef.current = { last: [x, y], erase, shiftStart: [x, y], shiftBits: bits.slice() };
    pushUndo(bits);
    if (tool !== 'shift') {
      const next = bits.slice();
      paintStroke(next, W, H, STEP, x, y, x, y, brushD / 2, erase ? 0 : 1, mirrorX);
      setBits(next);
    }
  };
  const pointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = canvasToMm(ev, ev.currentTarget);
    setCursor([x, y]);
    const drag = dragRef.current;
    if (!drag) return;
    if (tool === 'shift') {
      setBits(shiftMaskBits(drag.shiftBits, W, H, Math.round(x - drag.shiftStart[0]), Math.round(y - drag.shiftStart[1])));
    } else strokeAt(x, y, drag.erase);
  };
  const pointerUp = () => { dragRef.current = null; };

  const shift = (dx: number, dy: number) => replaceBits(shiftMaskBits(bits, W, H, dx, dy));
  const clear = () => replaceBits(new Uint8Array(W * H));
  const center = () => replaceBits(centerMaskBits(bits, W, H));
  const apply = () => {
    if (!metrics.activeCount) return;
    const electrodes = [...montage.electrodes] as typeof montage.electrodes;
    electrodes[index] = { ...electrodes[index], shape: 'custom', mask: encodeMaskRle(bits, W, H, STEP), rot_deg: rotDeg };
    setMontage({ ...montage, electrodes });
    onClose();
  };

  const num = (key: keyof typeof par, label: string, step = 1) => (
    <label>{label}<input type="number" step={step} value={par[key]} onChange={(x) => setPar({ ...par, [key]: +x.target.value })} /></label>
  );

  return (
    <div className="modalback maskback" onClick={onClose}>
      <div className="modal maskmodal" onClick={(x) => x.stopPropagation()}>
        <button className="close" onClick={onClose}>×</button>
        <h2>Редактор электрода {index + 1} {polarityMark} · {e.landmark}</h2>
        <div className="masklayout">
          <div className="maskleft">
            <canvas
              ref={canvasRef}
              className="maskcanvas"
              width={CANVAS}
              height={CANVAS}
              onContextMenu={(x) => x.preventDefault()}
              onPointerDown={pointerDown}
              onPointerMove={pointerMove}
              onPointerUp={pointerUp}
              onPointerCancel={pointerUp}
              onPointerLeave={() => setCursor(null)}
            />
            <div className="small maskmetrics">
              Площадь: {metrics.areaMm2.toFixed(0)} мм² ({(metrics.areaMm2 / 100).toFixed(2)} см²) · Габариты: {metrics.widthMm.toFixed(0)}×{metrics.heightMm.toFixed(0)} мм · Центр: ({metrics.centroidX.toFixed(1)}, {metrics.centroidY.toFixed(1)}) мм · Курсор: {cursor ? `(${cursor[0].toFixed(1)}, ${cursor[1].toFixed(1)}) мм` : '—'}
            </div>
            {overlapCells > 0 && <div className="maskoverlap">Перекрытие с электродом {index === 0 ? 2 : 1} ({overlapCells} мм²) — сделайте зазор!</div>}
          </div>
          <div className="masktools">
            <section>
              <h3>Инструмент</h3>
              <div className="buttons">
                {(['brush', 'eraser', 'shift'] as const).map((x) => <button key={x} className={tool === x ? 'active' : ''} onClick={() => setTool(x)}>{x === 'brush' ? 'Кисть' : x === 'eraser' ? 'Ластик' : 'Сдвиг'}</button>)}
              </div>
              <label>Диаметр кисти/ластика: {brushD} мм<input type="range" min="1" max="30" step="1" value={brushD} onChange={(x) => setBrushD(+x.target.value)} /></label>
              <div className="buttons">{[2, 5, 10, 15].map((x) => <button key={x} onClick={() => setBrushD(x)}>{x}</button>)}</div>
              <label className="check"><input type="checkbox" checked={mirrorX} onChange={(x) => setMirrorX(x.target.checked)} /> Симметрия X</label>
              <div className="buttons">
                <button onClick={undo} disabled={!undoStack.length}>Отменить</button>
                <button onClick={redo} disabled={!redoStack.length}>Повторить</button>
                <button onClick={center}>Центр (0,0)</button>
                <button onClick={clear}>Очистить</button>
              </div>
              <div className="buttons shiftpad">
                <button onClick={() => shift(-5, 0)}>−5 X</button><button onClick={() => shift(5, 0)}>+5 X</button>
                <button onClick={() => shift(0, -5)}>−5 Y</button><button onClick={() => shift(0, 5)}>+5 Y</button>
              </div>
            </section>
            <section>
              <h3>Заготовки</h3>
              <label>Тип<select value={template} onChange={(x) => {
                const kind = x.target.value as TemplateKind;
                setTemplate(kind);
                const keep = { cx: par.cx, cy: par.cy };
                if (kind === 'circle') setPar({ ...par, ...keep, a: 20 });
                else if (kind === 'rect') setPar({ ...par, ...keep, a: 25, b: 50 });
                else if (kind === 'ring') setPar({ ...par, ...keep, a: 18, b: 28 });
                else setPar({ ...par, ...keep, a: 18, b: 28, c: 150, d: -90 });
              }}>
                <option value="circle">Круг</option><option value="rect">Прямоугольник</option><option value="ring">Кольцо</option><option value="arc">Дуга</option>
              </select></label>
              {template === 'circle' && num('a', 'Диаметр, мм')}
              {template === 'rect' && <div className="row2">{num('a', 'Ширина')}{num('b', 'Высота')}</div>}
              {(template === 'ring' || template === 'arc') && <div className="row2">{num('a', 'R внутр.')}{num('b', 'R внеш.')}</div>}
              {template === 'arc' && <div className="row2">{num('c', 'Размах, °')}{num('d', 'Центр угла, °')}</div>}
              <div className="row2">{num('cx', 'cx, мм')}{num('cy', 'cy, мм')}</div>
              <label>Операция<select value={op} onChange={(x) => setOp(x.target.value as typeof op)}>
                <option value="replace">Заменить</option><option value="add">Добавить</option><option value="subtract">Вычесть</option>
              </select></label>
              <button onClick={applyTemplate}>Применить заготовку</button>
            </section>
            <section>
              <label>Поворот вокруг origin, °<input type="range" min="0" max="360" step="1" value={rotDeg} onChange={(x) => setRotDeg(+x.target.value)} /></label>
              <input type="number" min="0" max="360" step="1" value={rotDeg} onChange={(x) => setRotDeg(Math.max(0, Math.min(360, +x.target.value)))} />
            </section>
            <div className="maskactions">
              <button onClick={onClose}>Отмена</button>
              <button className="primary" disabled={!metrics.activeCount} onClick={apply}>Применить форму</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
