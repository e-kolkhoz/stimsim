# mesh_pipeline

Оффлайн-подготовка и верификация сеток StimSim.

## Окружение

```bash
python3.10 -m venv .venv
.venv/bin/pip install numpy scipy gmsh meshio nibabel nilearn
```

## Бинарный формат `STIMSIM1`

Файл начинается с ASCII-magic `STIMSIM1` (8 байт), затем идёт `u32` little-endian с длиной JSON-заголовка и сам JSON. После заголовка расположены raw little-endian массивы; `offset` каждого массива отсчитывается от начала raw-блока, каждый массив выровнен по 4 байта. Обязательные массивы: `nodes f32[N,3]` в миллиметрах, `tets u32[T,4]`, `tet_tissue u8[T]`; в `meta.tissues` лежат `{id,name,sigma}`.

Скрипт `make_sphere_mesh.py` создаёт концентрические сферы для численной верификации солвера.
