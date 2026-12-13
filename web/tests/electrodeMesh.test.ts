import { describe, expect, it } from 'vitest';
import { buildConformalElectrodeGeometry } from '../src/viz/electrodeMesh';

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

describe('buildConformalElectrodeGeometry', () => {
  it('строит конечную замкнутую геометрию на сферической коже', () => {
    const r = 90;
    const mesh = hemisphere(r);
    const g = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, r], [0, 0, 1], { shape: 'circle', d_mm: 20, rot_deg: 0 });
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

  it('возвращает null вдали от поверхности', () => {
    const mesh = hemisphere(90);
    const g = buildConformalElectrodeGeometry(mesh.nodes, mesh.indices, [0, 0, 500], [0, 0, 1], { shape: 'circle', d_mm: 20, rot_deg: 0 });
    expect(g).toBeNull();
  });
});
