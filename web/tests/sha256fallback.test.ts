import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { sha256Hex } from '../src/core/stimsimBin';

describe('sha256Hex фолбэк без crypto.subtle', () => {
  it('совпадает с эталоном для пустого и короткого буфера', async () => {
    const saved = globalThis.crypto;
    // @ts-expect-error намеренно удаляем crypto
    delete globalThis.crypto;
    try {
      expect(await sha256Hex(new ArrayBuffer(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
      expect(await sha256Hex(new TextEncoder().encode('abc').buffer)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    } finally {
      globalThis.crypto = saved;
    }
  });
  it('совпадает с sha256 реального бандла головы', async () => {
    const saved = globalThis.crypto;
    // @ts-expect-error намеренно удаляем crypto
    delete globalThis.crypto;
    try {
      const buf = readFileSync('public/assets/head-v1.0.bin');
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      expect(await sha256Hex(ab)).toBe('231c8512e3d5389a3e224165bb1bd1e2997e944d4cb861258984854015e57fe0');
    } finally {
      globalThis.crypto = saved;
    }
  });
});
