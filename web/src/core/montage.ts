import type { MontageSpec } from './types';

export const CONTACT_Z: Record<'sponge' | 'gel', number> = {
  sponge: 0.003,
  gel: 0.03,
};

export const defaultMontage: MontageSpec = {
  electrodes: [
    { landmark: 'N', shape: 'circle', d_mm: 20, rot_deg: 0, contact: 'sponge' },
    { landmark: 'S', shape: 'circle', d_mm: 20, rot_deg: 0, contact: 'sponge' },
  ],
  mode: 'tdcs',
  current_mA: 1,
  current_unit: 'peak',
  crest_factor: 4.115,
  polarity_swapped: false,
};
