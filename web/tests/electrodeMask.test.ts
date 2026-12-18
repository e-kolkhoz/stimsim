import { describe, expect, it } from 'vitest';
import {
  MASK_SIZE,
  applyMaskOp,
  centerMaskBits,
  countMaskOverlap,
  decodeMaskRle,
  detectElectrodeFaceOverlap,
  encodeMaskRle,
  genArc,
  genCircle,
  genRect,
  genRing,
  maskMetrics,
  paintStroke,
  rotateMaskBits,
  shiftMaskBits,
} from '../src/core/electrodeMask';
import { encodeShare, decodeShare } from '../src/core/share';
import { defaultMontage } from '../src/core/montage';

const W = MASK_SIZE;

describe('electrodeMask', () => {
  it('RLE round-trip совместим с форматом серий 0/1', () => {
    const bits = genRing(15, 25);
    const mask = encodeMaskRle(bits);
    expect(mask.w).toBe(W);
    expect(mask.step_mm).toBe(1);
    expect(Array.from(decodeMaskRle(mask))).toEqual(Array.from(bits));
    expect(mask.rle.split(',').every((x) => /^\d+$/.test(x))).toBe(true);
  });

  it('генераторы circle/rect/ring/arc дают ожидаемые области и положение', () => {
    expect(maskMetrics(genCircle(20), W, W, 1).areaMm2).toBeGreaterThan(280);
    expect(maskMetrics(genCircle(20), W, W, 1).areaMm2).toBeLessThan(340);
    const rect = maskMetrics(genRect(20, 40), W, W, 1);
    expect(rect.widthMm).toBeCloseTo(20, 0);
    expect(rect.heightMm).toBeCloseTo(40, 0);
    const ring = genRing(15, 25);
    const rm = maskMetrics(ring, W, W, 1);
    expect(rm.areaMm2).toBeGreaterThan(1100);
    expect(rm.areaMm2).toBeLessThan(1400);
    const arc = genArc(20, 30, 90, -90);
    const am = maskMetrics(arc, W, W, 1);
    expect(am.centroidY).toBeLessThan(-8);
    expect(Math.abs(am.centroidX)).toBeLessThan(3);
  });

  it('paintStroke рисует непрерывный штрих и mirrorX зеркалит его', () => {
    const bits = new Uint8Array(W * W);
    paintStroke(bits, W, W, 1, 10, -20, 30, 20, 2, 1, true);
    const a = maskMetrics(bits, W, W, 1);
    expect(a.activeCount).toBeGreaterThan(150);
    expect(Math.abs(a.centroidX)).toBeLessThan(1);
    const only = new Uint8Array(W * W);
    paintStroke(only, W, W, 1, 10, -20, 30, 20, 2, 1, false);
    expect(maskMetrics(only, W, W, 1).centroidX).toBeGreaterThan(15);
  });


  it('centerMaskBits возвращает смещённую фигуру к origin', () => {
    const shifted = genCircle(12, 15, -12);
    const before = maskMetrics(shifted, W, W, 1);
    expect(before.centroidX).toBeGreaterThan(10);
    expect(before.centroidY).toBeLessThan(-8);
    const centered = centerMaskBits(shifted, W, W);
    const after = maskMetrics(centered, W, W, 1);
    expect(Math.abs(after.centroidX)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.centroidY)).toBeLessThanOrEqual(1);
    expect(after.activeCount).toBe(before.activeCount);
  });

  it('shiftMaskBits сдвигает маску относительно origin', () => {
    const bits = genCircle(10);
    const shifted = shiftMaskBits(bits, W, W, 10, -5);
    const m = maskMetrics(shifted, W, W, 1);
    expect(m.centroidX).toBeCloseTo(10, 0);
    expect(m.centroidY).toBeCloseTo(-5, 0);
  });

  it('rotateMaskBits поворачивает +X к +Y для положительного угла', () => {
    const bits = new Uint8Array(W * W);
    paintStroke(bits, W, W, 1, 10, 0, 25, 0, 3, 1, false);
    expect(maskMetrics(bits, W, W, 1).centroidX).toBeGreaterThan(10);
    const rot = rotateMaskBits(bits, W, W, 90);
    const m = maskMetrics(rot, W, W, 1);
    expect(m.centroidY).toBeGreaterThan(10);
    expect(Math.abs(m.centroidX)).toBeLessThan(2);
    const rot180 = rotateMaskBits(bits, W, W, 180);
    expect(maskMetrics(rot180, W, W, 1).centroidX).toBeLessThan(-10);
  });

  it('applyMaskOp и countMaskOverlap работают поклеточно', () => {
    const a = genCircle(20);
    const b = genCircle(20, 5, 0);
    expect(countMaskOverlap(a, b)).toBeGreaterThan(100);
    const added = applyMaskOp(a, b, 'add');
    expect(maskMetrics(added, W, W, 1).activeCount).toBeGreaterThan(maskMetrics(a, W, W, 1).activeCount);
    const sub = applyMaskOp(a, b, 'subtract');
    expect(maskMetrics(sub, W, W, 1).activeCount).toBeLessThan(maskMetrics(a, W, W, 1).activeCount);
    expect(applyMaskOp(a, b, 'replace')).toEqual(b);
  });

  it('detectElectrodeFaceOverlap различает жёсткое перекрытие и касание весов', () => {
    const a = new Float64Array([1, 0.8, 2, 0.4]);
    const b = new Float64Array([1, 0.4, 2, 0.5, 3, 1]);
    const overlap = detectElectrodeFaceOverlap(a, b);
    expect(overlap.hardOverlapFaces).toBe(1);
    expect(overlap.touchFaces).toBe(1);
    expect(overlap.maxWeightSum).toBeCloseTo(1.2);
  });

  it('encodeShare/decodeShare сохраняет custom-маску', () => {
    const montage = structuredClone(defaultMontage);
    montage.electrodes[0] = { ...montage.electrodes[0], shape: 'custom', mask: encodeMaskRle(genRing(18, 28)), rot_deg: 37 };
    const display = { quantity: 'J', component: 'dc_abs', acMetric: 'rms', scaleMode: 'auto_p99', scaleMax: 1, cortexOpacity: 1, skinOpacity: 0.18, smoothCortex: false, slices: { x: { enabled: false, offset: 0 }, y: { enabled: false, offset: 0 }, z: { enabled: false, offset: 0 } } } as const;
    const decoded = decodeShare(encodeShare(montage, display));
    expect(decoded?.montage.electrodes[0].shape).toBe('custom');
    expect(decoded?.montage.electrodes[0].mask).toEqual(montage.electrodes[0].mask);
    expect(decoded?.montage.electrodes[0].rot_deg).toBe(37);
  });
});
