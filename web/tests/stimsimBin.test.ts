import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseStimsimBin } from '../src/core/stimsimBin';

describe('stimsimBin', () => {
  it('разбирает тестовую сетку', () => {
    const b = readFileSync('public/assets/layered_sphere.bin');
    const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    const p = parseStimsimBin(buf);
    expect((p.arrays.nodes as Float32Array).length % 3).toBe(0);
    expect((p.arrays.tets as Uint32Array).length % 4).toBe(0);
    expect((p.arrays.tet_tissue as Uint8Array).length).toBe((p.arrays.tets as Uint32Array).length / 4);
  });
  it('отвергает неверный magic', () => {
    expect(() => parseStimsimBin(new ArrayBuffer(64))).toThrow(/magic/);
  });
});
