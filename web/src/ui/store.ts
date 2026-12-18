import { create } from 'zustand';
import { defaultMontage } from '../core/montage';
import type { DisplayState, MeshBundle, MontagePreset, MontageSpec, ProbeInfo, SolveStats } from '../core/types';
import { SolverClient } from '../solver/solverClient';

export interface ResultState {
  nodeValues?: Float32Array;
  surfaceEn?: Float32Array;
  cortexSamples?: Float32Array;
  roiSamples?: Record<string, Float32Array>;
  roiStatsE?: Float32Array;
  roiStatsJ?: Float32Array;
  stats?: SolveStats;
  electrodeFaces: [Uint32Array?, Uint32Array?];
  solvedKey?: string;
}

interface AppState {
  model?: MeshBundle;
  presets: MontagePreset[];
  presetId?: string;
  client?: SolverClient;
  solverVersion: string;
  skinSurface?: Uint32Array;
  gmSurface?: Uint32Array;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  montage: MontageSpec;
  display: DisplayState & { sliceFlip: boolean; jUnit: 'A_m2' | 'mA_cm2' };
  result: ResultState;
  probe?: ProbeInfo;
  status: string;
  busySince?: number;
  error?: string;
  autoSolve: boolean;
  planeData: Record<string, Float32Array>;
  roiVisible: Record<string, boolean>;
  cortexVisible: { left: boolean; right: boolean };
  roiTableOpen: boolean;
  targetRoi: string;
  hoveredRoiKey?: string;
  selectedRoiKey?: string;
  setMontage: (m: MontageSpec) => void;
  setDisplay: (d: Partial<AppState['display']>) => void;
  setSlice: (axis: 'x' | 'y' | 'z', v: Partial<{ enabled: boolean; offset: number }>) => void;
  set: (x: Partial<AppState>) => void;
}

function computeBBox(nodes?: Float32Array): AppState['bbox'] {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  if (nodes) {
    for (let i = 0; i < nodes.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], nodes[i + k]);
        max[k] = Math.max(max[k], nodes[i + k]);
      }
    }
  }
  return { min, max };
}

export const useStore = create<AppState>((set) => ({
  solverVersion: '0.1.0',
  bbox: { min: [-95, -95, -95], max: [95, 95, 95] },
  montage: defaultMontage,
  presets: [],
  presetId: undefined,
  display: {
    quantity: 'J',
    component: 'dc_abs',
    acMetric: 'rms',
    scaleMode: 'auto_p99',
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
    jUnit: 'mA_cm2',
  },
  result: { electrodeFaces: [undefined, undefined] },
  status: 'загрузка…',
  autoSolve: true,
  planeData: {},
  roiVisible: {},
  cortexVisible: { left: true, right: true },
  roiTableOpen: typeof window === 'undefined' || window.innerWidth > 960,
  targetRoi: 'dlpfc_L',
  setMontage: (montage) => set({ montage }),
  setDisplay: (d) => set((s) => ({ display: { ...s.display, ...d } })),
  setSlice: (axis, v) => set((s) => ({ display: { ...s.display, slices: { ...s.display.slices, [axis]: { ...s.display.slices[axis], ...v } } } })),
  set,
}));

export function updateBBox() {
  const s = useStore.getState();
  if (s.model) s.set({ bbox: computeBBox(s.model.nodes) });
}
