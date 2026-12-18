"""Дополнительная разметка модели 1.2 поверх неизменных ROI модели 1.1."""
import h5py
import nibabel as nib
import numpy as np


# Номера Harvard–Oxford cortical (maxprob) совпадают с левой половиной NYHead in_HO.
# Метки 25 и 33 остаются одной зоной на сторону для сопоставимости с 1.1.
ORIGINAL = {4: 1, 7: 3, 3: 5, 25: 7, 33: 7, 1: 9}
ADDITIONAL = {
    2: ("insula", "Островковая кора"),
    5: ("ifg_tri", "Нижняя лобная извилина, треугольная часть"),
    6: ("ifg_oper", "Нижняя лобная извилина, покрышечная часть"),
    8: ("temporal_pole", "Височный полюс"),
    9: ("stg_ant", "Верхняя височная извилина, передняя часть"),
    10: ("stg_post", "Верхняя височная извилина, задняя часть"),
    11: ("mtg_ant", "Средняя височная извилина, передняя часть"),
    12: ("mtg_post", "Средняя височная извилина, задняя часть"),
    13: ("mtg_occ", "Средняя височная извилина, височно-затылочная часть"),
    14: ("itg_ant", "Нижняя височная извилина, передняя часть"),
    15: ("itg_post", "Нижняя височная извилина, задняя часть"),
    16: ("itg_occ", "Нижняя височная извилина, височно-затылочная часть"),
    17: ("postcentral", "Постцентральная извилина"),
    18: ("spl", "Верхняя теменная долька"),
    19: ("smg_ant", "Надкраевая извилина, передняя часть"),
    20: ("smg_post", "Надкраевая извилина, задняя часть"),
    21: ("angular", "Угловая извилина"),
    22: ("loc_sup", "Латеральная затылочная кора, верхняя часть"),
    23: ("loc_inf", "Латеральная затылочная кора, нижняя часть"),
    24: ("intracalcarine", "Кора шпорной борозды"),
    26: ("sma", "Дополнительная моторная область (SMA)"),
    27: ("subcallosal", "Подмозолистая кора"),
    28: ("paracingulate", "Парапоясная извилина"),
    29: ("acc", "Передняя поясная кора (ACC)"),
    30: ("pcc", "Задняя поясная кора (PCC)"),
    31: ("precuneus", "Предклинье"),
    32: ("cuneus", "Клин"),
    34: ("phg_ant", "Парагиппокампальная извилина, передняя часть"),
    35: ("phg_post", "Парагиппокампальная извилина, задняя часть"),
    36: ("lingual", "Язычная извилина"),
    37: ("tf_ant", "Веретенообразная кора, передняя височная часть"),
    38: ("tf_post", "Веретенообразная кора, задняя височная часть"),
    39: ("tof", "Височно-затылочная веретенообразная кора"),
    40: ("ofg", "Затылочная веретенообразная извилина"),
    41: ("frontal_oper", "Лобная покрышка"),
    42: ("central_oper", "Центральная покрышка"),
    43: ("parietal_oper", "Теменная покрышка"),
    44: ("planum_polare", "Полярная площадка"),
    45: ("heschl", "Извилина Гешля"),
    46: ("planum_temporale", "Височная площадка"),
    47: ("supracalcarine", "Надшпорная кора"),
    48: ("occipital_pole", "Затылочный полюс"),
}
SUB_NAMES = {
    "amygdala": "Amygdala", "hippocampus": "Hippocampus", "thalamus": "Thalamus",
    "caudate": "Caudate nucleus", "putamen": "Putamen", "pallidum": "Globus pallidus",
    "accumbens": "Nucleus accumbens", "brainstem": "Brainstem", "cerebellum": "Cerebellum",
    "hypothalamus": "Hypothalamus", "pituitary": "Pituitary gland", "corpus_callosum": "Corpus callosum",
}
MASKS = [
    (114, "broca_L", "Область Брока", "Broca's area", "L", "Harvard–Oxford: IFG pars triangularis + opercularis"),
    (115, "wernicke_L", "Область Вернике", "Wernicke's area", "L", "Harvard–Oxford: posterior superior temporal gyrus"),
    (116, "dmpfc_L", "Дорсомедиальная ПФК", "dmPFC", "L", "AAL3: Frontal_Sup_Medial_L"),
    (117, "dmpfc_R", "Дорсомедиальная ПФК", "dmPFC", "R", "AAL3: Frontal_Sup_Medial_R"),
]


def labels_and_metadata(names, original):
    if len(names) != 97 or names[-1] != "Subcortical" or set(ORIGINAL) | set(ADDITIONAL) != set(range(1, 49)):
        raise ValueError("Неожиданная схема Harvard–Oxford в NYHead")
    meta = {k: v.copy() for k, v in original.items()}
    lookup = np.zeros(98, dtype=np.uint16)
    for side, (prefix, suffix, ru) in enumerate([("Left ", "L", "лев."), ("Right ", "R", "прав.")]):
        for ho, first in ORIGINAL.items():
            lookup[ho + side * 48] = first + side
            en = names[ho - 1 + side * 48]
            if ho == 4:
                en += " (DLPFC proxy)"
            if ho == 33:
                en += " + Frontal Medial Cortex"
            meta[first + side]["name_en"] = en
        for i, (ho, (key, name)) in enumerate(sorted(ADDITIONAL.items())):
            rid = 30 + i * 2 + side
            index = ho + side * 48
            if not names[index - 1].startswith(prefix) or names[index - 1][len(prefix):] != names[ho - 1][5:]:
                raise ValueError(f"Неожиданное полушарие или порядок меток: {index}")
            lookup[index] = rid
            meta[rid] = dict(key=f"{key}_{suffix}", name_ru=f"{name} ({ru})", name_en=names[index - 1],
                             group="cortical", source="Harvard-Oxford cortical", hemisphere=suffix, color="#59bbdd")
    for item in meta.values():
        if item["group"] == "subcortical":
            side = item["hemisphere"]
            key = item["key"].removesuffix(f"_{side}")
            item["name_en"] = {"L": "Left ", "R": "Right ", "": ""}[side] + SUB_NAMES[key]
    for rid, key, ru, en, side, source in MASKS:
        meta[rid] = dict(key=key, name_ru=f"≈ {ru} ({'лев.' if side == 'L' else 'прав.'})",
                         name_en=f"{en} ({side})", group="functional", source=source, hemisphere=side, color="#ffc76c")
    return lookup, meta


def functional_masks(anatomy, lookup, aal, left):
    ids = np.zeros_like(anatomy)
    ids[np.isin(anatomy, lookup[[5, 6]])] = 114
    ids[anatomy == lookup[10]] = 115
    if np.any((ids != 0) & np.isin(aal, [19, 20])):
        raise ValueError("Маски пересекаются друг с другом: нужен ещё один слой")
    # Вблизи средней линии маски AAL3 местами пересекают другое полушарие NYHead.
    ids[(aal == 19) & left] = 116
    ids[(aal == 20) & ~left] = 117
    return ids


def orient_surface(verts, tris):
    """Внешняя нормаль замкнутой оболочки, с весом по площади грани."""
    a, b, c = verts.astype(np.float64)[tris].transpose(1, 0, 2)
    faces = np.cross(b - a, c - a)
    volume6 = np.sum(faces * a)
    if not np.isfinite(volume6) or abs(volume6) < 1e-9:
        raise ValueError("Вырожденная оболочка ROI")
    if volume6 < 0:
        tris = tris[:, [0, 2, 1]]
        faces = -faces
    normals = np.zeros_like(verts, dtype=np.float64)
    for indices in tris.T:
        np.add.at(normals, indices, faces)
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    if np.any(lengths < 1e-9):
        raise ValueError("Не определена нормаль вершины ROI")
    return tris, (normals / lengths).astype(np.float32)


def extend_atlas(raw, atlas, original, surfaces, tet_roi, centers, tissue, affine, sample_nn):
    with h5py.File(raw / "sa_nyhead.mat", "r") as f:
        names = [f[x][()].tobytes().decode("utf-16le").strip("\x00") for x in f["sa/HO_labels"][0]]
        ho = np.asarray(f["sa/cortex75K/in_HO"]).ravel().astype(np.uint16)
        left = np.zeros(len(ho), dtype=bool)
        left[f["sa/cortex75K/in_left"][()].ravel().astype(int) - 1] = True
        surfaces["cortex_left"] = left.astype(np.uint8)
        if not np.array_equal(f["sa/cortex75K/vc"][()].T.astype(np.float32), surfaces["cortex_verts_raw"]):
            raise ValueError("Кэш поверхностей не соответствует NYHead")
    lookup, meta = labels_and_metadata(names, original)
    cortex = lookup[ho]
    if not np.array_equal(np.where(cortex <= 10, cortex, 0), surfaces["cortex_roi"]):
        raise ValueError("Нарушена исходная разметка коры")
    surfaces["cortex_roi"] = cortex

    # Центры вокселей NYHead, как при nearest-ресэмплинге в stage_roi_volume.
    gm = np.flatnonzero((tissue == 4) & (tet_roi == 0))
    grid = nib.affines.apply_affine(affine, np.rint(nib.affines.apply_affine(np.linalg.inv(affine), centers[gm])))
    img = nib.load(atlas / "ho/HarvardOxford-cort-maxprob-thr25-1mm.nii.gz")
    labels = sample_nn(np.asarray(img.dataobj), grid, img.affine).astype(int)
    extra = np.isin(labels, list(ADDITIONAL))
    tet_roi[gm[extra]] = lookup[labels[extra] + 48 * (grid[extra, 0] >= 0)]

    aal = nib.load(atlas / "aal_3v2/AAL3/AAL3v1_1mm.nii.gz")
    volume = np.asarray(aal.dataobj)
    cortex_aal = sample_nn(volume, surfaces["cortex_verts_raw"], aal.affine)
    cortex_aal[ho == 97] = 0
    surfaces["cortex_functional"] = functional_masks(cortex, lookup, cortex_aal, left)
    gm = np.flatnonzero((tissue == 4) & ~np.isin(tet_roi, np.arange(11, 30)))
    tet_aal = np.zeros_like(tet_roi)
    tet_aal[gm] = sample_nn(volume, centers[gm], aal.affine)
    surfaces["tet_functional"] = functional_masks(tet_roi, lookup, tet_aal, centers[:, 0] < 0)
    for rid, item in meta.items():
        if item["group"] == "subcortical":
            p = "roi_surf_" + item["key"]
            surfaces[p + "_tris"], surfaces[p + "_normals"] = orient_surface(surfaces[p + "_verts"], surfaces[p + "_tris"])
        else:
            functional = item["group"] == "functional"
            if not np.any((surfaces["cortex_functional"] if functional else cortex) == rid):
                raise ValueError(f"Нет вершин ROI {rid}")
        if not np.any((surfaces["tet_functional"] if item["group"] == "functional" else tet_roi) == rid):
            raise ValueError(f"Нет тетраэдров ROI {rid}")
    return meta
