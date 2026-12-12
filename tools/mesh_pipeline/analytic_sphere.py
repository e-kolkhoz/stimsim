#!/usr/bin/env python3
"""Аналитический осесимметричный референс для концентрической 4-слойной сферы."""
import argparse
import json

import numpy as np
from scipy.special import lpn

# Слои от центра наружу: мозг, CSF, череп, кожа. Проводимость мозга здесь
# усреднённая и используется только для бенчмарка концентрических сфер.
RADII_M = np.array([0.080, 0.083, 0.089, 0.095])
SIGMA = np.array([0.33, 1.65, 0.01, 0.465])


def cap_legendre_current(nmax, alpha_deg, current_a=1e-3):
    alpha = np.deg2rad(alpha_deg)
    x = np.cos(alpha)
    pvals, _ = lpn(nmax + 1, x)
    r_outer = RADII_M[-1]
    cap_area = 2 * np.pi * r_outer**2 * (1 - x)
    j0 = current_a / cap_area
    qn = np.zeros(nmax + 1)
    for n in range(1, nmax + 1):
        if n % 2 == 1:
            qn[n] = j0 * (pvals[n - 1] - pvals[n + 1])
    return qn, j0, cap_area


def layer_coefficients(qn):
    """Возвращает коэффициенты A,B по слоям для каждой степени n.

    Система решается через рекуррентное отношение поток/потенциал. Такой
    способ устойчив для n порядка 200, в отличие от прямой матрицы с членами
    r^-(n+1) вблизи центра.
    """
    nmax = len(qn) - 1
    out = np.zeros((nmax + 1, 4, 2))
    for n in range(1, nmax + 1):
        if qn[n] == 0.0:
            continue
        # Адмиттанс y=q/V на внешней границе мозга для регулярного решения r^n.
        y = SIGMA[0] * n / RADII_M[0]
        us = {}
        cs = {}
        # Последовательно переносим y через CSF, череп и кожу.
        for layer in range(1, 4):
            rin = RADII_M[layer - 1]
            rout = RADII_M[layer]
            sig = SIGMA[layer]
            u = (sig * n / rin - y) / (sig * (n + 1) / rin + y)
            c = (rin / rout) ** (2 * n + 1)
            y = sig * n / rout * (1.0 - ((n + 1.0) / n) * u * c) / (1.0 + u * c)
            us[layer] = u
            cs[layer] = c
        if not np.isfinite(y) or abs(y) < 1e-300:
            continue
        v_outer = qn[n] / y

        # Амплитуды A восстанавливаем снаружи внутрь по непрерывности V.
        coeffs = np.zeros((4, 2))
        layer = 3
        rout = RADII_M[3]
        a3 = v_outer / (rout**n * (1.0 + us[3] * cs[3]))
        coeffs[3] = [a3, a3 * us[3] * RADII_M[2]**(2*n+1)]
        v_at_inner = a3 * RADII_M[2]**n * (1.0 + us[3])

        for layer in range(2, 0, -1):
            rout = RADII_M[layer]
            denom = rout**n * (1.0 + us[layer] * cs[layer])
            aa = v_at_inner / denom
            rin = RADII_M[layer - 1]
            coeffs[layer] = [aa, aa * us[layer] * rin**(2*n+1)]
            v_at_inner = aa * rin**n * (1.0 + us[layer])

        r1 = RADII_M[0]
        coeffs[0] = [v_at_inner / r1**n, 0.0]
        if np.all(np.isfinite(coeffs)):
            # Храним нормированные коэффициенты для x=r/R_out: V=A x^n+B x^-(n+1).
            rr = RADII_M[-1]
            scale = np.array([[rr**n, rr**(n+1)]])
            out[n] = coeffs * scale
    return out


def radial_functions(coeffs, r, theta):
    """V(r,theta), dV/dr и производная потенциала по theta для точек внутри сферы."""
    nmax = coeffs.shape[0] - 1
    x = np.cos(theta)
    pvals, dvals = lpn(nmax, x)
    v = 0.0
    dvdr = 0.0
    dvdtheta = 0.0
    for n in range(1, nmax + 1):
        if not np.any(coeffs[n]):
            continue
        layer = np.searchsorted(RADII_M, r, side="right")
        if layer > 3:
            continue
        a, b = coeffs[n, layer]
        x = r / RADII_M[-1]
        rn = a * x**n + b * x**(-(n+1))
        drn = (a * n * x**(n-1) - b * (n+1) * x**(-(n+2))) / RADII_M[-1]
        v += rn * pvals[n]
        dvdr += drn * pvals[n]
        # d/dtheta P_n(cos theta) = -sin(theta) P'_n(cos theta)
        dvdtheta += rn * (-np.sin(theta)) * dvals[n]
    return v, dvdr, dvdtheta


def field_at(coeffs, r, theta):
    v, dvdr, dvdtheta = radial_functions(coeffs, r, theta)
    er = -dvdr
    etheta = -dvdtheta / r
    return v, float(np.sqrt(er * er + etheta * etheta)), float(er), float(etheta)


def make_reference(path, nmax=200, alpha_deg=10.0):
    qn, j0, cap_area = cap_legendre_current(nmax, alpha_deg)
    coeffs = layer_coefficients(qn)
    # Детерминированный набор точек в мозге, без близости к границе CSF.
    rng = np.random.default_rng(12345)
    points = []
    for r in np.linspace(12.0, 72.0, 7):
        for theta in np.linspace(0.12, np.pi - 0.12, 9):
            for phi in np.linspace(0.0, 1.8 * np.pi, 5):
                rr = 1e-3 * (r + rng.uniform(-0.4, 0.4))
                th = theta + rng.uniform(-0.015, 0.015)
                x = rr * np.sin(th) * np.cos(phi)
                y = rr * np.sin(th) * np.sin(phi)
                z = rr * np.cos(th)
                v, emag, er, etheta = field_at(coeffs, rr, th)
                points.append({"x": x, "y": y, "z": z, "v": v, "e_mag": emag, "e_r": er, "e_theta": etheta})
    # Сходимость ряда: относительная добавка последних 20 членов на контрольных радиусах.
    tails = []
    for r in [0.04, 0.07, 0.079]:
        vals = []
        for nn in [50, 100, 150, 200]:
            cc = coeffs[:nn+1].copy()
            vals.append(field_at(cc, r, 0.5)[0])
        tails.append({"r": r, "v50": vals[0], "v100": vals[1], "v150": vals[2], "v200": vals[3],
                      "rel_change_150_200": abs(vals[3]-vals[2]) / max(abs(vals[3]), 1e-30),
                      "rel_change_100_200": abs(vals[3]-vals[1]) / max(abs(vals[3]), 1e-30),
                      "rel_change_50_200": abs(vals[3]-vals[0]) / max(abs(vals[3]), 1e-30)})
    doc = {
        "radii_m": RADII_M.tolist(),
        "sigma": SIGMA.tolist(),
        "alpha_deg": alpha_deg,
        "current_a": 1e-3,
        "cap_area_m2": cap_area,
        "j0_a_m2": j0,
        "nmax": nmax,
        "tail_convergence": tails,
        "points": points,
    }
    with open(path, "w") as f:
        json.dump(doc, f)
    print(f"points={len(points)} j0={j0:.9g} cap_area={cap_area:.9g}")
    for t in tails:
        print(f"tail r={t['r']}: rel_change_50_200={t['rel_change_50_200']:.3e}, rel_change_150_200={t['rel_change_150_200']:.3e}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("output")
    ap.add_argument("--nmax", type=int, default=200)
    ap.add_argument("--alpha", type=float, default=10.0)
    args = ap.parse_args()
    make_reference(args.output, args.nmax, args.alpha)
