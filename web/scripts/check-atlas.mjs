// Сверка WASM с нативным эталоном и независимой проекцией поля в каждом ROI.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import init, { Solver } from 'stimsim-solver';

const read = path => readFileSync(new URL(path, import.meta.url));
const json = path => JSON.parse(read(path));
const manifest = json('../public/assets/model-head.json');
const data = read(`../public/assets/${manifest.mesh}`);
const start = 12 + data.readUInt32LE(8);
const { arrays } = JSON.parse(data.subarray(12, start));
function array(name) {
  const a = arrays.find(entry => entry.name === name);
  const Type = { u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, f32: Float32Array }[a.dtype];
  const n = a.shape.reduce((x, y) => x * y);
  return new Type(data.buffer.slice(data.byteOffset + start + a.offset, data.byteOffset + start + a.offset + n * Type.BYTES_PER_ELEMENT));
}

await init({ module_or_path: read('../../solver-wasm/pkg/stimsim_solver_bg.wasm') });
const sigma = new Float32Array(256);
for (const t of manifest.tissues) sigma[t.id] = t.sigma;
const solver = new Solver(array('nodes'), array('tets'), array('tet_tissue'), sigma);
const anatomy = array('tet_roi');
solver.set_tet_roi(anatomy);
solver.set_tet_functional(array('tet_functional'));
const preset = json('../public/assets/presets.json').find(p => p.id === 'soff2016_tdcs');
const electrodes = preset.montage.electrodes.map((e, i) => {
  const { xyz, normal } = manifest.landmarks.find(l => l.name === e.landmark);
  const pairs = solver.select_electrode_faces_weighted(JSON.stringify({
    center: xyz, normal, shape: e.shape, d_mm: e.d_mm, w_mm: e.w_mm, h_mm: e.h_mm, rot_deg: e.rot_deg, tissue_ids: [1, 7],
  }));
  assert.equal(e.contact, 'sponge');
  return {
    faces: Array.from(pairs.filter((_, j) => j % 2 === 0)),
    weights: Array.from(pairs.filter((_, j) => j % 2 === 1)),
    current_a: i === 0 ? 0.001 : -0.001, bc: { Cem: { z_ohm_m2: 0.003 } },
  };
});
const solution = solver.solve(JSON.stringify(electrodes));
const field = solution.e_tet();
const stats = solver.roi_stats_all('E');
const golden = json(`../../solver-wasm/tests/golden/${preset.id}.json`).roi_e;
let maxRelative = 0, maxProjectionError = 0, vertices = 0;
for (const { key, id, group } of manifest.rois) {
  assert.equal(stats[id * 5], id);
  for (const [j, ref] of golden[key].entries()) {
    const delta = Math.abs(stats[id * 5 + j + 1] / ref - 1);
    assert.ok(delta < 1e-5, `${key}: метрика ${j}, отклонение ${delta}`);
    maxRelative = Math.max(maxRelative, delta);
  }
  if (group !== 'subcortical') continue;
  const normals = array(`roi_surf_${key}_normals`);
  const tets = solver.roi_point_tets(Float64Array.from(array(`roi_surf_${key}_verts`)), id);
  const samples = solver.sample_tets_en(tets, normals);
  assert.equal(samples.length, tets.length * 5);
  vertices += tets.length;
  let incoming = 0, outgoing = 0;
  for (const [i, tet] of tets.entries()) {
    assert.equal(anatomy[tet], id);
    const n = normals.subarray(3 * i, 3 * i + 3);
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-6);
    const ref = -Array.from(n).reduce((s, x, j) => s + x * field[tet * 3 + j], 0);
    const en = samples[5 * i + 4];
    assert.ok(Math.abs(en) <= samples[5 * i + 2] + 1e-7);
    assert.ok(Math.abs(en - ref) < 1e-7, `${key}: E_n[${i}] = ${en}, ожидается ${ref}`);
    maxProjectionError = Math.max(maxProjectionError, Math.abs(en - ref));
    if (en > 0) incoming++;
    if (en < 0) outgoing++;
  }
  assert.ok(incoming && outgoing, `${key}: нет смены знака`);
}
console.log({ preset: preset.id, regions: manifest.rois.length, vertices, maxRelative, maxProjectionError });
solution.free();
solver.free();
