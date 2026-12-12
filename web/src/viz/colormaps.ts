export type ColorMapName = 'diverging' | 'sequential' | 'warm';

type Rgb = [number, number, number];

const diverging: Rgb[] = [[35, 75, 180], [70, 130, 220], [150, 190, 235], [58, 58, 58], [235, 135, 110], [220, 70, 45], [145, 15, 20]];
const infernoish: Rgb[] = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [252, 194, 67], [252, 255, 164]];
const warm: Rgb[] = [[72, 74, 82], [130, 82, 62], [220, 110, 28], [245, 160, 35], [210, 35, 25]];

function makeLut(stops: Rgb[]): Uint8Array {
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = (i / 255) * (stops.length - 1);
    const j = Math.min(stops.length - 2, Math.floor(x));
    const t = x - j;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = Math.round(stops[j][k] * (1 - t) + stops[j + 1][k] * t);
  }
  return out;
}

export const LUTS: Record<ColorMapName, Uint8Array> = {
  diverging: makeLut(diverging),
  sequential: makeLut(infernoish),
  warm: makeLut(warm),
};

export function lutColor(name: ColorMapName, x: number): [number, number, number] {
  const v = Math.max(0, Math.min(255, Math.round(x * 255)));
  const l = LUTS[name];
  return [l[v * 3] / 255, l[v * 3 + 1] / 255, l[v * 3 + 2] / 255];
}

export function normalizedSigned(v: number, scale: number): number {
  if (!Number.isFinite(v) || scale <= 0) return 0.5;
  return Math.max(0, Math.min(1, v / scale / 2 + 0.5));
}

export function normalizedPositive(v: number, scale: number): number {
  if (!Number.isFinite(v) || scale <= 0) return 0;
  return Math.max(0, Math.min(1, v / scale));
}

export function percentile(values: ArrayLike<number>, q: number): number {
  const xs = Array.from(values as number[]).filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (!xs.length) return 1;
  return xs[Math.min(xs.length - 1, Math.floor(q * xs.length))] || 1;
}
