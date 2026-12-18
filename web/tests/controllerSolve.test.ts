import { beforeEach, describe, expect, it, vi } from 'vitest';

function out(iterations: number) {
  return {
    iterations,
    residual: 1e-8,
    solveMs: 1,
    nodeValues: new Float32Array(),
    surfaceEn: new Float32Array(),
    cortexSamples: new Float32Array(),
    roiStatsE: new Float32Array(),
    roiStatsJ: new Float32Array(),
  };
}

function landmark(name: string) {
  return { name, xyz: [0, 0, 90] as [number, number, number], normal: [0, 0, 1] as [number, number, number] };
}

function model() {
  return {
    manifest: {
      model_version: 'test', name: 'test', source: '', license: '', mesh: '', sha256: '', n_nodes: 1, n_tets: 0,
      tissues: [
        { id: 1, name: 'gm', name_ru: 'gm', sigma: 0.3, color: '', role: 'gm' },
        { id: 4, name: 'skin', name_ru: 'skin', sigma: 0.4, color: '', role: 'skin' },
      ],
      landmarks: [landmark('N'), landmark('S'), landmark('C')],
      rois: [],
    },
    nodes: new Float32Array(3), tets: new Uint32Array(), tetTissue: new Uint8Array(), tissueSigma: new Float32Array(), roiSurfaces: {},
  } as any;
}

async function setup() {
  vi.resetModules();
  const { useStore } = await import('../src/ui/store');
  const controller = await import('../src/ui/controller');
  let selectionCalls = 0;
  const client = {
    selectElectrodeWeighted: vi.fn(async () => new Float64Array([(selectionCalls++) % 2, 1])),
    electrodeAreaWeighted: vi.fn(async () => 1),
    solve: vi.fn(async () => out(1)),
    sampleTets: vi.fn(), samplePoints: vi.fn(),
  };
  useStore.getState().set({ model: model(), client: client as any, skinSurface: new Uint32Array([0]) });
  return { useStore, controller, client };
}

function setSecond(useStore: any, name: string) {
  const st = useStore.getState();
  const electrodes = [st.montage.electrodes[0], { ...st.montage.electrodes[1], landmark: name }] as typeof st.montage.electrodes;
  st.setMontage({ ...st.montage, electrodes });
}

describe('runSolve очередь', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('manual с тем же ключом решает заново, auto пропускает', async () => {
    const { controller, client } = await setup();
    await controller.runSolve(true);
    await controller.runSolve(true);
    expect(client.solve).toHaveBeenCalledTimes(2);
    await controller.runSolve(false);
    expect(client.solve).toHaveBeenCalledTimes(2);
  });

  it('pending auto не дублирует выполняющийся manual того же ключа', async () => {
    const { controller, client } = await setup();
    let release!: (x: ReturnType<typeof out>) => void;
    client.solve.mockImplementation(() => new Promise((r) => { release = r; }));
    const manual = controller.runSolve(true);
    await vi.waitFor(() => expect(client.solve).toHaveBeenCalledTimes(1));
    const auto = controller.runSolve(false);
    release(out(1));
    await Promise.all([manual, auto]);
    expect(client.solve).toHaveBeenCalledTimes(1);
  });

  it('A→B→A не теряет возврат, инвалидирует stale и решает текущий ключ заново', async () => {
    const { useStore, controller, client } = await setup();
    await controller.runSolve(true);
    const initialStats = useStore.getState().result.stats;
    const releases: ((x: ReturnType<typeof out>) => void)[] = [];
    client.solve.mockImplementation(() => new Promise((r) => releases.push(r)));
    setSecond(useStore, 'C');
    const pB = controller.runSolve(false);
    await vi.waitFor(() => expect(client.solve).toHaveBeenCalledTimes(2));
    setSecond(useStore, 'S');
    const pA = controller.runSolve(false);
    expect(client.solve).toHaveBeenCalledTimes(2);
    releases[0](out(2));
    await vi.waitFor(() => expect(client.solve).toHaveBeenCalledTimes(3));
    expect(useStore.getState().result.solvedKey).toBeUndefined();
    expect(useStore.getState().result.stats).toBe(initialStats);
    releases[1](out(3));
    await Promise.all([pB, pA]);
    expect(client.solve).toHaveBeenCalledTimes(3);
    expect(useStore.getState().result.solvedKey).toBe(JSON.stringify(useStore.getState().montage.electrodes));
    expect(useStore.getState().result.stats?.iterations).toBe(3);
    expect(useStore.getState().busySince).toBeUndefined();
  });

  it('после срыва повторный запуск решает снова', async () => {
    const { useStore, controller, client } = await setup();
    client.solve.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(out(2));
    await controller.runSolve(true);
    expect(useStore.getState().status).toBe('ошибка');
    await controller.runSolve(true);
    expect(client.solve).toHaveBeenCalledTimes(2);
    expect(useStore.getState().status).toBe('готово');
  });
});
