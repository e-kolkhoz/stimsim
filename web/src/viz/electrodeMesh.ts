import * as THREE from 'three';
import type { ElectrodeSpec } from '../core/types';

type V3 = [number, number, number];

function sub(a: V3, b: V3): V3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function add(a: V3, b: V3): V3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function mul(a: V3, s: number): V3 { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a: V3, b: V3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a: V3): number { return Math.hypot(a[0], a[1], a[2]); }
function normalize(a: V3): V3 {
  const l = norm(a);
  return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 1];
}
function dist2(a: V3, b: V3): number {
  const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
  return x * x + y * y + z * z;
}

function rayTriangle(origin: V3, dir: V3, a: V3, b: V3, c: V3): number | null {
  // Möller–Trumbore без отсечения по знаку t: луч используется двусторонний.
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const p = cross(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-10) return null;
  const inv = 1 / det;
  const s = sub(origin, a);
  const u = dot(s, p) * inv;
  if (u < -1e-7 || u > 1 + 1e-7) return null;
  const q = cross(s, e1);
  const v = dot(dir, q) * inv;
  if (v < -1e-7 || u + v > 1 + 1e-7) return null;
  return dot(e2, q) * inv;
}

function electrodeBasis(center: V3, normal: V3, rotDeg: number) {
  const n = normalize(normal);
  const ez: V3 = [0, 0, 1];
  let v = sub(ez, mul(n, dot(ez, n)));
  if (norm(v) < 1e-3) {
    const ey: V3 = [0, 1, 0];
    v = sub(ey, mul(n, dot(ey, n)));
  }
  v = normalize(v);
  const u = normalize(cross(v, n));
  const rot = rotDeg * Math.PI / 180;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const ur = normalize(add(mul(u, cr), mul(v, sr)));
  const vr = normalize(add(mul(u, -sr), mul(v, cr)));
  return { center, n, u: ur, v: vr };
}

export function electrodeThicknessMm(contact: ElectrodeSpec['contact']): number {
  return contact === 'gel' ? 2 : 10;
}

/**
 * Объёмный электрод, повторяющий локальную форму кожи. Координаты результата —
 * мировые миллиметры исходной сетки, дополнительный transform не нужен.
 */
export function buildConformalElectrodeGeometry(
  nodes: Float32Array,
  skinIndices: Uint32Array,
  centerIn: V3,
  normalIn: V3,
  spec: Pick<ElectrodeSpec, 'shape' | 'd_mm' | 'w_mm' | 'h_mm' | 'rot_deg' | 'contact'>,
): THREE.BufferGeometry | null {
  const center = centerIn;
  const normal = normalize(normalIn);
  const radiusBound = spec.shape === 'circle'
    ? (spec.d_mm ?? 20) / 2
    : 0.5 * Math.hypot(spec.w_mm ?? 50, spec.h_mm ?? 50);
  const selectR2 = (radiusBound + 15) ** 2;

  interface Tri { a: V3; b: V3; c: V3; n: V3 }
  const local: Tri[] = [];
  for (let t = 0; t + 2 < skinIndices.length; t += 3) {
    const ia = skinIndices[t], ib = skinIndices[t + 1], ic = skinIndices[t + 2];
    const a: V3 = [nodes[ia * 3], nodes[ia * 3 + 1], nodes[ia * 3 + 2]];
    const b: V3 = [nodes[ib * 3], nodes[ib * 3 + 1], nodes[ib * 3 + 2]];
    const c: V3 = [nodes[ic * 3], nodes[ic * 3 + 1], nodes[ic * 3 + 2]];
    if (dist2(a, center) <= selectR2 || dist2(b, center) <= selectR2 || dist2(c, center) <= selectR2) {
      local.push({ a, b, c, n: normalize(cross(sub(b, a), sub(c, a))) });
    }
  }
  if (!local.length) return null;

  const basis = electrodeBasis(center, normal, spec.rot_deg);
  const pts2: [number, number][] = [];
  const gridFaces: [number, number, number][] = [];
  const perimeter: number[] = [];

  if (spec.shape === 'circle') {
    const radius = (spec.d_mm ?? 20) / 2;
    const nr = 8, nt = 48;
    pts2.push([0, 0]);
    for (let ir = 1; ir <= nr; ir++) {
      for (let it = 0; it < nt; it++) {
        const th = 2 * Math.PI * it / nt;
        pts2.push([radius * ir / nr * Math.cos(th), radius * ir / nr * Math.sin(th)]);
      }
    }
    const idx = (ir: number, it: number) => ir === 0 ? 0 : 1 + (ir - 1) * nt + ((it % nt + nt) % nt);
    for (let it = 0; it < nt; it++) gridFaces.push([0, idx(1, it), idx(1, it + 1)]);
    for (let ir = 1; ir < nr; ir++) {
      for (let it = 0; it < nt; it++) {
        const a = idx(ir, it), b = idx(ir, it + 1), c = idx(ir + 1, it + 1), d = idx(ir + 1, it);
        gridFaces.push([a, d, c], [a, c, b]);
      }
    }
    for (let it = 0; it < nt; it++) perimeter.push(idx(nr, it));
  } else {
    const w = spec.w_mm ?? 50, h = spec.h_mm ?? 50;
    const nu = 16, nv = 16;
    for (let iy = 0; iy <= nv; iy++) {
      for (let ix = 0; ix <= nu; ix++) pts2.push([-w / 2 + w * ix / nu, -h / 2 + h * iy / nv]);
    }
    const idx = (ix: number, iy: number) => iy * (nu + 1) + ix;
    for (let iy = 0; iy < nv; iy++) {
      for (let ix = 0; ix < nu; ix++) {
        const a = idx(ix, iy), b = idx(ix + 1, iy), c = idx(ix + 1, iy + 1), d = idx(ix, iy + 1);
        gridFaces.push([a, b, c], [a, c, d]);
      }
    }
    for (let ix = 0; ix <= nu; ix++) perimeter.push(idx(ix, 0));
    for (let iy = 1; iy <= nv; iy++) perimeter.push(idx(nu, iy));
    for (let ix = nu - 1; ix >= 0; ix--) perimeter.push(idx(ix, nv));
    for (let iy = nv - 1; iy >= 1; iy--) perimeter.push(idx(0, iy));
  }

  const hitPoints: V3[] = [];
  const hitNormals: V3[] = [];
  for (const [lx, ly] of pts2) {
    const p0 = add(add(center, mul(basis.u, lx)), mul(basis.v, ly));
    let bestT = Infinity;
    let best: Tri | null = null;
    for (const tri of local) {
      const t = rayTriangle(p0, basis.n, tri.a, tri.b, tri.c);
      if (t !== null && Math.abs(t) < 40 && Math.abs(t) < Math.abs(bestT)) {
        bestT = t;
        best = tri;
      }
    }
    let hit: V3;
    let tn: V3;
    if (best) {
      hit = add(p0, mul(basis.n, bestT));
      tn = dot(best.n, basis.n) < 0 ? mul(best.n, -1) : best.n;
    } else {
      // Редкий fallback на краях/дырках: ближайшая вершина локального набора.
      let nearest: V3 | null = null;
      let nd = Infinity;
      for (const tri of local) {
        for (const q of [tri.a, tri.b, tri.c]) {
          const d = dist2(p0, q);
          if (d < nd) { nd = d; nearest = q; tn = tri.n; }
        }
      }
      hit = nearest ?? p0;
      tn = basis.n;
    }
    hitPoints.push(hit);
    hitNormals.push(normalize(add(mul(tn, 0.7), mul(basis.n, 0.3))));
  }

  const thickness = electrodeThicknessMm(spec.contact);
  const npts = pts2.length;
  const positions = new Float32Array(npts * 2 * 3);
  for (let i = 0; i < npts; i++) {
    const nl = hitNormals[i];
    const bottom = hitPoints[i];
    const top = add(hitPoints[i], mul(nl, thickness));
    positions.set(bottom, i * 3);
    positions.set(top, (npts + i) * 3);
  }

  const indices: number[] = [];
  for (const [a, b, c] of gridFaces) {
    indices.push(c, b, a); // нижняя поверхность смотрит внутрь объёма
    indices.push(npts + a, npts + b, npts + c); // верхняя — наружу
  }
  for (let k = 0; k < perimeter.length; k++) {
    const a = perimeter[k];
    const b = perimeter[(k + 1) % perimeter.length];
    indices.push(a, b, npts + b, a, npts + b, npts + a);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
