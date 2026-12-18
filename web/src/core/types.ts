export interface Tissue {
  id: number;
  name: string;
  name_ru: string;
  sigma: number;
  color: string;
  role: 'skin' | 'skull' | 'csf' | 'gm' | 'wm' | 'other';
}

export interface Landmark {
  name: string;
  name_ru?: string;
  system?: string;
  group?: string;
  xyz: [number, number, number];
  normal: [number, number, number];
}

export interface ModelManifest {
  model_version: string;
  name: string;
  source: string;
  license: string;
  mesh: string;
  sha256: string;
  n_nodes: number;
  n_tets: number;
  tissues: Tissue[];
  landmarks: Landmark[];
  rois: { id:number; key:string; name_ru:string; name_en?:string; group:string; source:string; hemisphere:string; color:string }[];
}


export interface MontagePreset {
  id: string;
  name_ru: string;
  note_ru?: string;
  montage: MontageSpec;
}

export interface MeshBundle {
  manifest: ModelManifest;
  nodes: Float32Array;
  tets: Uint32Array;
  tetTissue: Uint8Array;
  tissueSigma: Float32Array;
  tetRoi?: Uint16Array;
  cortexVerts?: Float32Array;
  cortexVertsRaw?: Float32Array;
  cortexTris?: Uint32Array;
  cortexNormals?: Float32Array;
  cortexRoi?: Uint16Array;
  tetFunctional?: Uint16Array;
  cortexFunctional?: Uint16Array;
  cortexLeft?: Uint8Array;
  roiSurfaces: Record<string, { verts: Float32Array; tris: Uint32Array; normals?: Float32Array }>;
}

export type ElectrodeShape = 'circle' | 'rect' | 'custom';
export interface ElectrodeMask { w: number; h: number; step_mm: number; rle: string; }

export type ContactType = 'sponge' | 'gel';

export interface ElectrodeSpec {
  landmark: string;
  shape: ElectrodeShape;
  d_mm?: number;
  w_mm?: number;
  h_mm?: number;
  rot_deg: number;
  contact: ContactType;
  mask?: ElectrodeMask;
}

export interface MontageSpec {
  electrodes: [ElectrodeSpec, ElectrodeSpec];
  mode: 'tdcs' | 'hf_trns';
  current_mA: number;
  current_unit: 'peak' | 'p2p' | 'rms';
  crest_factor: number;
  polarity_swapped: boolean;
}

export interface DisplayState {
  quantity: 'J' | 'E';
  component: 'dc_signed' | 'dc_abs' | 'ac' | 'ac_normal';
  acMetric: 'rms' | 'peak' | 'p2p';
  scaleMode: 'auto_p99' | 'manual';
  scaleMax: number;
  cortexOpacity: number;
  skinOpacity: number;
  smoothCortex: boolean;
  slices: Record<'x' | 'y' | 'z', { enabled: boolean; offset: number }>;
}

export interface SolveStats {
  iterations: number;
  residual: number;
  solveMs: number;
  initMs: number;
  areas: number[];
  overlapWarning?: string;
}

export interface NearestLandmark {
  name: string;
  system?: string;
  distMm: number;
}

export interface ProbeInfo {
  point: [number, number, number];
  tissueId: number;
  targetName: string;
  zoneName?: string;
  zoneNameEn?: string;
  zoneKey?: string;
  functionalZoneName?: string;
  functionalZoneNameEn?: string;
  functionalZoneKey?: string;
  normalKind?: 'cortex' | 'envelope';
  nearestLandmarks: NearestLandmark[];
  eMag1mA: number;
  jMag1mA: number;
  eN1mA?: number;
  jN1mA?: number;
}
