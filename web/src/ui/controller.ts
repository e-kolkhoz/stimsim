import { loadModel } from '../core/model';
import { decodeShare } from '../core/share';
import { CONTACT_Z } from '../core/montage';
import type { ElectrodeSpec, MeshBundle } from '../core/types';
import { SolverClient } from '../solver/solverClient';
import { detectElectrodeFaceOverlap } from '../core/electrodeMask';
import { nearestScalpLandmarks, type ProbeTarget } from './probe';
import { updateBBox, useStore } from './store';

let roiSurfaceTets: Record<string, Uint32Array> = {};

let initPromise: Promise<void> | undefined;

export function initApp(): Promise<void> {
  if (!initPromise) initPromise = initAppImpl();
  return initPromise;
}

async function initAppImpl() {
  const initT0 = performance.now();
  const st = useStore.getState();
  try {
    st.set({ status: 'загрузка модели…', error: undefined });
    const hm = location.hash.match(/#m=([A-Za-z0-9_-]+)/);
    if (hm) {
      const shared = decodeShare(hm[1]);
      if (shared) useStore.getState().set({ montage: shared.montage, display: { ...useStore.getState().display, ...shared.display } });
      else console.warn('битый permalink проигнорирован');
    }
    const presets = await (await fetch(import.meta.env.BASE_URL + 'assets/presets.json')).json();
    useStore.getState().set({ presets });
    const model = await loadModel();
    const names = new Set(model.manifest.landmarks.map((x) => x.name));
    const cur0 = useStore.getState().montage;
    if (!hm && model.cortexVerts && presets.length && cur0.electrodes[0].landmark === 'N') {
      useStore.getState().set({ montage: structuredClone(presets[0].montage), presetId: presets[0].id });
    }
    const cur = useStore.getState().montage;
    if (!cur.electrodes.every((e) => names.has(e.landmark))) {
      const preferred = model.manifest.model_version.startsWith('1.') ? ['F3', 'Cz'] : Array.from(names).slice(0, 2);
      if (preferred.every((x) => names.has(x))) {
        const electrodes = cur.electrodes.map((e, i) => ({ ...e, landmark: preferred[i] })) as typeof cur.electrodes;
        useStore.getState().setMontage({ ...cur, electrodes });
      }
    }
    const client = new SolverClient();
    useStore.getState().set({ model, client, status: 'инициализация FEM…' });
    const init = await client.init(model);
    const gm = model.manifest.tissues.find((t) => t.role === 'gm')!;
    const skin = model.manifest.tissues.find((t) => t.role === 'skin')!;
    const hasTorso = model.manifest.tissues.some((t) => t.name === 'torso');
    const [gmSurface, skinSurface] = await Promise.all([
      model.cortexVerts ? Promise.resolve(undefined) : client.tissueSurface(gm.id),
      hasTorso ? client.outerSurface() : client.tissueSurface(skin.id),
    ]);
    const mapped = model.tetRoi ? model.manifest.rois.filter((r) => model.roiSurfaces[r.key]?.verts.length) : [];
    const mappedTets = await Promise.all(mapped.map((r) => client.roiPointTets(model.roiSurfaces[r.key].verts, r.id)));
    roiSurfaceTets = Object.fromEntries(mapped.map((r, i) => [r.key, mappedTets[i]]));
    const initMs = performance.now() - initT0;
    useStore.getState().set({
      gmSurface,
      skinSurface,
      solverVersion: init.solverVersion,
      status: `инициализация ${initMs.toFixed(0)} мс`,
      result: { electrodeFaces: [undefined, undefined], stats: { iterations: 0, residual: 0, solveMs: 0, initMs, areas: [] } },
    });
    updateBBox();
    await runSolve();
  } catch (e) {
    useStore.getState().set({ error: e instanceof Error ? e.message : String(e), status: 'ошибка' });
  }
}

function landmark(model: MeshBundle, name: string) {
  const l = model.manifest.landmarks.find((x) => x.name === name);
  if (!l) throw new Error(`Нет точки ${name}`);
  return l;
}

export function electrodeSelectionSpec(model: MeshBundle, e: ElectrodeSpec) {
  const l = landmark(model, e.landmark);
  const skin = model.manifest.tissues.find((t) => t.role === 'skin')!;
  return {
    center: l.xyz,
    normal: l.normal,
    shape: e.shape,
    d_mm: e.d_mm,
    w_mm: e.w_mm,
    h_mm: e.h_mm,
    rot_deg: e.rot_deg,
    tissue_ids: model.manifest.tissues.filter((t) => t.role === 'skin').map((t) => t.id),
    tissue_id: skin.id,
    mask: e.shape === 'custom' ? e.mask : undefined,
  };
}

function montageKey() {
  const s = useStore.getState();
  return JSON.stringify(s.montage.electrodes);
}

type SolveOutcome = 'applied' | 'stale' | 'error';

let activeSolve: { key: string; promise: Promise<void> } | undefined;
let queuedSolveKey: string | undefined;
let queuedSolveForce = false;

export function runSolve(force = false): Promise<void> {
  const s0 = useStore.getState();
  const key = montageKey();
  if (!s0.client || !s0.model) return Promise.resolve();
  if (activeSolve) {
    if (activeSolve.key === key && !force) {
      queuedSolveKey = undefined;
      queuedSolveForce = false;
      return activeSolve.promise;
    }
    if (queuedSolveKey !== key) {
      queuedSolveKey = key;
      queuedSolveForce = force;
    } else queuedSolveForce ||= force;
    return activeSolve.promise;
  }
  if (!force && s0.result.solvedKey === key) return Promise.resolve();

  const execution = solveOnce(key);
  const tracked = execution.then(async (outcome) => {
    activeSolve = undefined;
    const queued = queuedSolveKey !== undefined;
    const queuedForce = queuedSolveForce;
    queuedSolveKey = undefined;
    queuedSolveForce = false;
    if (outcome === 'stale') {
      const st = useStore.getState();
      st.set({ result: { ...st.result, solvedKey: undefined }, busySince: undefined });
    }
    if (queued) await runSolve(outcome === 'stale' ? true : queuedForce);
    else if (outcome === 'stale') {
      useStore.getState().set({ status: 'готово' });
    }
  });
  activeSolve = { key, promise: tracked };
  return tracked;
}

async function solveOnce(key: string): Promise<SolveOutcome> {
  const s0 = useStore.getState();
  if (!s0.client || !s0.model) return 'error';
  try {
    s0.set({ status: 'расчёт поля…', error: undefined, busySince: performance.now() });
    const client = s0.client;
    const model = s0.model;
    const montage = s0.montage;
    const selections = montage.electrodes.map((e) => electrodeSelectionSpec(model, e));
    const pairs = await Promise.all(selections.map((x) => client.selectElectrodeWeighted(x)));
    const overlap = detectElectrodeFaceOverlap(pairs[0], pairs[1]);
    if (overlap.hardOverlapFaces > 0) {
      throw new Error(`Перекрытие электродов на коже (${overlap.hardOverlapFaces} гран.): увеличьте зазор или сместите электрод.`);
    }
    const areas = await Promise.all(pairs.map((f) => client.electrodeAreaWeighted(f)));
    const electrodes = montage.electrodes.map((e, i) => ({
      faces: Array.from({ length: pairs[i].length / 2 }, (_, j) => Math.round(pairs[i][j * 2])),
      weights: Array.from({ length: pairs[i].length / 2 }, (_, j) => pairs[i][j * 2 + 1]),
      current_a: i === 0 ? 1e-3 : -1e-3,
      bc: { Cem: { z_ohm_m2: CONTACT_Z[e.contact] } },
    }));
    const out = await client.solve(JSON.stringify(electrodes));
    const roiKeys = Object.keys(model.roiSurfaces).filter((k) => model.roiSurfaces[k].verts.length);
    const sampled = await Promise.all(roiKeys.map((k) => {
      const normals = model.roiSurfaces[k].normals;
      if (roiSurfaceTets[k] && normals?.length === roiSurfaceTets[k].length * 3) return client.sampleTetsEn(roiSurfaceTets[k], normals);
      return roiSurfaceTets[k] ? client.sampleTets(roiSurfaceTets[k]) : client.samplePoints(model.roiSurfaces[k].verts);
    }));
    const roiSamples: Record<string, Float32Array> = Object.fromEntries(roiKeys.map((k, i) => [k, sampled[i]]));
    if (montageKey() !== key) return 'stale';
    useStore.getState().set({
      result: {
        nodeValues: out.nodeValues,
        surfaceEn: out.surfaceEn,
        cortexSamples: out.cortexSamples,
        roiSamples,
        roiStatsE: out.roiStatsE,
        roiStatsJ: out.roiStatsJ,
        electrodeFaces: [undefined, undefined],
        stats: {
          iterations: out.iterations,
          residual: out.residual,
          solveMs: out.solveMs,
          initMs: useStore.getState().result.stats?.initMs ?? 0,
          areas,
          overlapWarning: overlap.touchFaces > 0 ? 'Очень малый зазор между электродами (< 4 мм): возможна утечка по сетке кожи.' : undefined,
        },
        solvedKey: key,
      },
      planeData: {},
      probe: undefined,
      status: 'готово',
      busySince: undefined,
    });
    return 'applied';
  } catch (e) {
    useStore.getState().set({ error: e instanceof Error ? e.message : String(e), status: 'ошибка', busySince: undefined });
    return 'error';
  }
}

export async function requestPlane(axis: 'x' | 'y' | 'z') {
  const s = useStore.getState();
  if (!s.client) return;
  const axisNum = { x: 0, y: 1, z: 2 }[axis];
  const offset = s.display.slices[axis].offset;
  const key = `${axis}:${offset.toFixed(2)}`;
  if (s.planeData[key]) return;
  try {
    const data = await s.client.samplePlane(axisNum, offset, 192, 192);
    useStore.getState().set({ planeData: { ...useStore.getState().planeData, [key]: data } });
  } catch {
    // Срез может быть запрошен до первого решения; следующий пересчёт повторит запрос.
  }
}

export async function probeAt(x: number, y: number, z: number, target?: ProbeTarget) {
  const s = useStore.getState();
  if (!s.client || !s.model || (!s.result.cortexSamples && !s.result.nodeValues)) return;
  const nearestLandmarks = nearestScalpLandmarks([x, y, z], s.model.manifest.landmarks);
  const gmSigma = s.model.manifest.tissues.find((t) => t.role === 'gm')?.sigma ?? 0.275;
  const wmSigma = s.model.manifest.tissues.find((t) => t.name === 'wm')?.sigma ?? 0.126;

  if (target?.kind === 'cortex' && s.result.cortexSamples) {
    const arr = s.result.cortexSamples;
    const o = target.vertexIndex * 5;
    const tissueId = arr[o];
    const eMag1mA = arr[o + 2];
    const jMag1mA = arr[o + 3];
    const eN = arr[o + 4];
    if (!Number.isFinite(tissueId)) return;
    const rid = s.model.cortexRoi?.[target.vertexIndex] ?? 0;
    const fid = s.model.cortexFunctional?.[target.vertexIndex] ?? 0;
    const roi = rid ? s.model.manifest.rois.find((r) => r.id === rid) : undefined;
    const froi = fid ? s.model.manifest.rois.find((r) => r.id === fid) : undefined;
    const targetName = target.hemisphere === 'L' ? 'Левое полушарие' : 'Правое полушарие';
    const eN1mA = Number.isFinite(eN) ? eN : undefined;
    const jN1mA = eN1mA !== undefined ? eN1mA * gmSigma : undefined;
    s.set({ selectedRoiKey: undefined, probe: { point: [x, y, z], tissueId, targetName, zoneName: roi?.name_ru, zoneNameEn: roi?.name_en, zoneKey: roi?.key, functionalZoneName: froi?.name_ru, functionalZoneNameEn: froi?.name_en, functionalZoneKey: froi?.key, normalKind: 'cortex', nearestLandmarks, eMag1mA, jMag1mA, eN1mA, jN1mA } });
    return;
  }

  if (target?.kind === 'roi' && s.result.roiSamples?.[target.roiKey]) {
    const arr = s.result.roiSamples[target.roiKey];
    const surf = s.model.roiSurfaces[target.roiKey];
    const stride = arr.length === (surf.verts.length / 3) * 5 ? 5 : 4;
    const o = target.vertexIndex * stride;
    const tissueId = arr[o];
    const eMag1mA = arr[o + 2];
    const eN = stride === 5 ? arr[o + 4] : NaN;
    if (!Number.isFinite(tissueId)) return;
    const sigma = target.roiKey === 'corpus_callosum' ? wmSigma : gmSigma;
    const jMag1mA = eMag1mA * sigma;
    const roi = s.model.manifest.rois.find((r) => r.key === target.roiKey);
    const eN1mA = Number.isFinite(eN) ? eN : undefined;
    const jN1mA = eN1mA !== undefined ? eN1mA * sigma : undefined;
    s.set({ selectedRoiKey: undefined, probe: { point: [x, y, z], tissueId, targetName: roi?.name_ru ?? target.roiKey, zoneKey: target.roiKey, zoneNameEn: roi?.name_en, normalKind: eN1mA !== undefined ? 'envelope' : undefined, nearestLandmarks, eMag1mA, jMag1mA, eN1mA, jN1mA } });
    return;
  }

  let r;
  try {
    r = await s.client.samplePoint(x, y, z);
  } catch {
    return;
  }
  if (!Number.isFinite(r.tissueId)) return;
  const roi = r.roiId ? s.model.manifest.rois.find((q) => q.id === Math.round(r.roiId)) : undefined;
  const froi = r.functionalRoiId ? s.model.manifest.rois.find((q) => q.id === Math.round(r.functionalRoiId ?? 0)) : undefined;
  const tissue = s.model.manifest.tissues.find((t) => t.id === Math.round(r.tissueId));
  const jMag1mA = roi?.key === 'pituitary' ? r.eMag * gmSigma : r.jMag;
  const targetName = target?.kind === 'slice'
    ? (roi ? `Срез · ${roi.name_ru}` : `Срез · ${tissue?.name_ru ?? `ткань ${r.tissueId}`}`)
    : (roi?.name_ru ?? tissue?.name_ru ?? `ткань ${r.tissueId}`);
  s.set({ selectedRoiKey: undefined, probe: { point: [x, y, z], tissueId: r.tissueId, targetName, zoneKey: roi?.key, functionalZoneKey: froi?.key, functionalZoneName: froi?.name_ru, functionalZoneNameEn: froi?.name_en, nearestLandmarks, eMag1mA: r.eMag, jMag1mA } });
}
