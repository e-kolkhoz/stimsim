#!/usr/bin/env python3
"""Создание manifest model.json для бинарной сетки STIMSIM1."""
import argparse
import hashlib
import json
from pathlib import Path

from stimsim_bin import read_stimsim_bin

ROLE_RU = {
    "brain_avg": ("gm", "мозг (усреднённый)", "#b7b7c8"),
    "csf": ("csf", "ликвор", "#4aa3df"),
    "skull": ("skull", "череп", "#d8d0b8"),
    "skin": ("skin", "кожа", "#c98f72"),
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mesh")
    ap.add_argument("landmarks")
    ap.add_argument("output")
    args = ap.parse_args()
    mesh_path = Path(args.mesh)
    arrays, meta, _ = read_stimsim_bin(mesh_path)
    with open(args.landmarks) as f:
        landmarks = json.load(f)
    tissues = []
    for t in meta["tissues"]:
        role, name_ru, color = ROLE_RU.get(t["name"], ("other", t["name"], "#888888"))
        tissues.append({
            "id": t["id"],
            "name": t["name"],
            "name_ru": name_ru,
            "sigma": t["sigma"],
            "color": color,
            "role": role,
        })
    data = mesh_path.read_bytes()
    doc = {
        "model_version": "0.0-sphere",
        "name": "Четырёхслойная тестовая сфера",
        "source": "Аналитическая тестовая модель StimSim, сгенерированная gmsh",
        "license": "Apache-2.0",
        "mesh": mesh_path.name,
        "sha256": hashlib.sha256(data).hexdigest(),
        "n_nodes": int(arrays["nodes"].shape[0]),
        "n_tets": int(arrays["tets"].shape[0]),
        "tissues": tissues,
        "landmarks": landmarks,
        "rois": [],
    }
    with open(args.output, "w") as f:
        json.dump(doc, f, ensure_ascii=False, indent=2)
    print(f"wrote {args.output}: sha256={doc['sha256'][:12]} nodes={doc['n_nodes']} tets={doc['n_tets']}")


if __name__ == "__main__":
    main()
