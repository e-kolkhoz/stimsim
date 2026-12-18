import { describe, expect, it } from 'vitest';
import { lutColor } from '../src/viz/colormaps';
import { defaultMontage } from '../src/core/montage';
import { colorMapFor, displayScale, highlightColorsFor, nodeScalarValues, sampleScalars, sceneScale, surfaceColorCoord } from '../src/viz/valueMapping';

describe('surfaceColorCoord', () => {
  it('dc_signed без нормали всегда нейтральный', () => {
    expect(surfaceColorCoord(0, 1, 'dc_signed', false)).toBe(0.5);
    expect(surfaceColorCoord(5, 1, 'dc_signed', false)).toBe(0.5);
    expect(surfaceColorCoord(-5, 1, 'dc_signed', false)).toBe(0.5);
    expect(lutColor('diverging', surfaceColorCoord(0, 1, 'dc_signed', false))).toEqual(lutColor('diverging', 0.5));
  });
  it('dc_signed с нормалью сохраняет знак', () => {
    expect(surfaceColorCoord(-1, 1, 'dc_signed', true)).toBe(0);
    expect(surfaceColorCoord(1, 1, 'dc_signed', true)).toBe(1);
    expect(surfaceColorCoord(0, 1, 'dc_signed', true)).toBeCloseTo(0.5);
  });
  it('dc_abs и ac используют модуль', () => {
    expect(surfaceColorCoord(-0.5, 1, 'dc_abs', false)).toBeCloseTo(0.5);
    expect(surfaceColorCoord(0, 1, 'dc_abs', false)).toBe(0);
    expect(surfaceColorCoord(2, 1, 'ac', true)).toBe(1);
  });
});

describe('sceneScale', () => {
  const display = {
    quantity: 'E' as const,
    component: 'dc_abs' as const,
    acMetric: 'rms' as const,
    scaleMode: 'auto_p99' as const,
    scaleMax: 1,
    cortexOpacity: 1,
    skinOpacity: 0.18,
    smoothCortex: false,
    slices: {
      x: { enabled: false, offset: 0 },
      y: { enabled: false, offset: 0 },
      z: { enabled: false, offset: 0 },
    },
    sliceFlip: false,
    jUnit: 'A_m2' as const,
  };
  const tissues = [{ id: 4, sigma: 0.275, role: 'gm' }];

  it('использует cortexSamples в приоритете', () => {
    const cortexSamples = new Float32Array([
      4, 0, 2, 0.5, 1,
      4, 0, 4, 1, -1,
    ]);
    const expected = displayScale(sampleScalars(cortexSamples, 5, defaultMontage, display, tissues), display);
    expect(sceneScale({ cortexSamples }, 2, defaultMontage, display, tissues)).toBeCloseTo(expected);
  });

  it('без cortexSamples использует nodeValues', () => {
    const nodeValues = new Float32Array([2, 0.5, 0, 4, 1, 0]);
    const expected = displayScale(nodeScalarValues(nodeValues, undefined, 2, defaultMontage, display, 0.275), display);
    expect(sceneScale({ nodeValues }, 2, defaultMontage, display, tissues)).toBeCloseTo(expected);
  });

  it('без данных возвращает undefined', () => {
    expect(sceneScale({}, 0, defaultMontage, display, tissues)).toBeUndefined();
  });
});


describe('ac_normal mapping', () => {
  const display = {
    quantity: 'E' as const, component: 'ac_normal' as const, acMetric: 'rms' as const,
    scaleMode: 'auto_p99' as const, scaleMax: 1, cortexOpacity: 1, skinOpacity: 0.18, smoothCortex: false,
    slices: { x: { enabled: false, offset: 0 }, y: { enabled: false, offset: 0 }, z: { enabled: false, offset: 0 } },
    jUnit: 'A_m2' as const,
  };
  it('sampleScalars берёт модуль нормальной компоненты', () => {
    const samples = new Float32Array([4, 0, 2, 1, -0.5]);
    const m = { ...defaultMontage, mode: 'hf_trns' as const, current_unit: 'peak' as const, current_mA: 2, crest_factor: 2 };
    expect(sampleScalars(samples, 5, m, display, [{ id: 4, sigma: 0.3 }])[0]).toBeCloseTo(0.5);
  });
  it('surfaceColorCoord требует нормаль и использует модуль', () => {
    expect(surfaceColorCoord(-1, 1, 'ac_normal', true)).toBe(1);
    expect(surfaceColorCoord(-1, 1, 'ac_normal', false)).toBe(0);
    expect(colorMapFor('ac_normal')).toBe('warm');
  });
  it('nodeScalarValues без surfaceEn возвращает NaN', () => {
    const out = nodeScalarValues(new Float32Array([1, 0, 0]), undefined, 1, defaultMontage, display, 0.3);
    expect(Number.isFinite(out[0])).toBe(false);
  });
});

describe('highlightColorsFor', () => {
  it('даёт контрастные цвета для трёх палитр', () => {
    expect(highlightColorsFor('dc_signed')).toEqual({ color: '#ffe066', emissive: '#ffb703', marker: '#f4e04d' });
    expect(highlightColorsFor('dc_abs')).toEqual({ color: '#f5a3ff', emissive: '#e879f9', marker: '#f472ff' });
    expect(highlightColorsFor('ac')).toEqual({ color: '#7dd3fc', emissive: '#38bdf8', marker: '#38bdf8' });
    expect(highlightColorsFor('ac_normal')).toEqual(highlightColorsFor('ac'));
    expect(highlightColorsFor('dc_signed').color).not.toBe(highlightColorsFor('dc_abs').color);
    expect(highlightColorsFor('dc_abs').color).not.toBe(highlightColorsFor('ac').color);
  });
});
