#!/usr/bin/env python3
"""Оффлайн-пайплайн анатомической модели NYHead для StimSim.

Координаты результата — MNI, мм. Допущения описаны в README и model.json.
"""
import argparse
import contextlib
import hashlib
import json
import os
import pickle
import resource
import subprocess
import sys
import time
from pathlib import Path

import h5py
import meshio
import nibabel as nib
import numpy as np
import scipy.ndimage as ndi
import scipy.sparse as sp
import scipy.sparse.csgraph as csg
from numpy.linalg import inv

from cortical_atlas import extend_atlas

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/nyhead"
ATLAS = ROOT / "data/raw/atlases"
WORK = ROOT / "data/work"
OUT = ROOT / "web/public/assets"

TISSUES = [
    {"id": 1, "name": "skin", "sigma": 0.465},
    {"id": 2, "name": "bone", "sigma": 0.010},
    {"id": 3, "name": "csf", "sigma": 1.654},
    {"id": 4, "name": "gm", "sigma": 0.275},
    {"id": 5, "name": "wm", "sigma": 0.126},
    {"id": 7, "name": "torso", "sigma": 0.30},
]

ROI_TABLE = [
    (1, "dlpfc_L", "ДЛПФК левая", "cortical", "Harvard-Oxford cortical", "L", "#3ba7ff"),
    (2, "dlpfc_R", "ДЛПФК правая", "cortical", "Harvard-Oxford cortical", "R", "#3ba7ff"),
    (3, "precentral_L", "Предцентральная извилина левая", "cortical", "Harvard-Oxford cortical", "L", "#58d68d"),
    (4, "precentral_R", "Предцентральная извилина правая", "cortical", "Harvard-Oxford cortical", "R", "#58d68d"),
    (5, "sfg_L", "Верхняя лобная извилина левая", "cortical", "Harvard-Oxford cortical", "L", "#8e6ee8"),
    (6, "sfg_R", "Верхняя лобная извилина правая", "cortical", "Harvard-Oxford cortical", "R", "#8e6ee8"),
    (7, "ofc_L", "Орбитофронтальная кора левая", "cortical", "Harvard-Oxford cortical", "L", "#e887c5"),
    (8, "ofc_R", "Орбитофронтальная кора правая", "cortical", "Harvard-Oxford cortical", "R", "#e887c5"),
    (9, "frontal_pole_L", "Лобный полюс левый", "cortical", "Harvard-Oxford cortical", "L", "#f0b35e"),
    (10, "frontal_pole_R", "Лобный полюс правый", "cortical", "Harvard-Oxford cortical", "R", "#f0b35e"),
    (11, "amygdala_L", "Миндалевидное тело левое", "subcortical", "Harvard-Oxford subcortical", "L", "#ff5533"),
    (12, "amygdala_R", "Миндалевидное тело правое", "subcortical", "Harvard-Oxford subcortical", "R", "#ff5533"),
    (13, "hippocampus_L", "Гиппокамп левый", "subcortical", "Harvard-Oxford subcortical", "L", "#e8c33a"),
    (14, "hippocampus_R", "Гиппокамп правый", "subcortical", "Harvard-Oxford subcortical", "R", "#e8c33a"),
    (15, "thalamus_L", "Таламус левый", "subcortical", "Harvard-Oxford subcortical", "L", "#42d4f4"),
    (16, "thalamus_R", "Таламус правый", "subcortical", "Harvard-Oxford subcortical", "R", "#42d4f4"),
    (17, "caudate_L", "Хвостатое ядро левое", "subcortical", "Harvard-Oxford subcortical", "L", "#b278e8"),
    (18, "caudate_R", "Хвостатое ядро правое", "subcortical", "Harvard-Oxford subcortical", "R", "#b278e8"),
    (19, "putamen_L", "Скорлупа левая", "subcortical", "Harvard-Oxford subcortical", "L", "#7ee86e"),
    (20, "putamen_R", "Скорлупа правая", "subcortical", "Harvard-Oxford subcortical", "R", "#7ee86e"),
    (21, "pallidum_L", "Бледный шар левый", "subcortical", "Harvard-Oxford subcortical", "L", "#e87e7e"),
    (22, "pallidum_R", "Бледный шар правый", "subcortical", "Harvard-Oxford subcortical", "R", "#e87e7e"),
    (23, "accumbens_L", "Прилежащее ядро левое", "subcortical", "Harvard-Oxford subcortical", "L", "#f49ac1"),
    (24, "accumbens_R", "Прилежащее ядро правое", "subcortical", "Harvard-Oxford subcortical", "R", "#f49ac1"),
    (25, "brainstem", "Ствол мозга", "subcortical", "Harvard-Oxford subcortical", "", "#ffffff"),
    (26, "cerebellum", "Мозжечок", "subcortical", "AAL3", "", "#ff9f1c"),
    (27, "hypothalamus", "Гипоталамус", "subcortical", "FSL OMM-1", "", "#f56a9a"),
    (28, "pituitary", "Гипофиз", "subcortical", "FSL OMM-1 (турецкое седло)", "", "#ff7eb6"),
    (29, "corpus_callosum", "Мозолистое тело", "subcortical", "Talairach ∩ WM", "", "#e6de9c"),
]
ROI_BY_KEY = {x[1]: x[0] for x in ROI_TABLE}
ROI_META = {x[0]: {"key": x[1], "name_ru": x[2], "group": x[3], "source": x[4], "hemisphere": x[5], "color": x[6]} for x in ROI_TABLE}
CORTICAL_IDS = set(range(1, 11))
SUBCORTICAL_IDS = set(range(11, 30))


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def mem_gb():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024 / 1024


def cache_path(name, preset, res):
    return WORK / f"head_{preset}_{res:g}_{name}"


def load_mask(name):
    im = nib.load(RAW / f"{name}.nii")
    return np.asanyarray(im.dataobj) > 0.5, im.affine


def stage_labels(res, force=False):
    path = cache_path("labels.npz", "x", res)
    if path.exists() and not force:
        z = np.load(path)
        return z["labels"], z["affine"], cache_info(z)
    log("labels: чтение 6 масок NYHead")
    names = ["csf", "bone", "gray", "white", "skin", "air"]
    ids = {"csf": 3, "bone": 2, "gray": 4, "white": 5, "skin": 1, "air": 0}
    masks = {}
    affine = None
    for n in names:
        masks[n], affine = load_mask(n)
    shape = masks["csf"].shape
    total_overlap = 0
    labels0 = np.zeros(shape, dtype=np.uint8)
    # Низкоприоритетные сначала, затем перезаписываются более приоритетными.
    for n in reversed(names):
        labels0[masks[n]] = ids[n]
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            total_overlap += int(np.count_nonzero(masks[a] & masks[b]))
    info = {"overlap_voxels": total_overlap, "source_shape": shape}
    if abs(res - 0.5) < 1e-9:
        labels = labels0
    elif abs(res - 1.0) < 1e-9:
        log("labels: даунсэмплинг 2x2x2 большинством голосов")
        sx, sy, sz = [x - x % 2 for x in shape]
        a = labels0[:sx, :sy, :sz]
        blocks = a.reshape(sx // 2, 2, sy // 2, 2, sz // 2, 2).transpose(0, 2, 4, 1, 3, 5).reshape(-1, 8)
        counts = np.zeros((blocks.shape[0], 8), dtype=np.uint8)
        for j in range(8):
            v = blocks[:, j]
            for lab in range(1, 8):
                counts[v == lab, lab] += 1
        mx = counts.max(axis=1)
        flat = np.zeros(blocks.shape[0], dtype=np.uint8)
        # При ничьей побеждает приоритет csf,bone,gm,wm,skin; torso здесь ещё нет.
        for lab in [3, 2, 4, 5, 1, 7]:
            sel = (flat == 0) & (counts[:, lab] == mx) & (mx > 0)
            flat[sel] = lab
        labels = flat.reshape(sx // 2, sy // 2, sz // 2)
        info["downsampled_shape"] = labels.shape
    else:
        raise ValueError("поддерживаются только --res 1.0 и --res 0.5")

    # Кадрирование пустых полей. По нижней границе z поля не оставляем: там стыкуется торс.
    idx = np.array(np.nonzero(labels))
    lo = idx.min(axis=1)
    hi = idx.max(axis=1)
    xs = max(0, lo[0] - 1); xe = min(labels.shape[0], hi[0] + 2)
    ys = max(0, lo[1] - 1); ye = min(labels.shape[1], hi[1] + 2)
    zs = lo[2]; ze = min(labels.shape[2], hi[2] + 2)
    labels = labels[xs:xe, ys:ye, zs:ze].copy()
    # affine центров вокселей исходной/даунсэмплированной сетки. Базовая сетка 0.5 мм.
    base_trans = affine[:3, 3].copy()
    origin_down = base_trans + (res - 0.5) / 2.0
    origin_crop = origin_down + res * np.array([xs, ys, zs])
    aff = np.eye(4)
    aff[:3, :3] = np.diag([res, res, res])
    aff[:3, 3] = origin_crop
    info.update({"crop_start": [int(xs), int(ys), int(zs)], "shape": list(labels.shape), "counts": {str(i): int(np.count_nonzero(labels == i)) for i in range(8)}})
    np.savez(path, labels=labels, affine=aff, info_json=json.dumps(info))
    log(f"labels: shape={labels.shape}, перекрытий={total_overlap}, mem={mem_gb():.1f} ГБ")
    return labels, aff, info


def cache_info(z):
    x = z["info_json"]
    if getattr(x, "shape", None) == ():
        return json.loads(str(x.item()))
    return json.loads(x.tobytes().decode().rstrip("\x00"))


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def ellipse_structure(rx, ry):
    rx = max(1, int(np.ceil(rx)))
    ry = max(1, int(np.ceil(ry)))
    y, x = np.ogrid[-ry:ry + 1, -rx:rx + 1]
    e = (x / max(rx, 1e-9)) ** 2 + (y / max(ry, 1e-9)) ** 2 <= 1.0
    return e.T.astype(bool)


def stage_torso(labels, affine, res, force=False):
    path = cache_path("torso.npz", "x", res)
    if path.exists() and not force:
        z = np.load(path)
        return z["labels"], z["affine"], cache_info(z)
    log("torso: синтетическое продолжение плеч")
    nz = int(round(100.0 / res))
    m0 = labels[:, :, 0] != 0
    xpad = int(round(120.0 / res))
    ypad = int(round(50.0 / res))
    nx, ny = labels.shape[:2]
    m0p = np.zeros((nx + 2 * xpad, ny + 2 * ypad), dtype=bool)
    m0p[xpad:xpad + nx, ypad:ypad + ny] = m0
    ext = np.zeros(m0p.shape + (nz,), dtype=np.uint8)
    structs = {}
    for iz in range(nz):
        d = (iz + 1) * res
        ss = float(smoothstep(d / 70.0))
        rx, ry = 110.0 * ss / res, 40.0 * ss / res
        key = (int(np.ceil(rx)), int(np.ceil(ry)))
        if key not in structs:
            structs[key] = ellipse_structure(rx, ry)
        ext[:, :, nz - 1 - iz] = ndi.binary_dilation(m0p, structure=structs[key]) * 7
    labp = np.zeros(m0p.shape + (labels.shape[2],), dtype=np.uint8)
    labp[xpad:xpad + nx, ypad:ypad + ny, :] = labels
    out = np.concatenate([ext, labp], axis=2)
    aff = affine.copy()
    aff[0, 3] -= xpad * res
    aff[1, 3] -= ypad * res
    aff[2, 3] -= nz * res
    # Связность прилегания: первая исходная плоскость и последняя плоскость расширения должны пересекаться по xy.
    contact = int(np.count_nonzero((out[:, :, nz - 1] != 0) & (out[:, :, nz] != 0)))
    if contact == 0:
        raise RuntimeError("torso extension не прилегает к нижнему срезу")
    counts = {str(i): int(np.count_nonzero(out == i)) for i in range(8)}
    info = {"extension_slices": nz, "contact_voxels": contact, "shape": list(out.shape), "counts": counts, "torso_litres": counts.get("7", 0) * res ** 3 / 1e6}
    np.savez(path, labels=out, affine=aff, info_json=json.dumps(info))
    log(f"torso: shape={out.shape}, контакт={contact} вокселей, torso={info['torso_litres']:.2f} л")
    return out, aff, info


@contextlib.contextmanager
def redirect_fd_stdout(path):
    with open(path, "w") as f:
        oldout, olderr = os.dup(1), os.dup(2)
        os.dup2(f.fileno(), 1)
        os.dup2(f.fileno(), 2)
        try:
            yield
        finally:
            os.dup2(oldout, 1)
            os.dup2(olderr, 2)
            os.close(oldout)
            os.close(olderr)


def stage_mesh(labels, affine, res, preset, force=False):
    path = cache_path("mesh.npz", preset, res)
    if path.exists() and not force:
        z = np.load(path)
        return z["points"], z["tets"], z["tet_tissue"], cache_info(z)
    import pygalmesh
    scale = 1.0 if preset == "default" else 1.6
    # skin/wm/torso намеренно грубее минимального анатомического разрешения:
    # bone/csf/gm по ТЗ не укрупняем, а без укрупнения крупных однородных областей
    # бандл превышает 25 МБ.
    sizes = {1: 7.0 * scale, 2: 2.5 * scale, 3: 2.0 * scale, 4: 3.0 * scale, 5: 5.0 * scale, 7: 16.0 * scale}
    if res != 1.0:
        sizes = {k: v * res for k, v in sizes.items()}
    log(f"mesh: pygalmesh preset={preset}, sizes={sizes}, mem до={mem_gb():.1f} ГБ")
    t0 = time.time()
    mesh_log = WORK / f"pygalmesh_{preset}_{res:g}.log"
    with redirect_fd_stdout(mesh_log):
        mesh = pygalmesh.generate_from_array(
            labels.astype(np.uint8),
            (float(res), float(res), float(res)),
            max_cell_circumradius=sizes,
            max_radius_surface_delaunay_ball=3.0 * res,
            max_facet_distance=0.8 * res,
            odt=False,
            lloyd=False,
            perturb=True,
            exude=True,
            verbose=True,
        )
    elapsed = time.time() - t0
    tet_block = next(c for c in mesh.cells if c.type == "tetra")
    tets = tet_block.data.astype(np.uint32)
    refs_raw = mesh.cell_data_dict["medit:ref"]["tetra"].astype(np.uint8)
    # pygalmesh координирует в индексной системе входного массива; переводим в MNI мм.
    pts = (affine[:3, :3] @ mesh.points.T).T + affine[:3, 3]
    # CGAL перенумеровывает несмежные label'ы (torso 7 -> 6). Восстанавливаем ID
    # по моде исходного label-объёма в центроидах тетраэдров.
    remap_refs = {}
    for ref in np.unique(refs_raw):
        ids0 = np.flatnonzero(refs_raw == ref)
        sel = ids0[np.linspace(0, len(ids0) - 1, min(500, len(ids0))).astype(int)]
        cen = pts[tet_block.data[sel].astype(np.int64)].mean(axis=1)
        ii = np.floor((cen - affine[:3, 3]) / np.diag(affine)[:3]).astype(int)
        valid = np.all((ii >= 0) & (ii < labels.shape), axis=1)
        vals = labels[ii[valid, 0], ii[valid, 1], ii[valid, 2]]
        vals = vals[vals != 0]
        if vals.size:
            u, c = np.unique(vals, return_counts=True)
            remap_refs[int(ref)] = int(u[np.argmax(c)])
    if remap_refs and any(k != v for k, v in remap_refs.items()):
        refs = np.vectorize(lambda x: remap_refs.get(int(x), 0), otypes=[np.uint8])(refs_raw)
        log(f"mesh: восстановлена нумерация тканей pygalmesh {remap_refs}")
    else:
        refs = refs_raw
    keep = refs != 0
    if not np.all(keep):
        log(f"mesh: удаляю {np.count_nonzero(~keep)} тетов с ref=0")
        tets = tets[keep]
        refs = refs[keep]
    # Переупаковка узлов, чтобы не тащить узлы только поверхностных/удалённых элементов.
    used = np.unique(tets.reshape(-1))
    remap = np.zeros(used.max() + 1, dtype=np.uint32)
    remap[used] = np.arange(len(used), dtype=np.uint32)
    points = pts[used].astype(np.float64)
    tets = remap[tets]
    n0 = len(points)
    # Связность через общие грани, без Python-цикла по всем граням.
    log("mesh: проверка объёмов и связности")
    v = points[tets]
    vol = np.einsum("ij,ij->i", np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]), v[:, 3] - v[:, 0]) / 6.0
    bad = np.abs(vol) <= 1e-6
    nbad = int(np.count_nonzero(bad))
    if nbad:
        # CGAL/exuding изредка оставляет численно вырожденные sliver-тетраэдры.
        # Их объём ниже порога разрешения 1 мм во много порядков; удаляем эти элементы
        # до FEM и повторно упаковываем узлы. В отчёте остаётся их число.
        log(f"mesh: удаляю {nbad} вырожденных sliver-тетраэдров из {len(tets)}")
        keep_t = ~bad
        tets = tets[keep_t]
        refs = refs[keep_t]
        used = np.unique(tets.reshape(-1))
        remap = np.zeros(used.max() + 1, dtype=np.uint32)
        remap[used] = np.arange(len(used), dtype=np.uint32)
        points = points[used]
        tets = remap[tets]
        n0 = len(points)
        v = points[tets]
        vol = np.einsum("ij,ij->i", np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]), v[:, 3] - v[:, 0]) / 6.0
    minvol = float(np.min(np.abs(vol)))
    if minvol <= 1e-6:
        raise RuntimeError(f"вырожденные тетраэдры остались после фильтрации: min volume {minvol}")
    faces = np.concatenate([
        tets[:, [0, 1, 2]], tets[:, [0, 1, 3]], tets[:, [0, 2, 3]], tets[:, [1, 2, 3]]
    ], axis=0)
    owner = np.tile(np.arange(len(tets), dtype=np.uint32), 4)
    fs = np.sort(faces, axis=1).astype(np.uint64)
    nn = max(2, n0)
    keys = (fs[:, 0] * nn + fs[:, 1]) * nn + fs[:, 2]
    order = np.argsort(keys, kind="stable")
    ks = keys[order]
    same = ks[1:] == ks[:-1]
    ii = owner[order[:-1][same]]
    jj = owner[order[1:][same]]
    if len(ii):
        graph = sp.coo_matrix((np.ones(len(ii), dtype=np.uint8), (ii, jj)), shape=(len(tets), len(tets))).tocsr()
        ncomp, comp_labels = csg.connected_components(graph, directed=False)
        ncomp = int(ncomp)
    else:
        ncomp = len(tets)
    if ncomp > 1:
        sizes = np.bincount(comp_labels)
        main_comp = int(np.argmax(sizes))
        keep_comp = comp_labels == main_comp
        ndrop = int(np.count_nonzero(~keep_comp))
        log(f"mesh: удаляю {ndrop} тетов мелких несвязных компонент (компонент было {ncomp})")
        tets = tets[keep_comp]
        refs = refs[keep_comp]
        used = np.unique(tets.reshape(-1))
        remap = np.zeros(used.max() + 1, dtype=np.uint32)
        remap[used] = np.arange(len(used), dtype=np.uint32)
        points = points[used]
        tets = remap[tets]
        n0 = len(points)
        v = points[tets]
        vol = np.einsum("ij,ij->i", np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]), v[:, 3] - v[:, 0]) / 6.0
        ncomp = 1
        info_note = {"pruned_isolated_tets": ndrop}
    else:
        info_note = {}

    volumes = {}
    for t in TISSUES:
        tid = t["id"]
        volumes[str(tid)] = float(np.sum(np.abs(vol[refs == tid])) / 1e6)
    # Приближённые двугранные углы по шести рёбрам.
    mins = np.full(len(tets), np.pi, dtype=np.float32)
    edges = [(0, 1, 2, 3), (0, 2, 1, 3), (0, 3, 1, 2), (1, 2, 0, 3), (1, 3, 0, 2), (2, 3, 0, 2)]
    for a, b, c, d in edges:
        pa, pb, pc, pd = v[:, a], v[:, b], v[:, c], v[:, d]
        e = pb - pa
        el = np.linalg.norm(e, axis=1, keepdims=True)
        ue = e / el
        vc = pc - pa - np.sum((pc - pa) * ue, axis=1, keepdims=True) * ue
        vd = pd - pa - np.sum((pd - pa) * ue, axis=1, keepdims=True) * ue
        dot = np.sum(vc * vd, axis=1) / np.maximum(np.linalg.norm(vc, axis=1) * np.linalg.norm(vd, axis=1), 1e-30)
        ang = np.arccos(np.clip(dot, -1, 1))
        mins = np.minimum(mins, ang.astype(np.float32))
    degs = np.degrees(mins)
    hist, edges_h = np.histogram(degs, bins=[0, 5, 10, 15, 20, 30, 40, 60, 90])
    info = {
        "mesh_seconds": elapsed,
        "mem_gb": mem_gb(),
        "n_nodes": int(len(points)),
        "n_tets": int(len(tets)),
        "n_components": ncomp,
        "min_volume_mm3": minvol,
        "removed_sliver_tets": nbad,
        "volumes_l": volumes,
        "min_dihedral_deg": float(degs.min()),
        "p1_dihedral_deg": float(np.percentile(degs, 1)),
        "median_dihedral_deg": float(np.percentile(degs, 50)),
        "dihedral_hist": {"bins": edges_h.tolist(), "counts": hist.astype(int).tolist()},
        "log": str(mesh_log),
        **info_note,
    }
    np.savez(path, points=points.astype(np.float32), tets=tets.astype(np.uint32), tet_tissue=refs.astype(np.uint8), info_json=json.dumps(info))
    log(f"mesh: nodes={len(points)}, tets={len(tets)}, comp={ncomp}, time={elapsed/60:.1f} мин, mem={mem_gb():.1f} ГБ")
    return points.astype(np.float32), tets.astype(np.uint32), refs.astype(np.uint8), info


def download_ho():
    d = ATLAS / "ho"
    d.mkdir(parents=True, exist_ok=True)
    out = {}
    for kind in ["cort", "sub"]:
        fn = f"HarvardOxford-{kind}-maxprob-thr25-1mm.nii.gz"
        p = d / fn
        if not p.exists():
            url = f"https://neurovault.org/media/images/262/{fn}"
            log(f"atlas: скачиваю {fn} с neurovault")
            subprocess.check_call(["curl", "-sL", "-o", str(p), url], stdout=subprocess.DEVNULL)
        out[kind] = p
    return out


def fetch_aal():
    os.environ.setdefault("NILEARN_DATA", str(ATLAS))
    try:
        from nilearn import datasets
        a = datasets.fetch_atlas_aal()
        return a.maps, list(a.labels), [int(x) for x in a.indices]
    except Exception as e:
        log(f"atlas: AAL недоступен, мозжечок пропущен: {e}")
        return None, [], []


def stage_roi_volume(labels, affine, res, force=False):
    path = cache_path("roivol.npz", "x", res)
    if path.exists() and not force:
        z = np.load(path)
        return z["roi_vol"], cache_info(z)
    log("roi: ресэмплинг атласов на сетку NYHead через affine")
    from nilearn.image import resample_to_img
    target = nib.Nifti1Image(np.zeros(labels.shape, dtype=np.uint8), affine)
    ho = download_ho()
    roi_vol = np.zeros(labels.shape, dtype=np.uint16)
    # Кора HO. File values: 1 frontal pole, 3 SFG, 4 MFG, 7 precentral, 25 frontal medial, 33 frontal orbital.
    cort = nib.load(str(ho["cort"]))
    cort_r = resample_to_img(cort, target, interpolation="nearest", force_resample=True)
    ca = np.rint(np.asanyarray(cort_r.dataobj)).astype(np.uint8)
    xx = affine[0, 0] * np.arange(labels.shape[0])[:, None, None] + affine[0, 3]
    left = xx < 0
    def put_cort(mask, key):
        roi_vol[(mask) & left] = ROI_BY_KEY[key + "_L"]
        roi_vol[(mask) & ~left] = ROI_BY_KEY[key + "_R"]
    put_cort(ca == 4, "dlpfc")
    put_cort(ca == 7, "precentral")
    put_cort(ca == 3, "sfg")
    put_cort((ca == 33) | (ca == 25), "ofc")
    put_cort(ca == 1, "frontal_pole")
    # Подкорка HO, file values 4/15 thalamus, 5/16 caudate, 6/17 putamen, 7/18 pallidum,
    # 8 brainstem, 9/19 hippocampus, 10/20 amygdala, 11/21 accumbens.
    sub = nib.load(str(ho["sub"]))
    sub_r = resample_to_img(sub, target, interpolation="nearest", force_resample=True)
    sa = np.rint(np.asanyarray(sub_r.dataobj)).astype(np.uint8)
    submap = {
        10: "amygdala_L", 20: "amygdala_R",
        9: "hippocampus_L", 19: "hippocampus_R",
        4: "thalamus_L", 15: "thalamus_R",
        5: "caudate_L", 16: "caudate_R",
        6: "putamen_L", 17: "putamen_R",
        7: "pallidum_L", 18: "pallidum_R",
        11: "accumbens_L", 21: "accumbens_R",
        8: "brainstem",
    }
    for val, key in submap.items():
        roi_vol[sa == val] = ROI_BY_KEY[key]
    aal_info = "ok"
    aal_file, aal_labels, aal_indices = fetch_aal()
    if aal_file:
        aal = nib.load(aal_file)
        aal_r = resample_to_img(aal, target, interpolation="nearest", force_resample=True)
        aa = np.rint(np.asanyarray(aal_r.dataobj)).astype(np.int32)
        cereb_vals = {idx for idx, name in zip(aal_indices, aal_labels) if name.startswith("Cerebellum") or name.startswith("Vermis")}
        roi_vol[np.isin(aa, list(cereb_vals))] = ROI_BY_KEY["cerebellum"]
    else:
        aal_info = "missing"
    # Три дополнительные структуры пишем только в незанятые воксели, чтобы не
    # менять ни один из 26 исходных ROI.
    hypo = nib.load(ATLAS / "omm1/Hypothalamus_OMM-1_1mm_01.nii.gz")
    hypo_r = resample_to_img(hypo, target, interpolation="nearest", force_resample=True)
    hd = np.asanyarray(hypo_r.dataobj)
    roi_vol[(hd > 0.5) & (roi_vol == 0)] = ROI_BY_KEY["hypothalamus"]
    pit = nib.load(ATLAS / "omm1/PituitaryGland_OMM-1_1mm_01.nii.gz")
    pit_r = resample_to_img(pit, target, interpolation="nearest", force_resample=True)
    pd = np.asanyarray(pit_r.dataobj)
    roi_vol[(pd > 0.5) & (roi_vol == 0)] = ROI_BY_KEY["pituitary"]
    tal_info = "ok"
    try:
        from nilearn import datasets
        tal = datasets.fetch_atlas_talairach(level_name="ba")
        tal_img = tal.maps
        tal_r = resample_to_img(tal_img, target, interpolation="nearest", force_resample=True)
        td = np.rint(np.asanyarray(tal_r.dataobj)).astype(np.int16)
        roi_vol[(td == 39) & (labels == 5) & (roi_vol == 0)] = ROI_BY_KEY["corpus_callosum"]
    except Exception as e:
        tal_info = f"missing: {e}"
        log(f"roi: Talairach недоступен, мозолистое тело пропущено: {e}")
    counts = {ROI_META[i]["key"]: int(np.count_nonzero(roi_vol == i)) for i in sorted(ROI_META)}
    info = {"counts_vox": counts, "aal": aal_info, "talairach": tal_info}
    np.savez(path, roi_vol=roi_vol, info_json=json.dumps(info))
    log(f"roi: готов volume, mem={mem_gb():.1f} ГБ")
    return roi_vol, info


def world_to_voxel(points, affine):
    return (inv(affine[:3, :3]) @ (points - affine[:3, 3]).T).T


def sample_nn(vol, points, affine):
    ij = np.rint(world_to_voxel(points, affine)).astype(int)
    out = np.zeros(len(points), dtype=vol.dtype)
    ok = np.all((ij >= 0) & (ij < np.array(vol.shape)), axis=1)
    if np.any(ok):
        out[ok] = vol[ij[ok, 0], ij[ok, 1], ij[ok, 2]]
    return out


def assign_tet_roi(points, tets, tet_tissue, roi_vol, affine):
    cent = points[tets].mean(axis=1)
    vals = sample_nn(roi_vol, cent, affine)
    out = np.zeros(len(tets), dtype=np.uint16)
    is_cort = np.isin(vals, list(CORTICAL_IDS))
    is_sub = np.isin(vals, list(SUBCORTICAL_IDS))
    out[(tet_tissue == 4) & is_cort] = vals[(tet_tissue == 4) & is_cort]
    gmwm = (tet_tissue == 4) | (tet_tissue == 5)
    sub_tissue = gmwm | ((vals == ROI_BY_KEY["pituitary"]) & (tet_tissue == 3))
    out[(out == 0) & sub_tissue & is_sub] = vals[(out == 0) & sub_tissue & is_sub]
    return out, cent


def simplify_mesh(verts, faces, max_faces=4000):
    if len(faces) <= max_faces:
        return verts.astype(np.float32), faces.astype(np.uint32)
    try:
        import fast_simplification
        v2, f2 = fast_simplification.simplify(verts.astype(np.float32), faces.astype(np.uint32), target_reduction=1 - max_faces / len(faces))
        return np.asarray(v2, dtype=np.float32), np.asarray(f2, dtype=np.uint32)
    except Exception as e:
        log(f"roi surf: fast_simplification не сработал ({e}); оставляю без децимации")
        return verts.astype(np.float32), faces.astype(np.uint32)


def stage_surfaces(labels, affine, roi_vol, res, force=False):
    path = cache_path("surfaces.npz", "x", res)
    if path.exists() and not force:
        return dict(np.load(path))
    log("surfaces: кора NYHead и поверхности ROI")
    arrays = {}
    with h5py.File(RAW / "sa_nyhead.mat", "r") as f:
        vc_smooth = np.asarray(f["sa/cortex75K/vc_smooth"], dtype=np.float32).T
        vc_raw = np.asarray(f["sa/cortex75K/vc"], dtype=np.float32).T
        vc = vc_smooth
        tri = (np.asarray(f["sa/cortex75K/tri"]).T.astype(np.int64) - 1).astype(np.uint32)
        normals = np.asarray(f["sa/cortex75K/normals"], dtype=np.float32).T
        in_ho = np.asarray(f["sa/cortex75K/in_HO"]).ravel().astype(np.uint16)
        ho_names = [f[x][()].tobytes().decode("utf-16le").strip("\x00") for x in f["sa/HO_labels"][0]]
    # Проверка направления: +2 мм должна чаще быть CSF/bone/skin, чем GM/WM.
    rng = np.random.default_rng(1)
    sel = rng.choice(len(vc), size=min(5000, len(vc)), replace=False)
    plus = sample_nn(labels, vc[sel] + 2.0 * normals[sel], affine)
    minus = sample_nn(labels, vc[sel] - 2.0 * normals[sel], affine)
    out_good = np.isin(plus, [2, 3, 1]).sum()
    in_good = np.isin(minus, [4, 5]).sum()
    plus_brain = np.isin(plus, [4, 5]).sum()
    minus_outer = np.isin(minus, [2, 3, 1]).sum()
    reverse = plus_brain > out_good and minus_outer > in_good
    if reverse:
        normals = -normals
        tri = tri[:, [0, 2, 1]]
        log("surfaces: нормали коры инвертированы")
    else:
        log(f"surfaces: нормали коры оставлены как в NYHead (+out {out_good}/{len(sel)}, +brain {plus_brain}/{len(sel)})")
    arrays["cortex_verts"] = vc.astype(np.float32)
    arrays["cortex_verts_raw"] = vc_raw.astype(np.float32)
    arrays["cortex_tris"] = tri.astype(np.uint32)
    arrays["cortex_normals"] = normals.astype(np.float32)
    # Корковые ROI берём из собственной разметки cortex75K/in_HO, а не из объёмной
    # растеризации: она смещена к бороздам и даёт мало вершин.
    ho_index = {name: i + 1 for i, name in enumerate(ho_names)}
    def hid(pat):
        return ho_index[[n for n in ho_names if pat in n][0]]
    cmap = {
        1: [hid("Left Middle Frontal Gyrus")],
        2: [hid("Right Middle Frontal Gyrus")],
        3: [hid("Left Precentral Gyrus")],
        4: [hid("Right Precentral Gyrus")],
        5: [hid("Left Superior Frontal Gyrus")],
        6: [hid("Right Superior Frontal Gyrus")],
        7: [hid("Left Frontal Orbital Cortex"), hid("Left Frontal Medial Cortex")],
        8: [hid("Right Frontal Orbital Cortex"), hid("Right Frontal Medial Cortex")],
        9: [hid("Left Frontal Pole")],
        10: [hid("Right Frontal Pole")],
    }
    croi = np.zeros(len(in_ho), dtype=np.uint16)
    for rid, ids in cmap.items():
        croi[np.isin(in_ho, ids)] = rid
    arrays["cortex_roi"] = croi
    log(f"cortex_roi: in_HO dlpfc_L={int((croi == 1).sum())} вершин, всего размечено {int((croi > 0).sum())}")
    from skimage.measure import marching_cubes
    for roi_id in sorted(SUBCORTICAL_IDS):
        meta = ROI_META[roi_id]
        key = meta["key"]
        mask = (roi_vol == roi_id).astype(np.float32)
        if not np.any(mask):
            log(f"roi surf {key}: пусто")
            continue
        small = int(mask.sum()) < 1000
        sigma = 0.6 if small else 1.0
        level = 0.35 if small else 0.5
        sm = ndi.gaussian_filter(mask, sigma=sigma)
        try:
            vv, ff, _, _ = marching_cubes(sm, level=level, spacing=(res, res, res))
        except Exception as e:
            log(f"roi surf {key}: marching_cubes не удался: {e}")
            continue
        vv = (affine[:3, :3] @ vv.T).T + affine[:3, 3]
        vv, ff = simplify_mesh(vv.astype(np.float32), ff.astype(np.uint32), 4000)
        arrays[f"roi_surf_{key}_verts"] = vv.astype(np.float32)
        arrays[f"roi_surf_{key}_tris"] = ff.astype(np.uint32)
        log(f"roi surf {key}: vox={int(mask.sum())}, verts={len(vv)}, faces={len(ff)}")
    arrays["surface_info_json"] = np.frombuffer(json.dumps({"cortex_normal_check": {"plus_outer": int(out_good), "minus_gmwm": int(in_good), "reversed": bool(reverse)}}).encode(), dtype=np.uint8)
    np.savez(path, **arrays)
    log(f"surfaces: cortex={len(vc)} вершин, ROI surfaces готовы, mem={mem_gb():.1f} ГБ")
    return arrays


def extract_boundary(points, tets):
    faces = np.concatenate([
        tets[:, [0, 1, 2]], tets[:, [0, 1, 3]], tets[:, [0, 2, 3]], tets[:, [1, 2, 3]]
    ], axis=0)
    owner = np.tile(np.arange(len(tets), dtype=np.uint32), 4)
    fs = np.sort(faces, axis=1).astype(np.uint64)
    nn = max(2, len(points))
    keys = (fs[:, 0] * nn + fs[:, 1]) * nn + fs[:, 2]
    order = np.argsort(keys, kind="stable")
    ks = keys[order]
    counts = np.ones(len(ks), dtype=np.uint32)
    # Внешняя грань встречается один раз.
    starts = np.r_[True, ks[1:] != ks[:-1]]
    ends = np.r_[ks[:-1] != ks[1:], True]
    single_pos = np.flatnonzero(starts & ends)
    inds = order[single_pos]
    bf = faces[inds]
    bo = owner[inds]
    # Ориентация наружу от противоположной вершины тетраэдра.
    a, b, c = points[bf[:, 0]], points[bf[:, 1]], points[bf[:, 2]]
    cen = (a + b + c) / 3
    n = np.cross(b - a, c - a)
    tv = points[tets]
    tetcen = tv.mean(axis=1)[bo]
    flip = np.sum(n * (tetcen - cen), axis=1) > 0
    bf[flip] = bf[flip][:, [0, 2, 1]]
    n[flip] *= -1
    area = np.linalg.norm(n, axis=1) / 2
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-30)
    return bf.astype(np.uint32), cen.astype(np.float32), n.astype(np.float32), area.astype(np.float32)


def closest_point_triangles(p, a, b, c):
    # Реализация closest point triangle из Christer Ericson, векторно по кандидатам.
    ab = b - a; ac = c - a; ap = p - a
    d1 = np.sum(ab * ap, axis=1); d2 = np.sum(ac * ap, axis=1)
    out = a.copy()
    # Чтобы не усложнять редкий offline-путь, делаем компактный цикл по кандидатам.
    res = np.empty_like(a)
    for i in range(len(a)):
        aa, bb, cc = a[i], b[i], c[i]
        abv, acv, apv = bb - aa, cc - aa, p - aa
        d1v, d2v = float(abv @ apv), float(acv @ apv)
        if d1v <= 0 and d2v <= 0:
            q = aa
        else:
            bp = p - bb; d3, d4 = float(abv @ bp), float(acv @ bp)
            if d3 >= 0 and d4 <= d3:
                q = bb
            else:
                cp = p - cc; d5, d6 = float(abv @ cp), float(acv @ cp)
                if d6 >= 0 and d5 <= d6:
                    q = cc
                else:
                    vc = d1v * d4 - d3 * d2v
                    if vc <= 0 and d1v >= 0 and d3 <= 0:
                        q = aa + abv * (d1v / (d1v - d3))
                    else:
                        vb = d5 * d2v - d1v * d6
                        if vb <= 0 and d2v >= 0 and d6 <= 0:
                            q = aa + acv * (d2v / (d2v - d6))
                        else:
                            va = d3 * d6 - d5 * d4
                            if va <= 0 and (d4 - d3) >= 0 and (d5 - d6) >= 0:
                                q = bb + (cc - bb) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)))
                            else:
                                den = 1.0 / (va + vb + vc)
                                q = aa + abv * (vb * den) + acv * (vc * den)
        res[i] = q
    return res


def project_landmarks(points, tets):
    from scipy.spatial import cKDTree
    bf, cen, normals, area = extract_boundary(points, tets)
    tree = cKDTree(cen)
    tri_pts = points[bf]

    def project_one(p):
        idx = tree.query(p, k=min(24, len(cen)))[1]
        q = closest_point_triangles(np.asarray(p, dtype=float), tri_pts[idx, 0], tri_pts[idx, 1], tri_pts[idx, 2])
        d = np.linalg.norm(q - p, axis=1)
        best = int(np.argmin(d))
        face = idx[best]
        near = tree.query_ball_point(cen[face], r=10.0)
        if near:
            ww = area[near]
            nn = (normals[near] * ww[:, None]).sum(axis=0) / max(ww.sum(), 1e-30)
        else:
            nn = normals[face]
        nn = nn / max(np.linalg.norm(nn), 1e-30)
        return q[best], nn, float(d[best])
    return project_one, bf


def stage_landmarks(points, tets, labels, affine, res, force=False):
    path = cache_path("landmarks.json", "x", res)
    if path.exists() and not force:
        return json.loads(path.read_text())
    log("landmarks: проекция 231 электрода и плеч на внешнюю поверхность")
    project_one, _ = project_landmarks(points, tets)
    data = json.loads((RAW / "electrodes_231.json").read_text())["electrodes"]
    names1020 = {"Fp1", "Fp2", "F7", "F3", "Fz", "F4", "F8", "T7", "C3", "Cz", "C4", "T8", "P7", "P3", "Pz", "P4", "P8", "O1", "O2"}
    landmarks = []
    maxshift = 0.0
    warnings = []
    for e in data:
        q, n, dist = project_one(np.array(e["xyz"], dtype=float))
        maxshift = max(maxshift, dist)
        if dist >= 2.0:
            warnings.append({"name": e["name"], "shift_mm": dist})
        landmarks.append({
            "name": e["name"],
            "xyz": [float(x) for x in q],
            "normal": [float(x) for x in n],
            "system": "10-20" if e["name"] in names1020 else "10-10",
            "group": "scalp",
        })
    # Плечи: верхняя точка torso рядом с x=±150,y=0, затем проекция.
    torso_coords = np.argwhere(labels == 7)
    if len(torso_coords):
        ptsw = (affine[:3, :3] @ torso_coords.T).T + affine[:3, 3]
        for side, sx in [("R", 150.0), ("L", -150.0)]:
            col = np.abs(ptsw[:, 1]) < 8
            if np.any(col):
                ii = np.flatnonzero(col)
                # Ближайшие по x столбцы, затем максимальный z.
                dx = np.abs(ptsw[ii, 0] - sx)
                bestx = ii[dx <= max(2.0, dx.min() + 1e-9)]
                p = ptsw[bestx[np.argmax(ptsw[bestx, 2])]]
            else:
                p = np.array([sx, 0.0, affine[2, 3] + 70])
            q, n, dist = project_one(p)
            landmarks.append({
                "name": f"shoulder_{side}",
                "name_ru": "Правое плечо" if side == "R" else "Левое плечо",
                "xyz": [float(x) for x in q],
                "normal": [float(x) for x in n],
                "system": "10-10",
                "group": "extracephalic",
            })
    doc = {"landmarks": landmarks, "max_shift_mm": maxshift, "warnings": warnings}
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    log(f"landmarks: {len(landmarks)} точек, max shift={maxshift:.2f} мм, warnings={len(warnings)}")
    return doc


def git_sha():
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, stderr=subprocess.DEVNULL).decode().strip()
    except Exception:
        return "unknown"


def tissue_manifest():
    role = {1: ("skin", "кожа", "#c98f72"), 2: ("skull", "череп", "#d8d0b8"), 3: ("csf", "ликвор", "#4aa3df"), 4: ("gm", "серое вещество", "#b7b7c8"), 5: ("wm", "белое вещество", "#eeeeee"), 7: ("skin", "синтетический торс/плечи", "#b98a73")}
    out = []
    for t in TISSUES:
        r, ru, col = role[t["id"]]
        out.append({"id": t["id"], "name": t["name"], "name_ru": ru, "sigma": t["sigma"], "color": col, "role": r})
    return out


def write_outputs(points, tets, tet_tissue, tet_roi, surfaces, landmarks_doc, roi_meta):
    sys.path.insert(0, str(Path(__file__).parent))
    from stimsim_bin import write_stimsim_bin
    OUT.mkdir(parents=True, exist_ok=True)
    arrays = {
        "nodes": points.astype(np.float32),
        "tets": tets.astype(np.uint32),
        "tet_tissue": tet_tissue.astype(np.uint8),
        "tet_roi": tet_roi.astype(np.uint16),
    }
    for k, v in surfaces.items():
        if k != "surface_info_json":
            arrays[k] = v
    meta = {
        "tissues": TISSUES,
        "units": "mm",
        "coordinate_space": "MNI",
        "pipeline": "build_head_model.py 1.2",
    }
    binpath = OUT / "head-v1.2.bin"
    write_stimsim_bin(binpath, arrays, meta)
    sha = hashlib.sha256(binpath.read_bytes()).hexdigest()
    rois = [{"id": rid, **meta2} for rid, meta2 in sorted(roi_meta.items())]
    doc = {
        "model_version": "1.2",
        "name": "Анатомическая модель головы ICBM-NY с синтетическими плечами",
        "source": "New York Head / ICBM-NY: Huang, Parra, Haufe (2016), NeuroImage, doi:10.1016/j.neuroimage.2015.12.019; https://parralab.org/nyhead",
        "license": "NYHead license (permissive, attribution required); ROI atlases Harvard-Oxford и AAL — см. их лицензии",
        "mesh": binpath.name,
        "sha256": sha,
        "n_nodes": int(len(points)),
        "n_tets": int(len(tets)),
        "tissues": tissue_manifest(),
        "landmarks": landmarks_doc["landmarks"],
        "rois": rois,
        "created_by": f"build_head_model.py 1.2 git:{git_sha()}",
        "notes_ru": [
            "Сегментация NYHead даунсэмплирована до 1 мм большинством голосов.",
            "Воздушные полости не мешируются: это отверстия с условием Неймана, физически эквивалентные изолятору.",
            "Ниже среза NYHead добавлен синтетический торс 100 мм с изотропной σ=0.30 См/м.",
            "Все проводимости изотропны и не зависят от частоты.",
            "Поверхность коры взята из NYHead cortex75K без повторного меширования.",
            "Функциональные маски — анатомические приближения, перекрывающие основную разметку.",
        ],
    }
    mpath = OUT / "model-head.json"
    mpath.write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    (OUT / "model.json").write_text(json.dumps(doc, ensure_ascii=False, indent=2))
    size_mb = binpath.stat().st_size / 1024 / 1024
    log(f"bundle: {binpath} {size_mb:.1f} МБ, sha256={sha[:12]}")
    return {"bin": str(binpath), "manifest": str(mpath), "sha256": sha, "size_mb": size_mb}


def quality_roi_volumes(points, tets, tet_roi, tet_functional, roi_meta):
    v = points[tets]
    vol = np.abs(np.einsum("ij,ij->i", np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]), v[:, 3] - v[:, 0]) / 6.0)
    out = {}
    for rid, meta in sorted(roi_meta.items()):
        ids = tet_functional if meta["group"] == "functional" else tet_roi
        out[meta["key"]] = float(vol[ids == rid].sum() / 1000.0)  # мм^3 -> мл
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preset", choices=["default", "coarse"], default="default")
    ap.add_argument("--res", type=float, default=1.0)
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    labels0, aff0, info_labels = stage_labels(args.res, args.force)
    labels, affine, info_torso = stage_torso(labels0, aff0, args.res, args.force)
    points, tets, tet_tissue, mesh_info = stage_mesh(labels, affine, args.res, args.preset, args.force)
    roi_vol, roi_info = stage_roi_volume(labels, affine, args.res, args.force)
    tet_roi, centroids = assign_tet_roi(points, tets, tet_tissue, roi_vol, affine)
    surfaces = stage_surfaces(labels, affine, roi_vol, args.res, args.force)
    roi_meta = extend_atlas(RAW, ATLAS, ROI_META, surfaces, tet_roi, centroids, tet_tissue, affine, sample_nn)
    roi_vols = quality_roi_volumes(points, tets, tet_roi, surfaces["tet_functional"], roi_meta)
    # Санити характерных объёмов.
    for key, lo, hi in [("amygdala_L", 0.5, 3.0), ("hippocampus_L", 2.0, 5.5), ("thalamus_L", 4.0, 10.0), ("brainstem", 15.0, 40.0)]:
        val = roi_vols.get(key, 0.0)
        if not (lo <= val <= hi):
            log(f"WARNING ROI {key} volume={val:.2f} мл вне ожидаемого {lo}..{hi}: проверить affine")
    landmarks_doc = stage_landmarks(points, tets, labels, affine, args.res, args.force)
    outinfo = write_outputs(points, tets, tet_tissue, tet_roi, surfaces, landmarks_doc, roi_meta)
    report = {
        "preset": args.preset,
        "res": args.res,
        "seconds": time.time() - t0,
        "mem_gb": mem_gb(),
        "labels": info_labels,
        "torso": info_torso,
        "mesh": mesh_info,
        "roi_volumes_ml": roi_vols,
        "landmark_max_shift_mm": landmarks_doc.get("max_shift_mm"),
        "landmark_warnings": landmarks_doc.get("warnings"),
        "bundle": outinfo,
    }
    rp = WORK / f"head_build_report_{args.preset}.json"
    rp.write_text(json.dumps(report, ensure_ascii=False, indent=2))
    log(f"готово за {(time.time()-t0)/60:.1f} мин; report={rp}; mem={mem_gb():.1f} ГБ")


if __name__ == "__main__":
    main()
