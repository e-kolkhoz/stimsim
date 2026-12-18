import { signalMetrics } from '../core/signal';
import type { DisplayState, MontageSpec } from '../core/types';
import { normalizedPositive, normalizedSigned, percentile } from './colormaps';

type Display = DisplayState & { jUnit: 'A_m2' | 'mA_cm2' };

export function nodeScalarValues(
  nodeValues: Float32Array | undefined,
  surfaceEn: Float32Array | undefined,
  nNodes: number,
  montage: MontageSpec,
  display: Display,
  gmSigma = 0.33,
): Float32Array {
  const out = new Float32Array(nNodes).fill(NaN);
  if (!nodeValues) return out;
  const sig = signalMetrics(montage);
  const jconv = display.quantity === 'J' && display.jUnit === 'mA_cm2' ? 0.1 : 1;
  const qidx = display.quantity === 'E' ? 0 : 1;
  if (display.component === 'dc_signed') {
    if (!surfaceEn) return out;
    for (let i = 0; i < nNodes; i++) {
      const en = surfaceEn[i];
      if (Number.isFinite(en)) {
        const base = display.quantity === 'E' ? en : en * gmSigma;
        out[i] = base * sig.scaleDc * jconv;
      }
    }
    return out;
  }
  if (display.component === 'ac_normal') {
    if (!surfaceEn) return out;
    const scaleN = sig.scaleAc[display.acMetric];
    for (let i = 0; i < nNodes; i++) {
      const en = surfaceEn[i];
      if (Number.isFinite(en)) {
        const base = display.quantity === 'E' ? en : en * gmSigma;
        out[i] = Math.abs(base) * scaleN * jconv;
      }
    }
    return out;
  }
  const scale = display.component === 'ac' ? sig.scaleAc[display.acMetric] : Math.abs(sig.scaleDc);
  for (let i = 0; i < nNodes; i++) {
    const v = nodeValues[i * 3 + qidx];
    if (Number.isFinite(v) && (!surfaceEn || Number.isFinite(surfaceEn[i]))) out[i] = v * scale * jconv;
  }
  return out;
}

export function sampleScalars(
  samples: Float32Array,
  stride: 4 | 5,
  montage: MontageSpec,
  display: Display,
  tissues: readonly { id: number; sigma: number }[],
  forceSigma?: number,
): Float32Array {
  const m = signalMetrics(montage);
  const out = new Float32Array(samples.length / stride);
  const jconv = display.quantity === 'J' && display.jUnit === 'mA_cm2' ? 0.1 : 1;
  for (let i = 0; i < out.length; i++) {
    const e = samples[i * stride + 2];
    const j = samples[i * stride + 3];
    const en = stride === 5 ? samples[i * stride + 4] : Math.abs(e);
    let v: number;
    if (display.component === 'dc_signed' || display.component === 'ac_normal') {
      if (display.quantity === 'E') v = en;
      else {
        const tissue = Math.round(samples[i * stride]);
        const sigma = forceSigma ?? tissues.find((t) => t.id === tissue)?.sigma ?? 1;
        v = en * sigma;
      }
      if (display.component === 'ac_normal') v = Math.abs(v);
    } else if (display.quantity === 'E') v = e;
    else v = forceSigma !== undefined ? e * forceSigma : j;
    const scale = display.component === 'ac' || display.component === 'ac_normal' ? m.scaleAc[display.acMetric] : display.component === 'dc_signed' ? m.scaleDc : Math.abs(m.scaleDc);
    out[i] = v * scale * jconv;
  }
  return out;
}

export function displayScale(values: Float32Array, display: Display): number {
  if (display.scaleMode === 'manual') return Math.max(display.scaleMax, 1e-12);
  const abs = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) abs[i] = Math.abs(values[i]);
  return Math.max(percentile(abs, display.component === 'dc_signed' ? 0.995 : 0.99), 1e-12);
}

export function sceneScale(
  r: { cortexSamples?: Float32Array; nodeValues?: Float32Array; surfaceEn?: Float32Array },
  nNodes: number,
  montage: MontageSpec,
  display: Display,
  tissues: readonly { id: number; sigma: number; role?: string }[],
): number | undefined {
  if (r.cortexSamples) return displayScale(sampleScalars(r.cortexSamples, 5, montage, display, tissues), display);
  if (r.nodeValues && nNodes) {
    const gmSigma = tissues.find((t) => t.role === 'gm')?.sigma ?? 0.33;
    return displayScale(nodeScalarValues(r.nodeValues, r.surfaceEn, nNodes, montage, display, gmSigma), display);
  }
  return undefined;
}

export function surfaceColorCoord(v: number, scale: number, component: Display['component'], hasNormal: boolean): number {
  if (component === 'dc_signed') return hasNormal ? normalizedSigned(v, scale) : 0.5;
  if (component === 'ac_normal') return hasNormal ? normalizedPositive(Math.abs(v), scale) : 0;
  return normalizedPositive(Math.abs(v), scale);
}

export function colorMapFor(component: Display['component']): 'diverging' | 'sequential' | 'warm' {
  if (component === 'dc_signed') return 'diverging';
  if (component === 'dc_abs') return 'sequential';
  return 'warm';
}

export function highlightColorsFor(component: Display['component']): { color: string; emissive: string; marker: string } {
  if (component === 'dc_signed') return { color: '#ffe066', emissive: '#ffb703', marker: '#f4e04d' };
  if (component === 'dc_abs') return { color: '#f5a3ff', emissive: '#e879f9', marker: '#f472ff' };
  return { color: '#7dd3fc', emissive: '#38bdf8', marker: '#38bdf8' };
}

export function unitLabel(display: Display): string {
  if (display.quantity === 'E') return 'В/м';
  return display.jUnit === 'mA_cm2' ? 'мА/см²' : 'А/м²';
}
