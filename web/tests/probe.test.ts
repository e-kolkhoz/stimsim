import { describe, expect, it } from 'vitest';
import { defaultMontage } from '../src/core/montage';
import type { Landmark, ProbeInfo } from '../src/core/types';
import { formatProbeReadout, nearestScalpLandmarks, nearestTriangleVertex } from '../src/ui/probe';

function landmark(name: string, xyz: [number, number, number], system?: string, group?: string): Landmark {
  return { name, system, group, xyz, normal: [0, 0, 1] };
}

function probe(patch: Partial<ProbeInfo> = {}): ProbeInfo {
  return {
    point: [0, 0, 0],
    tissueId: 4,
    targetName: 'test',
    nearestLandmarks: [],
    eMag1mA: 0.2,
    jMag1mA: 0.05,
    eN1mA: -0.1,
    jN1mA: -0.03,
    ...patch,
  };
}

describe('probe helpers', () => {
  it('nearestTriangleVertex выбирает ближайшую вершину треугольника', () => {
    const verts = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]);
    expect(nearestTriangleVertex(verts, 0, 1, 2, [1, 8, 0])).toBe(2);
    expect(nearestTriangleVertex(verts, 0, 1, 2, [8, 1, 0])).toBe(1);
  });

  it('nearestScalpLandmarks исключает extracephalic, сортирует и добавляет 10-20', () => {
    const landmarks = [
      landmark('X', [1, 0, 0], '10-20', 'extracephalic'),
      landmark('A10', [12, 0, 0], '10-10'),
      landmark('B10', [10, 0, 0], '10-10'),
      landmark('C10', [11, 0, 0], '10-10'),
      landmark('Cz', [50, 0, 0], '10-20'),
      landmark('F3', [80, 0, 0], '10-20'),
    ];
    const out = nearestScalpLandmarks([0, 0, 0], landmarks);
    expect(out.map((x) => x.name)).toEqual(['B10', 'C10', 'A10', 'Cz']);
    expect(out.some((x) => x.name === 'X')).toBe(false);
  });
});

describe('formatProbeReadout', () => {
  it('tdcs масштабирует величины и инвертирует знак при polarity_swapped', () => {
    const m = { ...defaultMontage, mode: 'tdcs' as const, current_mA: 2, polarity_swapped: false };
    const r = formatProbeReadout(probe(), m, 'mA_cm2');
    if (r.mode !== 'tdcs') throw new Error('bad mode');
    expect(r.jAbs).toBeCloseTo(0.01);
    expect(r.eAbs).toBeCloseTo(0.4);
    expect(r.jSigned).toBeCloseTo(-0.006);
    expect(r.eSigned).toBeCloseTo(-0.2);

    const sw = formatProbeReadout(probe(), { ...m, polarity_swapped: true }, 'mA_cm2');
    if (sw.mode !== 'tdcs') throw new Error('bad mode');
    expect(sw.jSigned).toBeCloseTo(0.006);
    expect(sw.eSigned).toBeCloseTo(0.2);
    expect(sw.jAbs).toBeCloseTo(r.jAbs);
  });

  it('tdcs в А/м² не переводит единицы', () => {
    const r = formatProbeReadout(probe(), { ...defaultMontage, current_mA: 2 }, 'A_m2');
    if (r.mode !== 'tdcs') throw new Error('bad mode');
    expect(r.jAbs).toBeCloseTo(0.1);
    expect(r.jUnitLabel).toBe('А/м²');
  });

  it('hf_trns считает RMS и peak через crest factor', () => {
    const m = { ...defaultMontage, mode: 'hf_trns' as const, current_mA: 1, current_unit: 'peak' as const, crest_factor: 2 };
    const r = formatProbeReadout(probe(), m, 'A_m2');
    if (r.mode !== 'hf_trns') throw new Error('bad mode');
    expect(r.jPeak).toBeCloseTo(0.05);
    expect(r.jRms).toBeCloseTo(0.025);
    expect(r.ePeak).toBeCloseTo(0.2);
    expect(r.eRms).toBeCloseTo(0.1);
    expect(r.jRms).not.toBe(0);
    expect(r.eRms).not.toBe(0);
    expect(r.jNPeak).toBeCloseTo(0.03);
    expect(r.jNRms).toBeCloseTo(0.015);
    expect(r.eNPeak).toBeCloseTo(0.1);
    expect(r.eNRms).toBeCloseTo(0.05);
  });
});
