#!/usr/bin/env python3
"""Python-приёмочный тест сверки Rust PCG с независимой scipy-сборкой."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from fem_reference import compare  # noqa: E402


def test_scipy_compare():
    repo = ROOT.parents[1]
    build = repo / "build" / "scipy_compare"
    diff = compare(
        repo / "solver-wasm" / "tests" / "data" / "homogeneous_sphere.bin",
        build / "solution_meta.json",
        build / "phi_rust.bin",
    )
    assert diff < 1e-5


if __name__ == "__main__":
    test_scipy_compare()
