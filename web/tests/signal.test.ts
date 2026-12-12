import { describe, expect, it } from 'vitest';
import { HF_TRNS_P2P_OVER_PEAK, signalMetrics } from '../src/core/signal';
import type { MontageSpec } from '../src/core/types';

const base: MontageSpec = {
  electrodes: [
    { landmark: 'N', shape: 'circle', d_mm: 20, rot_deg: 0, contact: 'sponge' },
    { landmark: 'S', shape: 'circle', d_mm: 20, rot_deg: 0, contact: 'sponge' },
  ],
  mode: 'tdcs', current_mA: 1, current_unit: 'peak', crest_factor: 4.115, polarity_swapped: false,
};

describe('signalMetrics', () => {
  it('tDCS и инверсия полярности', () => {
    expect(signalMetrics(base).scaleDc).toBe(1);
    expect(signalMetrics({ ...base, polarity_swapped: true }).scaleDc).toBe(-1);
    expect(signalMetrics(base).scaleAc.peak).toBe(0);
  });
  it('hf-tRNS peak/rms/p2p согласованы', () => {
    const m = { ...base, mode: 'hf_trns' as const, current_unit: 'peak' as const, current_mA: 2 };
    const s = signalMetrics(m);
    expect(s.acPeak).toBeCloseTo(2);
    expect(s.acRms).toBeCloseTo(2 / 4.115);
    expect(s.acP2p).toBeCloseTo(2 * HF_TRNS_P2P_OVER_PEAK);
    const fromP2p = signalMetrics({ ...m, current_unit: 'p2p', current_mA: s.acP2p });
    expect(fromP2p.acPeak).toBeCloseTo(2);
    const fromRms = signalMetrics({ ...m, current_unit: 'rms', current_mA: s.acRms });
    expect(fromRms.acPeak).toBeCloseTo(2);
  });
});
