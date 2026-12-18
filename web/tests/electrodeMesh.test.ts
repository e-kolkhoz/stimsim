import { describe, expect, it } from 'vitest';
import { encodeMaskRle, genRing } from '../src/core/electrodeMask';
import { buildConformalElectrodeGeometry, electrodeThicknessMm } from '../src/viz/electrodeMesh';

function hemisphere(radius: number, nr = 5, nt = 24) {
  const verts: number[] = [0, 0, radius];
  const idx: number[] = [];
  for (let ir = 1; ir <= nr; ir++) {
    const rr = radius * ir / nr;
    for (let it = 0; it < nt; it++) {
      const th = 2 * Math.PI * it / nt;
      const x = rr * Math.cos(th), y = rr * Math.sin(th);
      verts.push(x, y, Math.sqrt(Math.max(0, radius * radius - x * x - y * y)));
    }
  }
  const id = (ir: number, it: number) => ir === 0 ? 0 : 1 + (ir - 1) * nt + ((it % nt) + nt) % nt;
  for (let it = 0; it < nt; it++) idx.push(0, id(1, it), id(1, it + 1));
  for (let ir = 1; ir < nr; ir++) {
    for (let it = 0; it < nt; it++) {
      const a = id(ir, it), b = id(ir, it + 1), c = id(ir + 1, it + 1), d = id(ir + 1, it);
      idx.push(a, b, c, a, c, d);
    }
  }
  return { nodes: new Float32Array(verts), indices: new Uint32Array(idx) };
}


function flatSheet() {
  const nodes: number[] = [];
  const indices: number[] = [];
  for (let y = 0; y <= 2; y++) for (let x = 0; x <= 2; x++) nodes.push(-30 + 30 * x, -30 + 30 * y, 0);
  const id = (x: number, y: number) => y * 3 + x;
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      const a = id(x, y), b = id(x + 1, y), c = id(x + 1, y + 1), d = id(x, y + 1);
      indices.push(a, b, c, a, c, d);
    }
  }
  return { nodes: new Float32Array(nodes), indices: new Uint32Array(indices) };
}

describe('buildConformalElectrodeGeometry', () => {
  it('строит конечную замкнутую геометрию на сферической коже', () => {
    const r = 90;
    const mesh = hemisphere(r);
    const g = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, r], [0, 0, 1], { shape: 'circle', d_mm: 20, rot_deg: 0, contact: 'sponge' });
    expect(g).not.toBeNull();
    const pos = g!.getAttribute('position');
    expect(pos.count).toBeGreaterThan(100);
    for (let i = 0; i < pos.count * 3; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
    expect(g!.getIndex()).not.toBeNull();
    // Центральная часть электрода должна лежать в нескольких миллиметрах от вершины сферы.
    const z0 = pos.getZ(0);
    expect(z0).toBeGreaterThan(r - 1);
    expect(z0).toBeLessThan(r + 4);
    const zs: number[] = [];
    for (let i = 0; i < pos.count; i++) zs.push(pos.getZ(i));
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(2.5);
    const n0 = g!.getAttribute('normal');
    expect(n0.getZ(Math.floor(pos.count / 2) + 1)).toBeGreaterThan(0);
    g!.dispose();
  });

  it('кладёт низ на плоскую кожу и поднимает верх на толщину контакта', () => {
    expect(electrodeThicknessMm('gel')).toBe(2);
    expect(electrodeThicknessMm('sponge')).toBe(10);
    const mesh = flatSheet();
    const base = { shape: 'circle' as const, d_mm: 20, rot_deg: 0 };
    const gel = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 0], [0, 0, 1], { ...base, contact: 'gel' })!;
    const sponge = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 0], [0, 0, 1], { ...base, contact: 'sponge' })!;
    for (const [g, thickness] of [[gel, 2], [sponge, 10]] as const) {
      const pos = g.getAttribute('position');
      const half = pos.count / 2;
      for (let i = 0; i < half; i++) expect(pos.getZ(i)).toBeCloseTo(0, 5);
      expect(pos.getZ(0 + half)).toBeCloseTo(thickness, 5);
      g.dispose();
    }
  });



  it('строит custom-кольцо с дыркой, стенками и толщиной контакта', () => {
    const mesh = flatSheet();
    const mask = encodeMaskRle(genRing(15, 25));
    const base = { shape: 'custom' as const, rot_deg: 0, mask };
    const gel = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 0], [0, 0, 1], { ...base, contact: 'gel' })!;
    const sponge = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 0], [0, 0, 1], { ...base, contact: 'sponge' })!;
    expect(gel).not.toBeNull();
    const pos = gel.getAttribute('position');
    expect(pos.count).toBeGreaterThan(100);
    for (let i = 0; i < pos.count * 3; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
    const half = pos.count / 2;
    expect(pos.getZ(0)).toBeCloseTo(0, 5);
    expect(pos.getZ(half)).toBeCloseTo(2, 5);
    const spos = sponge.getAttribute('position');
    expect(spos.getZ(spos.count / 2)).toBeCloseTo(10, 5);
    // Для кольца есть верх/низ плюс боковые стенки внешнего и внутреннего контуров.
    expect((gel.getIndex()?.count ?? 0) / 3).toBeGreaterThan(2500);
    gel.dispose();
    sponge.dispose();
  });

  it('возвращает null для пустой или отсутствующей custom-маски', () => {
    const mesh = flatSheet();
    const empty = encodeMaskRle(new Uint8Array(140 * 140));
    expect(buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 0], [0, 0, 1], { shape: 'custom', rot_deg: 0, contact: 'gel', mask: empty })).toBeNull();
    expect(buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 0], [0, 0, 1], { shape: 'custom', rot_deg: 0, contact: 'gel' })).toBeNull();
  });

  it('возвращает null вдали от поверхности', () => {
    const mesh = hemisphere(90);
    const g = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 500], [0, 0, 1], { shape: 'circle', d_mm: 20, rot_deg: 0, contact: 'sponge' });
    expect(g).toBeNull();
  });
});
