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
    return this.call({ cmd: 'init', nodes, tets, tetTissue, tissueSigma: sigma, gmTissue }, [nodes.buffer, tets.buffer, tetTissue.buffer, sigma.buffer]);
  }

  selectElectrode(spec: unknown): Promise<Uint32Array> { return this.call({ cmd: 'selectElectrode', spec }); }
  electrodeArea(faces: Uint32Array): Promise<number> { return this.call({ cmd: 'electrodeArea', faces }); }
  solve(electrodesJson: string): Promise<SolveResult> { return this.call({ cmd: 'solve', electrodesJson }); }
  samplePlane(axis: number, offset: number, nu = 192, nv = 192): Promise<Float32Array> { return this.call({ cmd: 'samplePlane', axis, offset, nu, nv }); }
  samplePoint(x: number, y: number, z: number): Promise<any> { return this.call({ cmd: 'samplePoint', x, y, z }); }
  tissueSurface(tissueId: number): Promise<Uint32Array> { return this.call({ cmd: 'tissueSurface', tissueId }); }
  version(): Promise<string> { return this.call({ cmd: 'version' }); }
  terminate() { this.worker.terminate(); }
}
