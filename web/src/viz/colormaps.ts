export type ColorMapName = 'diverging' | 'sequential' | 'warm' | 'mono';

type Rgb = [number, number, number];

const diverging: Rgb[] = [
  [22, 58, 165], [48, 108, 212], [118, 162, 226],
  [190, 192, 198],
  [230, 146, 128], [214, 66, 48], [156, 16, 22],
];
const turbo: Rgb[] = [
  [48, 18, 59], [65, 69, 171], [70, 118, 238], [56, 165, 251],
  [27, 208, 213], [36, 236, 167], [97, 252, 108], [164, 252, 60],
  [210, 233, 53], [244, 199, 58], [254, 155, 45], [244, 101, 22],
  [218, 57, 7], [178, 26, 1], [122, 4, 3],
];
const warm: Rgb[] = [[72, 74, 82], [130, 82, 62], [220, 110, 28], [245, 160, 35], [210, 35, 25]];
const mono: Rgb[] = [[52, 55, 62], [244, 245, 248]];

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
  sequential: makeLut(turbo),
  warm: makeLut(warm),
  mono: makeLut(mono),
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
