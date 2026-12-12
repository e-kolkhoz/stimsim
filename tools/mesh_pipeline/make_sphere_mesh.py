#!/usr/bin/env python3
"""Генерация тестовых сеток концентрических сфер в формате STIMSIM1."""
import argparse
from pathlib import Path

import gmsh
import numpy as np

from stimsim_bin import write_stimsim_bin

TISSUES = [
    {"id": 1, "name": "brain_avg", "sigma": 0.33},
    {"id": 2, "name": "csf", "sigma": 1.65},
    {"id": 3, "name": "skull", "sigma": 0.01},
    {"id": 4, "name": "skin", "sigma": 0.465},
]
RADII_MM = [80.0, 83.0, 89.0, 95.0]


def extract_gmsh_mesh(volume_layers):
    tags, coords, _ = gmsh.model.mesh.getNodes()
    tags = np.asarray(tags, dtype=np.uint64)
    coords = np.asarray(coords, dtype=np.float64).reshape(-1, 3)
    order = np.argsort(tags)
    sorted_tags = tags[order]
    nodes = coords[order]
    remap = {int(tag): i for i, tag in enumerate(sorted_tags)}

    tets = []
    tet_tissue = []
    for volume_tag, tissue_id in volume_layers:
        types, _, conn = gmsh.model.mesh.getElements(3, volume_tag)
        for etype, c in zip(types, conn):
            if etype != 4:  # только 4-узловые тетраэдры
                continue
            arr = np.asarray(c, dtype=np.uint64).reshape(-1, 4)
            for row in arr:
                tets.append([remap[int(x)] for x in row])
                tet_tissue.append(tissue_id)
    return nodes.astype(np.float32), np.asarray(tets, dtype=np.uint32), np.asarray(tet_tissue, dtype=np.uint8)


def make_layered(output, h):
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 1)
    gmsh.model.add("layered-sphere")
    spheres = [gmsh.model.occ.addSphere(0, 0, 0, r) for r in RADII_MM]
    gmsh.model.occ.synchronize()
    gmsh.model.occ.fragment([(3, s) for s in spheres], [])
    gmsh.model.occ.synchronize()
    gmsh.option.setNumber("Mesh.CharacteristicLengthMin", h)
    gmsh.option.setNumber("Mesh.CharacteristicLengthMax", h)
    gmsh.option.setNumber("Mesh.Algorithm3D", 1)
    gmsh.model.mesh.generate(3)
    gmsh.model.mesh.optimize("Netgen")
    vols = gmsh.model.getEntities(3)
    if len(vols) != 4:
        raise RuntimeError(f"expected 4 fragment volumes, got {len(vols)}")
    # После fragment объёмы сохраняют порядок от центра наружу; проверяем по массе.
    masses = [gmsh.model.occ.getMass(3, tag) for _, tag in vols]
    expected = []
    r0 = 0.0
    for r1 in RADII_MM:
        expected.append(4.0 / 3.0 * np.pi * (r1**3 - r0**3))
        r0 = r1
    volume_layers = []
    used = set()
    for tissue_id, target in enumerate(expected, start=1):
        candidates = [(abs(masses[i] - target) / target, i) for i in range(4) if i not in used]
        _, best = min(candidates)
        if abs(masses[best] - target) / target > 0.02:
            raise RuntimeError(f"cannot match layer {tissue_id}: mass {masses[best]}, expected {target}")
        used.add(best)
        volume_layers.append((vols[best][1], tissue_id))
    nodes, tets, tissue = extract_gmsh_mesh(volume_layers)
    gmsh.finalize()
    return nodes, tets, tissue


def make_homogeneous(output, h):
    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 1)
    gmsh.model.add("homogeneous-sphere")
    tag = gmsh.model.occ.addSphere(0, 0, 0, RADII_MM[-1])
    gmsh.model.occ.synchronize()
    gmsh.option.setNumber("Mesh.CharacteristicLengthMin", h)
    gmsh.option.setNumber("Mesh.CharacteristicLengthMax", h)
    gmsh.option.setNumber("Mesh.Algorithm3D", 1)
    gmsh.model.mesh.generate(3)
    gmsh.model.mesh.optimize("Netgen")
    nodes, tets, tissue = extract_gmsh_mesh([(tag, 1)])
    gmsh.finalize()
    return nodes, tets, tissue


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("output")
    ap.add_argument("--kind", choices=["layered", "homogeneous"], default="layered")
    ap.add_argument("--h", type=float, default=4.0, help="размер элемента, мм")
    args = ap.parse_args()
    if args.kind == "layered":
        nodes, tets, tissue = make_layered(args.output, args.h)
    else:
        nodes, tets, tissue = make_homogeneous(args.output, args.h)
    meta = {
        "tissues": TISSUES,
        "geometry": {"kind": args.kind, "radii_mm": RADII_MM, "characteristic_length_mm": args.h},
        "units": {"nodes": "mm", "sigma": "S/m"},
    }
    write_stimsim_bin(args.output, {
        "nodes": nodes,
        "tets": tets,
        "tet_tissue": tissue,
    }, meta)
    print(f"wrote {args.output}: nodes={len(nodes)} tets={len(tets)} size={Path(args.output).stat().st_size/1e6:.2f} MiB")


if __name__ == "__main__":
    main()
