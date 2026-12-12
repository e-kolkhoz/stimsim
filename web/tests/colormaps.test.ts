import { describe, expect, it } from 'vitest';
import { LUTS, lutColor, normalizedPositive, normalizedSigned, percentile } from '../src/viz/colormaps';

describe('colormaps', () => {
  it('LUT имеют 256 элементов и корректные границы', () => {
    for (const lut of Object.values(LUTS)) expect(lut.length).toBe(256 * 3);
    expect(lutColor('diverging', -1)).toEqual(lutColor('diverging', 0));
    expect(lutColor('diverging', 2)).toEqual(lutColor('diverging', 1));
  });
  it('нормализация', () => {
    expect(normalizedSigned(0, 1)).toBeCloseTo(0.5);
    expect(normalizedSigned(2, 1)).toBe(1);
    expect(normalizedPositive(-1, 1)).toBe(0);
    expect(normalizedPositive(2, 1)).toBe(1);
  });
  it('percentile игнорирует NaN', () => {
    expect(percentile(new Float32Array([0, 1, NaN, 2]), 0.99)).toBeCloseTo(2);
  });
});
