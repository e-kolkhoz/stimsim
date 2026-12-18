import { signalMetrics } from '../core/signal';
import type { Landmark, MontageSpec, NearestLandmark, ProbeInfo } from '../core/types';

export type ProbeTarget =
  | { kind: 'cortex'; hemisphere: 'L' | 'R'; vertexIndex: number }
  | { kind: 'roi'; roiKey: string; vertexIndex: number }
  | { kind: 'slice' };

export function nearestTriangleVertex(verts: Float32Array, a: number, b: number, c: number, p: [number, number, number]): number {
  let best = a;
  let bestD = Infinity;
  for (const vi of [a, b, c]) {
    const d = (verts[vi * 3] - p[0]) ** 2 + (verts[vi * 3 + 1] - p[1]) ** 2 + (verts[vi * 3 + 2] - p[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = vi;
    }
  }
  return best;
}

export function nearestScalpLandmarks(point: [number, number, number], landmarks: readonly Landmark[], count = 3): NearestLandmark[] {
  const dist = (l: Landmark) => Math.hypot(l.xyz[0] - point[0], l.xyz[1] - point[1], l.xyz[2] - point[2]);
  const scalp = landmarks.filter((l) => l.group !== 'extracephalic');
  const nearest = scalp
    .slice()
    .sort((a, b) => dist(a) - dist(b))
    .slice(0, count)
    .map((l) => ({ name: l.name, system: l.system, distMm: dist(l) }));
  if (!nearest.some((l) => l.system === '10-20')) {
    const best1020 = scalp
      .filter((l) => l.system === '10-20')
      .sort((a, b) => dist(a) - dist(b))[0];
    if (best1020) nearest.push({ name: best1020.name, system: best1020.system, distMm: dist(best1020) });
  }
  return nearest;
}

type ProbeReadout =
  | { mode: 'tdcs'; jUnitLabel: string; jAbs: number; eAbs: number; jSigned?: number; eSigned?: number }
  | { mode: 'hf_trns'; jUnitLabel: string; jRms: number; jPeak: number; eRms: number; ePeak: number; jNRms?: number; jNPeak?: number; eNRms?: number; eNPeak?: number };

export function formatProbeReadout(probe: ProbeInfo, montage: MontageSpec, jUnit: 'A_m2' | 'mA_cm2'): ProbeReadout {
  const sig = signalMetrics(montage);
  const jConv = jUnit === 'mA_cm2' ? 0.1 : 1;
  const jUnitLabel = jUnit === 'mA_cm2' ? 'мА/см²' : 'А/м²';
  if (montage.mode === 'tdcs') {
    const dc = sig.scaleDc;
    const abs = Math.abs(dc);
    return {
      mode: 'tdcs' as const,
      jUnitLabel,
      jAbs: probe.jMag1mA * abs * jConv,
      eAbs: probe.eMag1mA * abs,
      jSigned: probe.jN1mA !== undefined ? probe.jN1mA * dc * jConv : undefined,
      eSigned: probe.eN1mA !== undefined ? probe.eN1mA * dc : undefined,
    };
  }
  return {
    mode: 'hf_trns' as const,
    jUnitLabel,
    jRms: probe.jMag1mA * sig.scaleAc.rms * jConv,
    jPeak: probe.jMag1mA * sig.scaleAc.peak * jConv,
    eRms: probe.eMag1mA * sig.scaleAc.rms,
    ePeak: probe.eMag1mA * sig.scaleAc.peak,
    jNRms: probe.jN1mA !== undefined ? Math.abs(probe.jN1mA) * sig.scaleAc.rms * jConv : undefined,
    jNPeak: probe.jN1mA !== undefined ? Math.abs(probe.jN1mA) * sig.scaleAc.peak * jConv : undefined,
    eNRms: probe.eN1mA !== undefined ? Math.abs(probe.eN1mA) * sig.scaleAc.rms : undefined,
    eNPeak: probe.eN1mA !== undefined ? Math.abs(probe.eN1mA) * sig.scaleAc.peak : undefined,
  };
}
