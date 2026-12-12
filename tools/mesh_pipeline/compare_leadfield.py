#!/usr/bin/env python3
"""Сверка решения F3-Cz с lead field NYHead после head_check."""
import json
from pathlib import Path
import h5py
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "data" / "work"


def corr(a, b):
    m = np.isfinite(a) & np.isfinite(b)
    if np.count_nonzero(m) < 3 or np.std(a[m]) == 0 or np.std(b[m]) == 0:
        return float("nan")
    return float(np.corrcoef(a[m], b[m])[0, 1])


def main():
    samples = np.fromfile(WORK / "head_f3cz_cortex_samples.bin", dtype="<f4").reshape(-1, 5)
    ours_e = samples[:, 2].astype(np.float64)
    valid = np.isfinite(ours_e)
    with h5py.File(ROOT / "data/raw/nyhead/sa_nyhead.mat", "r") as f:
        vf = f["sa/cortex75K/V_fem"][:]
        normals = f["sa/cortex75K/normals"][:]
        names = ["".join(chr(int(c)) for c in f[x][:, 0]) for x in f["sa/clab_electrodes"][:].flat]
    i_f3 = names.index("F3")
    i_cz = names.index("Cz")
    lf = vf[:, :, i_f3] - vf[:, :, i_cz]
    lf_mag = np.linalg.norm(lf, axis=0)
    lf_en = np.sum(lf * normals, axis=0)
    mask = valid & np.isfinite(lf_mag) & (lf_mag > 0) & (ours_e > 0)
    k = float(np.median(ours_e[mask] / lf_mag[mask]))
    scaled = lf_mag * k
    comp_corr = {}
    evec = np.fromfile(WORK / "head_f3cz_cortex_evec.bin", dtype="<f4").reshape(-1, 3).astype(np.float64)
    # Знак lead field может быть противоположным; компонентную корреляцию считаем после выбора знака по x.
    sign = 1.0 if corr(evec[:, 0], lf[0] * k) >= 0 else -1.0
    for j, axis in enumerate("xyz"):
        comp_corr[axis] = corr(evec[:, j], sign * lf[j] * k)
    out = {
        "n_vertices": int(mask.size),
        "n_valid": int(np.count_nonzero(mask)),
        "scale_k_v_per_m_per_leadfield_unit": k,
        "pearson_abs_e": corr(ours_e, scaled),
        "pearson_e_normal_signed": corr(samples[:, 4], -sign * lf_en * k) if "sign" in locals() else float("nan"),
        "ours_abs_e": {"median": float(np.median(ours_e[mask])), "p99": float(np.quantile(ours_e[mask], 0.99)), "max": float(np.max(ours_e[mask]))},
        "leadfield_abs_scaled": {"median": float(np.median(scaled[mask])), "p99": float(np.quantile(scaled[mask], 0.99)), "max": float(np.max(scaled[mask]))},
        "pearson_components": comp_corr,
        "leadfield_sign": int(sign),
    }
    path = WORK / "nyhead_leadfield_compare.json"
    path.write_text(json.dumps(out, ensure_ascii=False, indent=2))
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
