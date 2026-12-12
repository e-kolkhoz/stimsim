import type { MeshBundle } from '../core/types';
import type { SolveResult, WorkerRequestDraft, WorkerRequest, WorkerResponse } from '../core/workerMessages';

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
      cortexXyz = new Float32Array(model.cortexVerts.length);
      cortexNormals = model.cortexNormals.slice();
      for (let i = 0; i < cortexXyz.length; i++) cortexXyz[i] = model.cortexVerts[i] - model.cortexNormals[i];
      transfer.push(cortexXyz.buffer, cortexNormals.buffer);
    }
    return this.call({ cmd: 'init', nodes, tets, tetTissue, tissueSigma: sigma, gmTissue, cortexXyz, cortexNormals }, transfer);
  }

  selectElectrode(spec: unknown): Promise<Uint32Array> { return this.call({ cmd: 'selectElectrode', spec }); }
  electrodeArea(faces: Uint32Array): Promise<number> { return this.call({ cmd: 'electrodeArea', faces }); }
  solve(electrodesJson: string): Promise<SolveResult> { return this.call({ cmd: 'solve', electrodesJson }); }
  samplePlane(axis: number, offset: number, nu = 192, nv = 192): Promise<Float32Array> { return this.call({ cmd: 'samplePlane', axis, offset, nu, nv }); }
  samplePoint(x: number, y: number, z: number): Promise<any> { return this.call({ cmd: 'samplePoint', x, y, z }); }
  tissueSurface(tissueId: number): Promise<Uint32Array> { return this.call({ cmd: 'tissueSurface', tissueId }); }
  outerSurface(): Promise<Uint32Array> { return this.call({ cmd: 'outerSurface' }); }
  samplePoints(xyz: Float32Array): Promise<Float32Array> { const a=xyz.slice(); return this.call({ cmd: 'samplePoints', xyz: a }, [a.buffer]); }
  samplePointsEn(xyz: Float32Array, normals: Float32Array): Promise<Float32Array> { const a=xyz.slice(), b=normals.slice(); return this.call({ cmd: 'samplePointsEn', xyz: a, normals: b }, [a.buffer,b.buffer]); }
  version(): Promise<string> { return this.call({ cmd: 'version' }); }
  terminate() { this.worker.terminate(); }
}
