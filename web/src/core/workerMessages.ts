export type WorkerRequest =
  | { id: number; cmd: 'init'; nodes: Float32Array; tets: Uint32Array; tetTissue: Uint8Array; tissueSigma: Float32Array; gmTissue: number; cortexXyz?: Float32Array; cortexNormals?: Float32Array; tetRoi?: Uint16Array; tetFunctional?: Uint16Array }
  | { id: number; cmd: 'selectElectrode'; spec: unknown }
  | { id: number; cmd: 'selectElectrodeWeighted'; spec: unknown }
  | { id: number; cmd: 'electrodeAreaWeighted'; pairs: Float64Array }
  | { id: number; cmd: 'electrodeArea'; faces: Uint32Array }
  | { id: number; cmd: 'solve'; electrodesJson: string }
  | { id: number; cmd: 'samplePlane'; axis: number; offset: number; nu: number; nv: number }
  | { id: number; cmd: 'samplePoint'; x: number; y: number; z: number }
  | { id: number; cmd: 'tissueSurface'; tissueId: number }
  | { id: number; cmd: 'outerSurface' }
  | { id: number; cmd: 'samplePoints'; xyz: Float32Array }
  | { id: number; cmd: 'roiPointTets'; xyz: Float32Array; roiId: number }
  | { id: number; cmd: 'sampleTets'; tets: Uint32Array }
  | { id: number; cmd: 'sampleTetsEn'; tets: Uint32Array; normals: Float32Array }
  | { id: number; cmd: 'samplePointsEn'; xyz: Float32Array; normals: Float32Array }
  | { id: number; cmd: 'samplePointsInTissue'; xyz: Float32Array; normals: Float32Array; tissueId: number }
  | { id: number; cmd: 'nodeValues'; tissueId: number }
  | { id: number; cmd: 'surfaceEn'; tissueId: number }
  | { id: number; cmd: 'roiStats'; quantity: 'E'|'J' }
  | { id: number; cmd: 'version' };

export type WorkerRequestDraft<T> = T extends unknown ? Omit<T, 'id'> : never;

export type WorkerResponse =
  | { id: number; ok: true; result: any }
  | { id: number; ok: false; error: string };

export interface SolveResult {
  iterations: number;
  residual: number;
  solveMs: number;
  nodeValues?: Float32Array;
  surfaceEn?: Float32Array;
  cortexSamples?: Float32Array;
  roiStatsE?: Float32Array;
  roiStatsJ?: Float32Array;
}

export interface SamplePointResult {
  point: [number, number, number];
  tissueId: number;
  phi: number;
  eMag: number;
  jMag: number;
  e: [number, number, number];
  roiId: number;
  functionalRoiId?: number;
}
