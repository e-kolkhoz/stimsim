import { describe, expect, it } from 'vitest';
import { surfaceGeometry } from '../src/viz/geometry';

describe('surfaceGeometry orientation', () => {
  const nodes = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  it('разворачивает обход, если он противоположен эталонным нормалям', () => {
    const inward = new Uint32Array([0, 2, 1]); // нормаль -Z
    const ref = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const g = surfaceGeometry(nodes.slice(), inward.slice(), ref);
    expect(Array.from(g.getIndex()!.array)).toEqual([0, 1, 2]);
    g.dispose();
  });
  it('сохраняет корректный обход', () => {
    const outward = new Uint32Array([0, 1, 2]); // нормаль +Z
    const ref = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    const g = surfaceGeometry(nodes.slice(), outward.slice(), ref);
    expect(Array.from(g.getIndex()!.array)).toEqual([0, 1, 2]);
    g.dispose();
  });
});
