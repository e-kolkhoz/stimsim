#!/usr/bin/env python3
"""Независимая numpy/scipy-сборка P1 FEM для сверки Rust-солвера."""
import argparse
import json
from pathlib import Path

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

from stimsim_bin import read_stimsim_bin


def tetra_matrices(nodes_mm, tets, sigma):
    x = nodes_mm.astype(np.float64) * 1e-3
    x0 = x[tets[:, 0]]
    x1 = x[tets[:, 1]]
    x2 = x[tets[:, 2]]
    x3 = x[tets[:, 3]]
    m = np.empty((len(tets), 3, 3), dtype=np.float64)
    m[:, :, 0] = x1 - x0
    m[:, :, 1] = x2 - x0
    m[:, :, 2] = x3 - x0
    det = np.linalg.det(m)
    invm = np.linalg.inv(m)
    g = np.empty((len(tets), 4, 3), dtype=np.float64)
    g[:, 1, :] = invm[:, 0, :]
    g[:, 2, :] = invm[:, 1, :]
    g[:, 3, :] = invm[:, 2, :]
    g[:, 0, :] = -(g[:, 1, :] + g[:, 2, :] + g[:, 3, :])
    vol = np.abs(det) / 6.0
    ke = np.empty((len(tets), 4, 4), dtype=np.float64)
    for a in range(4):
        for b in range(4):
            ke[:, a, b] = sigma * vol * np.sum(g[:, a, :] * g[:, b, :], axis=1)
    return ke, vol, g


def assemble_neumann(mesh_file, meta_file):
    arrays, meta, _ = read_stimsim_bin(mesh_file)
    nodes = arrays["nodes"].astype(np.float64)
    tets = arrays["tets"].astype(np.int64)
    sig_by_id = {t["id"]: t["sigma"] for t in meta["tissues"]}
    sigma = np.array([sig_by_id[int(x)] for x in arrays["tet_tissue"]], dtype=np.float64)
    with open(meta_file) as f:
        solmeta = json.load(f)

    nn = len(nodes)
    used = np.zeros(nn, dtype=bool)
    for el in solmeta["electrodes"]:
        for tri in el["triangles"]:
            used[np.asarray(tri, dtype=np.int64)] = True
    ground = int(np.flatnonzero(~used)[0])

    ke, _, _ = tetra_matrices(nodes, tets, sigma)
    ii = np.repeat(tets, 4).ravel()
    jj = np.tile(tets, (1, 4)).ravel()
    vv = ke.ravel()
    keep = (ii != ground) & (jj != ground)
    ii = np.r_[ii[keep], ground]
    jj = np.r_[jj[keep], ground]
    vv = np.r_[vv[keep], 1.0]
    a = sp.coo_matrix((vv, (ii, jj)), shape=(nn, nn)).tocsr()
    rhs = np.zeros(nn)

    x = nodes * 1e-3
    for el in solmeta["electrodes"]:
        tris = np.asarray(el["triangles"], dtype=np.int64)
        p0 = x[tris[:, 0]]
        p1 = x[tris[:, 1]]
        p2 = x[tris[:, 2]]
        areas = 0.5 * np.linalg.norm(np.cross(p1 - p0, p2 - p0), axis=1)
        total = areas.sum()
        q = el["current_a"] / total
        for tri, area in zip(tris, areas):
            rhs[tri] += q * area / 3.0
    rhs[ground] = 0.0
    return a, rhs, ground


def compare(mesh_file, meta_file, phi_file):
    a, rhs, ground = assemble_neumann(mesh_file, meta_file)
    phi = spla.spsolve(a, rhs)
    rust = np.fromfile(phi_file, dtype="<f8")
    if len(rust) != len(phi):
        raise AssertionError(f"phi length mismatch: scipy {len(phi)}, rust {len(rust)}")
    diff = np.max(np.abs(phi - rust)) / np.max(np.abs(phi))
    print(f"scipy_compare: ground={ground} maxabs_phi={np.max(np.abs(phi)):.9e} rel_max_diff={diff:.6e}")
    assert diff < 1e-5, diff
    return diff


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mesh")
    ap.add_argument("meta")
    ap.add_argument("phi")
    args = ap.parse_args()
    compare(args.mesh, args.meta, args.phi)


if __name__ == "__main__":
    main()
