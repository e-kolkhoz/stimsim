import type { MeshBundle } from '../core/types';
import type { SamplePointResult, SolveResult, WorkerRequestDraft, WorkerRequest, WorkerResponse } from '../core/workerMessages';

export class SolverClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, { resolve: (x: any) => void; reject: (e: Error) => void }>();

  constructor() {
    this.worker = new Worker(new URL('./solverWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error));
    };
  }

  private call<T>(req: WorkerRequestDraft<WorkerRequest>, transfer: Transferable[] = []): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...req, id }, transfer);
    });
  }

  init(model: MeshBundle): Promise<{ initMs: number; solverVersion: string }> {
    const nodes = model.nodes.slice();
    const tets = model.tets.slice();
    const tetTissue = model.tetTissue.slice();
    const sigma = model.tissueSigma.slice();
    const gmTissue = model.manifest.tissues.find((t) => t.role === 'gm')?.id ?? 1;
    let cortexXyz: Float32Array | undefined;
    let cortexNormals: Float32Array | undefined;
    const transfer: Transferable[] = [nodes.buffer, tets.buffer, tetTissue.buffer, sigma.buffer];
    if (model.cortexVerts && model.cortexNormals) {
      const src = model.cortexVertsRaw ?? model.cortexVerts;
      cortexXyz = new Float32Array(src);
      cortexNormals = model.cortexNormals.slice();
      transfer.push(cortexXyz.buffer, cortexNormals.buffer);
    }
    const tetRoi = model.tetRoi?.slice();
    if (tetRoi) transfer.push(tetRoi.buffer);
    const tetFunctional = model.tetFunctional?.slice();
    if (tetFunctional) transfer.push(tetFunctional.buffer);
    return this.call({ cmd: 'init', nodes, tets, tetTissue, tissueSigma: sigma, gmTissue, cortexXyz, cortexNormals, tetRoi, tetFunctional }, transfer);
  }

  selectElectrode(spec: unknown): Promise<Uint32Array> { return this.call({ cmd: 'selectElectrode', spec }); }
  selectElectrodeWeighted(spec: unknown): Promise<Float64Array> { return this.call({ cmd: 'selectElectrodeWeighted', spec }); }
  electrodeArea(faces: Uint32Array): Promise<number> { return this.call({ cmd: 'electrodeArea', faces }); }
  electrodeAreaWeighted(pairs: Float64Array): Promise<number> { const a=pairs.slice(); return this.call({ cmd: 'electrodeAreaWeighted', pairs: a }, [a.buffer]); }
  samplePointsInTissue(xyz: Float32Array, normals: Float32Array, tissueId: number): Promise<Float32Array> { const a=xyz.slice(), b=normals.slice(); return this.call({ cmd: 'samplePointsInTissue', xyz: a, normals: b, tissueId }, [a.buffer,b.buffer]); }
  solve(electrodesJson: string): Promise<SolveResult> { return this.call({ cmd: 'solve', electrodesJson }); }
  samplePlane(axis: number, offset: number, nu = 192, nv = 192): Promise<Float32Array> { return this.call({ cmd: 'samplePlane', axis, offset, nu, nv }); }
  samplePoint(x: number, y: number, z: number): Promise<SamplePointResult> { return this.call({ cmd: 'samplePoint', x, y, z }); }
  tissueSurface(tissueId: number): Promise<Uint32Array> { return this.call({ cmd: 'tissueSurface', tissueId }); }
  outerSurface(): Promise<Uint32Array> { return this.call({ cmd: 'outerSurface' }); }
  samplePoints(xyz: Float32Array): Promise<Float32Array> { const a=xyz.slice(); return this.call({ cmd: 'samplePoints', xyz: a }, [a.buffer]); }
  roiPointTets(xyz: Float32Array, roiId: number): Promise<Uint32Array> { const a=xyz.slice(); return this.call({ cmd: 'roiPointTets', xyz: a, roiId }, [a.buffer]); }
  sampleTets(tets: Uint32Array): Promise<Float32Array> { const a=tets.slice(); return this.call({ cmd: 'sampleTets', tets: a }, [a.buffer]); }
  sampleTetsEn(tets: Uint32Array, normals: Float32Array): Promise<Float32Array> { const a=tets.slice(), b=normals.slice(); return this.call({ cmd: 'sampleTetsEn', tets: a, normals: b }, [a.buffer,b.buffer]); }
  samplePointsEn(xyz: Float32Array, normals: Float32Array): Promise<Float32Array> { const a=xyz.slice(), b=normals.slice(); return this.call({ cmd: 'samplePointsEn', xyz: a, normals: b }, [a.buffer,b.buffer]); }
  version(): Promise<string> { return this.call({ cmd: 'version' }); }
  terminate() { this.worker.terminate(); }
}
