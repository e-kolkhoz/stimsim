/// <reference lib="webworker" />
import init, { Solver, solver_version } from 'stimsim-solver';
import type { WorkerRequest, WorkerResponse } from '../core/workerMessages';

let solver: Solver | null = null;
let gmTissue = 1;
let cortexXyz: Float32Array | null = null;
let cortexNormals: Float32Array | null = null;

function respond(id: number, ok: boolean, result?: any, error?: string) {
  const msg: WorkerResponse = ok ? { id, ok: true, result } : { id, ok: false, error: error || 'error' };
  const transfer: Transferable[] = [];
  const collect = (x: any) => {
    if (x instanceof ArrayBuffer) transfer.push(x);
    else if (ArrayBuffer.isView(x)) transfer.push(x.buffer);
    else if (Array.isArray(x)) x.forEach(collect);
    else if (x && typeof x === 'object') Object.values(x).forEach(collect);
  };
  if (ok) collect(result);
  (postMessage as any)(msg, transfer);
}

async function handle(req: WorkerRequest): Promise<any> {
  if (req.cmd === 'version') return solver_version();
  if (req.cmd === 'init') {
    await init();
    const t0 = performance.now();
    gmTissue = req.gmTissue;
    cortexXyz = req.cortexXyz ?? null;
    cortexNormals = req.cortexNormals ?? null;
    solver = new Solver(req.nodes, req.tets, req.tetTissue, req.tissueSigma);
    if (req.tetRoi) solver.set_tet_roi(req.tetRoi);
    if (req.tetFunctional) solver.set_tet_functional(req.tetFunctional);
    return { initMs: performance.now() - t0, solverVersion: solver_version() };
  }
  if (!solver) throw new Error('Солвер не инициализирован');
  switch (req.cmd) {
    case 'selectElectrode':
      return solver.select_electrode_faces(JSON.stringify(req.spec));
    case 'selectElectrodeWeighted':
      return solver.select_electrode_faces_weighted(JSON.stringify(req.spec));
    case 'electrodeAreaWeighted':
      return solver.electrode_area_weighted(req.pairs);
    case 'electrodeArea':
      return solver.electrode_area(req.faces);
    case 'solve': {
      const t0 = performance.now();
      const [iterations, residual] = solver.solve_stats(req.electrodesJson);
      const solveMs = performance.now() - t0;
      const hasCortex = !!(cortexXyz && cortexNormals);
      return {
        iterations,
        residual,
        solveMs,
        nodeValues: hasCortex ? undefined : solver.node_values_in_tissue(gmTissue),
        surfaceEn: hasCortex ? undefined : solver.surface_normal_component(gmTissue),
        cortexSamples: hasCortex ? solver.sample_cortex(Float64Array.from(cortexXyz!), Float64Array.from(cortexNormals!), gmTissue) : undefined,
        roiStatsE: solver.roi_stats_all('E'),
        roiStatsJ: solver.roi_stats_all('J'),
      };
    }
    case 'samplePlane':
      return solver.sample_plane(req.axis, req.offset, req.nu, req.nv);
    case 'samplePoint': {
      const a = solver.sample_point(req.x, req.y, req.z);
      return {
        point: [req.x, req.y, req.z],
        tissueId: a[0],
        phi: a[1],
        eMag: a[2],
        jMag: a[3],
        e: [a[4], a[5], a[6]],
        roiId: a[7],
        functionalRoiId: a[8] ?? 0,
      };
    }
    case 'roiStats':
      return solver.roi_stats_all(req.quantity);
    case 'tissueSurface':
      return solver.tissue_surface(req.tissueId);
    case 'outerSurface':
      return solver.outer_surface();
    case 'samplePoints':
      return solver.sample_points(Float64Array.from(req.xyz));
    case 'roiPointTets':
      return solver.roi_point_tets(Float64Array.from(req.xyz), req.roiId);
    case 'sampleTets':
      return solver.sample_tets(req.tets);
    case 'sampleTetsEn':
      return solver.sample_tets_en(req.tets, req.normals);
    case 'samplePointsEn':
      return solver.sample_points_en(Float64Array.from(req.xyz), Float64Array.from(req.normals));
    case 'samplePointsInTissue':
      return solver.sample_points_in_tissue(Float64Array.from(req.xyz), Float64Array.from(req.normals), req.tissueId);
    case 'nodeValues':
      return solver.node_values_in_tissue(req.tissueId);
    case 'surfaceEn':
      return solver.surface_normal_component(req.tissueId);
  }
}

onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  handle(req).then(
    (result) => respond(req.id, true, result),
    (e) => respond(req.id, false, undefined, e instanceof Error ? e.message : String(e)),
  );
};
