import * as THREE from 'three';

export function surfaceGeometry(nodes: Float32Array, indices: Uint32Array, refNormals?: Float32Array): THREE.BufferGeometry {
  let idx = indices;
  if (refNormals && indices.length >= 3) {
    const ntris = Math.floor(indices.length / 3);
    const step = Math.max(1, Math.floor(ntris / 2000));
    let signed = 0;
    let count = 0;
    for (let ti = 0; ti < ntris; ti += step) {
      const t = ti * 3;
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      const ax = nodes[a * 3], ay = nodes[a * 3 + 1], az = nodes[a * 3 + 2];
      const e1x = nodes[b * 3] - ax, e1y = nodes[b * 3 + 1] - ay, e1z = nodes[b * 3 + 2] - az;
      const e2x = nodes[c * 3] - ax, e2y = nodes[c * 3 + 1] - ay, e2z = nodes[c * 3 + 2] - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz);
      const rx = refNormals[a * 3], ry = refNormals[a * 3 + 1], rz = refNormals[a * 3 + 2];
      const rl = Math.hypot(rx, ry, rz);
      if (nl > 1e-12 && rl > 1e-12) {
        signed += (nx * rx + ny * ry + nz * rz) / (nl * rl);
        count++;
      }
    }
    if (count && signed / count < 0) {
      idx = indices.slice();
      for (let t = 0; t < idx.length; t += 3) {
        const tmp = idx[t + 1];
        idx[t + 1] = idx[t + 2];
        idx[t + 2] = tmp;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(nodes, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

export function bboxCenterSize(min: number[], max: number[]) {
  const center: [number, number, number] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const size: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return { center, size };
}
