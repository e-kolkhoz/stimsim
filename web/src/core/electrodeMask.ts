import type { ElectrodeMask, ElectrodeSpec } from './types';

export const MASK_SIZE = 140;
export const MASK_STEP_MM = 1;

function assertBits(bits: Uint8Array, w: number, h: number) {
  if (bits.length !== w * h) throw new Error(`mask size ${bits.length} != ${w * h}`);
}

export function encodeMaskRle(bits: Uint8Array, w = MASK_SIZE, h = MASK_SIZE, stepMm = MASK_STEP_MM): ElectrodeMask {
  assertBits(bits, w, h);
  const runs: number[] = [];
  let bit = 0;
  let n = 0;
  for (const x of bits) {
    const b = x ? 1 : 0;
    if (b === bit) n++;
    else { runs.push(n); n = 1; bit = b; }
  }
  runs.push(n);
  return { w, h, step_mm: stepMm, rle: runs.join(',') };
}

export function decodeMaskRle(mask: ElectrodeMask): Uint8Array {
  const need = mask.w * mask.h;
  const out = new Uint8Array(need);
  let bit = 0, pos = 0;
  for (const token of mask.rle.split(',')) {
    if (!/^\d+$/.test(token)) throw new Error('битая RLE-маска');
    const run = Number(token);
    if (pos + run > need) throw new Error('RLE-маска длиннее w*h');
    if (bit) out.fill(1, pos, pos + run);
    pos += run;
    bit ^= 1;
  }
  if (pos !== need) throw new Error('RLE-маска короче w*h');
  return out;
}

function resampleBits(bits: Uint8Array, sw: number, sh: number, w: number, h: number): Uint8Array {
  if (sw === w && sh === h) return bits.slice();
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(sw - 1, Math.floor((x + 0.5) * sw / w));
    const sy = Math.min(sh - 1, Math.floor((y + 0.5) * sh / h));
    out[y * w + x] = bits[sy * sw + sx];
  }
  return out;
}

export function maskFromElectrodeSpec(spec: ElectrodeSpec, w = MASK_SIZE, h = MASK_SIZE, stepMm = MASK_STEP_MM): Uint8Array {
  if (spec.shape === 'custom') {
    if (!spec.mask) return new Uint8Array(w * h);
    return resampleBits(decodeMaskRle(spec.mask), spec.mask.w, spec.mask.h, w, h);
  }
  return spec.shape === 'circle'
    ? genCircle(spec.d_mm ?? 20, 0, 0, w, h, stepMm)
    : genRect(spec.w_mm ?? 50, spec.h_mm ?? 50, 0, 0, w, h, stepMm);
}

function coords(w: number, h: number, stepMm: number, ix: number, iy: number): [number, number] {
  return [-0.5 * w * stepMm + (ix + 0.5) * stepMm, -0.5 * h * stepMm + (iy + 0.5) * stepMm];
}

function generate(w: number, h: number, stepMm: number, pred: (x: number, y: number) => boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let iy = 0; iy < h; iy++) for (let ix = 0; ix < w; ix++) {
    const [x, y] = coords(w, h, stepMm, ix, iy);
    if (pred(x, y)) out[iy * w + ix] = 1;
  }
  return out;
}

export function genCircle(dMm: number, cxMm = 0, cyMm = 0, w = MASK_SIZE, h = MASK_SIZE, stepMm = MASK_STEP_MM): Uint8Array {
  const r = dMm / 2;
  return generate(w, h, stepMm, (x, y) => (x - cxMm) ** 2 + (y - cyMm) ** 2 <= r * r);
}

export function genRect(wMm: number, hMm: number, cxMm = 0, cyMm = 0, w = MASK_SIZE, h = MASK_SIZE, stepMm = MASK_STEP_MM): Uint8Array {
  return generate(w, h, stepMm, (x, y) => Math.abs(x - cxMm) <= wMm / 2 && Math.abs(y - cyMm) <= hMm / 2);
}

export function genRing(rInMm: number, rOutMm: number, cxMm = 0, cyMm = 0, w = MASK_SIZE, h = MASK_SIZE, stepMm = MASK_STEP_MM): Uint8Array {
  return generate(w, h, stepMm, (x, y) => {
    const r = Math.hypot(x - cxMm, y - cyMm);
    return r >= rInMm && r <= rOutMm;
  });
}

function normAngle(x: number) {
  while (x > 180) x -= 360;
  while (x <= -180) x += 360;
  return x;
}

export function genArc(rInMm: number, rOutMm: number, spanDeg: number, centerAngleDeg: number, cxMm = 0, cyMm = 0, w = MASK_SIZE, h = MASK_SIZE, stepMm = MASK_STEP_MM): Uint8Array {
  return generate(w, h, stepMm, (x, y) => {
    const xx = x - cxMm, yy = y - cyMm;
    const r = Math.hypot(xx, yy);
    if (r < rInMm || r > rOutMm) return false;
    const a = Math.atan2(yy, xx) * 180 / Math.PI;
    return Math.abs(normAngle(a - centerAngleDeg)) <= spanDeg / 2;
  });
}

function distSegment(x: number, y: number, x0: number, y0: number, x1: number, y1: number) {
  const dx = x1 - x0, dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / l2)) : 0;
  return Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
}

export function rotateMaskBits(bits: Uint8Array, w: number, h: number, angleDeg: number): Uint8Array {
  assertBits(bits, w, h);
  const out = new Uint8Array(w * h);
  const a = angleDeg * Math.PI / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - cx, dy = y - cy;
    // Положительный угол поворачивает +X к +Y; источник получаем обратным поворотом.
    const sx = c * dx + s * dy;
    const sy = -s * dx + c * dy;
    const ix = Math.round(sx + cx), iy = Math.round(sy + cy);
    if (ix >= 0 && ix < w && iy >= 0 && iy < h) out[y * w + x] = bits[iy * w + ix];
  }
  return out;
}

export function shiftMaskBits(bits: Uint8Array, w: number, h: number, dxCells: number, dyCells: number): Uint8Array {
  assertBits(bits, w, h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = x - dxCells, sy = y - dyCells;
    if (sx >= 0 && sx < w && sy >= 0 && sy < h) out[y * w + x] = bits[sy * w + sx];
  }
  return out;
}

export function centerMaskBits(bits: Uint8Array, w: number, h: number): Uint8Array {
  const m = maskMetrics(bits, w, h, 1);
  if (!m.activeCount) return bits.slice();
  return shiftMaskBits(bits, w, h, -Math.round(m.centroidX), -Math.round(m.centroidY));
}

export function applyMaskOp(base: Uint8Array, shape: Uint8Array, op: 'replace' | 'add' | 'subtract'): Uint8Array {
  if (base.length !== shape.length) throw new Error('mask size mismatch');
  const out = base.slice();
  if (op === 'replace') return shape.slice();
  for (let i = 0; i < out.length; i++) {
    if (op === 'add') out[i] = out[i] || shape[i] ? 1 : 0;
    else if (shape[i]) out[i] = 0;
  }
  return out;
}

export function paintStroke(bits: Uint8Array, w: number, h: number, stepMm: number, x0Mm: number, y0Mm: number, x1Mm: number, y1Mm: number, radiusMm: number, value: 0 | 1, mirrorX = false): void {
  assertBits(bits, w, h);
  const paintOne = (mx: number) => {
    const xa = mx * x0Mm, xb = mx * x1Mm;
    for (let iy = 0; iy < h; iy++) for (let ix = 0; ix < w; ix++) {
      const [x, y] = coords(w, h, stepMm, ix, iy);
      if (distSegment(x, y, xa, y0Mm, xb, y1Mm) <= radiusMm) bits[iy * w + ix] = value;
    }
  };
  paintOne(1);
  if (mirrorX) paintOne(-1);
}

export function maskMetrics(bits: Uint8Array, w: number, h: number, stepMm: number) {
  assertBits(bits, w, h);
  let activeCount = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, sx = 0, sy = 0;
  for (let iy = 0; iy < h; iy++) for (let ix = 0; ix < w; ix++) {
    if (!bits[iy * w + ix]) continue;
    const [x, y] = coords(w, h, stepMm, ix, iy);
    activeCount++;
    minX = Math.min(minX, x - stepMm / 2); maxX = Math.max(maxX, x + stepMm / 2);
    minY = Math.min(minY, y - stepMm / 2); maxY = Math.max(maxY, y + stepMm / 2);
    sx += x; sy += y;
  }
  if (!activeCount) return { activeCount: 0, areaMm2: 0, widthMm: 0, heightMm: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, centroidX: 0, centroidY: 0 };
  return { activeCount, areaMm2: activeCount * stepMm * stepMm, widthMm: maxX - minX, heightMm: maxY - minY, minX, maxX, minY, maxY, centroidX: sx / activeCount, centroidY: sy / activeCount };
}

export function countMaskOverlap(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] && b[i]) n++;
  return n;
}

export function detectElectrodeFaceOverlap(pairs0: Float64Array, pairs1: Float64Array): { hardOverlapFaces: number; touchFaces: number; maxWeightSum: number } {
  const w0 = new Map<number, number>();
  for (let i = 0; i + 1 < pairs0.length; i += 2) w0.set(Math.round(pairs0[i]), pairs0[i + 1]);
  let hardOverlapFaces = 0, touchFaces = 0, maxWeightSum = 0;
  for (let i = 0; i + 1 < pairs1.length; i += 2) {
    const f = Math.round(pairs1[i]);
    const a = w0.get(f);
    if (a === undefined || a <= 0 || pairs1[i + 1] <= 0) continue;
    const sum = a + pairs1[i + 1];
    maxWeightSum = Math.max(maxWeightSum, sum);
    if (sum > 1.001) hardOverlapFaces++;
    else touchFaces++;
  }
  return { hardOverlapFaces, touchFaces, maxWeightSum };
}
