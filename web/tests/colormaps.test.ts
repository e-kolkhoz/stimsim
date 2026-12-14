import { describe, expect, it } from 'vitest';
import { LUTS, lutColor, normalizedPositive, normalizedSigned, percentile } from '../src/viz/colormaps';

describe('colormaps', () => {
  it('LUT имеют 256 элементов и корректные границы', () => {
    for (const lut of Object.values(LUTS)) expect(lut.length).toBe(256 * 3);
    expect(lutColor('diverging', -1)).toEqual(lutColor('diverging', 0));
    expect(lutColor('diverging', 2)).toEqual(lutColor('diverging', 1));
  });
  it('sequential — Turbo от синего к красному, diverging — с серой серединой', () => {
    const seq = LUTS.sequential;
    expect(seq[2]).toBeGreaterThan(seq[0]);
    expect(seq[255 * 3]).toBeGreaterThan(seq[255 * 3 + 2]);
    const div = LUTS.diverging;
    const r = div[128 * 3], g = div[128 * 3 + 1], b = div[128 * 3 + 2];
    expect(Math.abs(r - g)).toBeLessThan(15);
    expect(Math.abs(g - b)).toBeLessThan(15);
    expect(r).toBeGreaterThan(150);
  });
  it('нормализация', () => {
    expect(normalizedSigned(0, 1)).toBeCloseTo(0.5);
    expect(normalizedSigned(2, 1)).toBe(1);
    expect(normalizedPositive(-1, 1)).toBe(0);
    expect(normalizedPositive(2, 1)).toBe(1);
  });
  it('mono — серая шкала от тёмного к светлому', () => {
    const a = lutColor('mono', 0);
    const b = lutColor('mono', 1);
    for (let k = 0; k < 3; k++) expect(a[k]).toBeLessThan(b[k]);
    const m = lutColor('mono', 0.5);
    expect(Math.abs(m[0] - m[1])).toBeLessThan(0.03);
    expect(Math.abs(m[1] - m[2])).toBeLessThan(0.03);
  });
  it('percentile игнорирует NaN', () => {
    expect(percentile(new Float32Array([0, 1, NaN, 2]), 0.99)).toBeCloseTo(2);
  });
});
