export interface ParsedBin {
  arrays: Record<string, ArrayBufferView>;
  meta: any;
  header: any;
}

const MAGIC = 'STIMSIM1';

function typedView<T extends ArrayBufferView>(buffer: ArrayBuffer, start: number, count: number, Ctor: { new (b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number }): T {
  const size = Ctor.BYTES_PER_ELEMENT;
  if (start % size === 0) return new Ctor(buffer, start, count);
  return new Ctor(buffer.slice(start, start + count * size), 0, count);
}

export function parseStimsimBin(buffer: ArrayBuffer): ParsedBin {
  const bytes = new Uint8Array(buffer);
  const magic = String.fromCharCode(...bytes.slice(0, 8));
  if (magic !== MAGIC) throw new Error('Некорректный magic STIMSIM1');
  const view = new DataView(buffer);
  const hlen = view.getUint32(8, true);
  const hend = 12 + hlen;
  const header = JSON.parse(new TextDecoder().decode(bytes.slice(12, hend)));
  const rawOffset = hend;
  const arrays: Record<string, ArrayBufferView> = {};
  for (const d of header.arrays) {
    const count = d.shape.reduce((a: number, b: number) => a * b, 1);
    const start = rawOffset + d.offset;
    if (d.dtype === 'f32') arrays[d.name] = typedView(buffer, start, count, Float32Array);
    else if (d.dtype === 'u32') arrays[d.name] = typedView(buffer, start, count, Uint32Array);
    else if (d.dtype === 'u16') arrays[d.name] = typedView(buffer, start, count, Uint16Array);
    else if (d.dtype === 'u8') arrays[d.name] = typedView(buffer, start, count, Uint8Array);
    else throw new Error(`Неподдержанный dtype ${d.dtype}`);
  }
  return { arrays, meta: header.meta, header };
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, '0')).join('');
}
