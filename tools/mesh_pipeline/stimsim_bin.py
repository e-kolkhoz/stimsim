"""Чтение/запись бинарного формата сеток STIMSIM1."""
import json
import struct
from pathlib import Path

import numpy as np

MAGIC = b"STIMSIM1"
_DTYPES = {
    "f32": np.dtype("<f4"),
    "u32": np.dtype("<u4"),
    "u16": np.dtype("<u2"),
    "u8": np.dtype("u1"),
}
_REV_DTYPES = {v: k for k, v in _DTYPES.items()}


def write_stimsim_bin(path, arrays, meta):
    entries = []
    raw = bytearray()
    offset = 0
    for name, value in arrays.items():
        arr = np.ascontiguousarray(value)
        dt = arr.dtype.newbyteorder("<")
        if dt not in _REV_DTYPES:
            raise ValueError(f"unsupported dtype for {name}: {arr.dtype}")
        pad = (-len(raw)) % 4
        if pad:
            raw.extend(b"\0" * pad)
            offset += pad
        data = arr.astype(dt, copy=False).tobytes(order="C")
        entries.append({
            "name": name,
            "dtype": _REV_DTYPES[dt],
            "shape": list(arr.shape),
            "offset": offset,
        })
        raw.extend(data)
        offset += len(data)
    header = json.dumps({"arrays": entries, "meta": meta}, separators=(",", ":")).encode()
    with open(path, "wb") as f:
        f.write(MAGIC)
        f.write(struct.pack("<I", len(header)))
        f.write(header)
        f.write(raw)


def read_stimsim_bin(path):
    data = Path(path).read_bytes()
    if data[:8] != MAGIC:
        raise ValueError("bad magic")
    hlen = struct.unpack("<I", data[8:12])[0]
    hend = 12 + hlen
    header = json.loads(data[12:hend])
    raw = memoryview(data)[hend:]
    out = {}
    for d in header["arrays"]:
        dt = _DTYPES[d["dtype"]]
        count = int(np.prod(d["shape"]))
        nbytes = count * dt.itemsize
        arr = np.frombuffer(raw[d["offset"]:d["offset"] + nbytes], dtype=dt).reshape(d["shape"])
        out[d["name"]] = arr
    return out, header["meta"], header
