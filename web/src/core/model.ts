import { parseStimsimBin, sha256Hex } from './stimsimBin';
import type { MeshBundle, ModelManifest } from './types';

export async function loadModel(base = import.meta.env.BASE_URL + 'assets/'): Promise<MeshBundle> {
  const params = new URLSearchParams(window.location.search);
  const modelName = params.get('model') ?? 'head';
  const manifestFile = modelName === 'sphere' ? 'model-sphere.json' : modelName === 'head' ? 'model-head.json' : `${modelName}.json`;
  const manifest = (await (await fetch(`${base}${manifestFile}`)).json()) as ModelManifest;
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
  const roiSurfaces: MeshBundle['roiSurfaces'] = {};
  for (const [name, arr] of Object.entries(parsed.arrays)) {
    const m = name.match(/^roi_surf_(.+)_(verts|tris|normals)$/);
    if (m) {
      roiSurfaces[m[1]] ??= { verts: new Float32Array(), tris: new Uint32Array() };
      if (m[2] === 'verts') roiSurfaces[m[1]].verts = arr as Float32Array;
      else if (m[2] === 'tris') roiSurfaces[m[1]].tris = arr as Uint32Array;
      else roiSurfaces[m[1]].normals = arr as Float32Array;
    }
  }
  return {
    manifest, nodes, tets, tetTissue, tissueSigma,
    tetRoi: parsed.arrays.tet_roi as Uint16Array | undefined,
    cortexVerts: parsed.arrays.cortex_verts as Float32Array | undefined,
    cortexVertsRaw: (parsed.arrays.cortex_verts_raw as Float32Array | undefined) ?? (parsed.arrays.cortex_verts as Float32Array | undefined),
    cortexTris: parsed.arrays.cortex_tris as Uint32Array | undefined,
    cortexNormals: parsed.arrays.cortex_normals as Float32Array | undefined,
    cortexRoi: parsed.arrays.cortex_roi as Uint16Array | undefined,
    tetFunctional: parsed.arrays.tet_functional as Uint16Array | undefined,
    cortexFunctional: parsed.arrays.cortex_functional as Uint16Array | undefined,
    cortexLeft: parsed.arrays.cortex_left as Uint8Array | undefined,
    roiSurfaces,
  };
}
