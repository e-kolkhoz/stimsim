import { parseStimsimBin, sha256Hex } from './stimsimBin';
import type { MeshBundle, ModelManifest } from './types';

export async function loadModel(base = '/assets/'): Promise<MeshBundle> {
  const manifest = (await (await fetch(`${base}model.json`)).json()) as ModelManifest;
  const buffer = await (await fetch(`${base}${manifest.mesh}`)).arrayBuffer();
  const sha = await sha256Hex(buffer.slice(0));
  if (sha !== manifest.sha256) {
    throw new Error(`sha256 сетки не совпадает: ${sha.slice(0, 12)} != ${manifest.sha256.slice(0, 12)}`);
  }
  const parsed = parseStimsimBin(buffer);
  const nodes = parsed.arrays.nodes as Float32Array;
  const tets = parsed.arrays.tets as Uint32Array;
  const tetTissue = parsed.arrays.tet_tissue as Uint8Array;
  const tissueSigma = new Float32Array(256);
  for (const t of manifest.tissues) tissueSigma[t.id] = t.sigma;
  return { manifest, nodes, tets, tetTissue, tissueSigma };
}
