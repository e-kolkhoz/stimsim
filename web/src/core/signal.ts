import type { MontageSpec } from './types';

// Измерено по реальному hf-tRNS.wav прибора DIY tRNS.
export const HF_TRNS_P2P_OVER_PEAK = 1.921;
export const HF_TRNS_CREST_DEFAULT = 4.115;

export interface SignalMetrics {
  dc: number;
  acRms: number;
  acPeak: number;
  acP2p: number;
  scaleDc: number;
  scaleAc: { rms: number; peak: number; p2p: number };
}

export function signalMetrics(montage: MontageSpec): SignalMetrics {
  if (montage.mode === 'tdcs') {
    const sign = montage.polarity_swapped ? -1 : 1;
    const dc = sign * montage.current_mA;
    return { dc, acRms: 0, acPeak: 0, acP2p: 0, scaleDc: dc, scaleAc: { rms: 0, peak: 0, p2p: 0 } };
  }
  const k = montage.crest_factor || HF_TRNS_CREST_DEFAULT;
  let peak: number;
  if (montage.current_unit === 'peak') peak = montage.current_mA;
  else if (montage.current_unit === 'p2p') peak = montage.current_mA / HF_TRNS_P2P_OVER_PEAK;
  else peak = montage.current_mA * k;
  const rms = peak / k;
  const p2p = peak * HF_TRNS_P2P_OVER_PEAK;
  return {
    dc: 0,
    acRms: rms,
    acPeak: peak,
    acP2p: p2p,
    scaleDc: 0,
    scaleAc: { rms, peak, p2p },
  };
}

export function resultScale(montage: MontageSpec, component: 'dc_signed' | 'dc_abs' | 'ac' | 'ac_normal', acMetric: 'rms' | 'peak' | 'p2p'): number {
  const s = signalMetrics(montage);
  if (component === 'ac' || component === 'ac_normal') return s.scaleAc[acMetric];
  return Math.abs(s.scaleDc);
}
