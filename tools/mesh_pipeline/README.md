# mesh_pipeline

Оффлайн-подготовка и верификация сеток StimSim.

## Окружение

```bash
python3.10 -m venv .venv
.venv/bin/pip install numpy scipy gmsh meshio nibabel nilearn h5py pygalmesh scikit-image trimesh fast-simplification
```

## Бинарный формат `STIMSIM1`

Файл начинается с ASCII-magic `STIMSIM1` (8 байт), затем идёт `u32` little-endian с длиной JSON-заголовка и сам JSON. После заголовка расположены raw little-endian массивы; `offset` каждого массива отсчитывается от начала raw-блока, каждый массив выровнен по 4 байта. Обязательные массивы: `nodes f32[N,3]` в миллиметрах, `tets u32[T,4]`, `tet_tissue u8[T]`; в `meta.tissues` лежат `{id,name,sigma}`.

Скрипт `make_sphere_mesh.py` создаёт концентрические сферы для численной верификации солвера.

## Анатомическая модель NYHead

Сырые данные должны лежать в `data/raw/nyhead/` (маски ICBM-NY, `sa_nyhead.mat`, `electrodes_231.json`); они не удаляются и не коммитятся. Тяжёлые промежуточные результаты кэшируются в `data/work/` по шагам: label volume, синтетический торс, CGAL-тетраэдризация, ROI, поверхности, landmarks. Повторный запуск использует кэш; `--force` пересчитывает всё.

```bash
.venv/bin/python tools/mesh_pipeline/build_head_model.py --preset default
# быстрый/отладочный вариант:
.venv/bin/python tools/mesh_pipeline/build_head_model.py --preset coarse
# без даунсэмплинга 2x2x2 (очень тяжёлый режим):
.venv/bin/python tools/mesh_pipeline/build_head_model.py --preset default --res 0.5
```

Результат: `web/public/assets/head-v1.1.bin`, `model-head.json` и алиас `model.json`; сферический манифест сохраняется как `model-sphere.json`.

Допущения модели: рабочее разрешение 1 мм; воздушные полости не мешируются, а остаются отверстиями с однородным условием Неймана (изолятор); ниже среза NYHead добавляется синтетический торс/плечи с изотропной проводимостью 0.30 См/м; все ткани изотропны; кора для рендера берётся из NYHead cortex75K, а не из marching cubes по сетке. Нумерация тканей в CGAL может быть сжатой, поэтому пайплайн восстанавливает исходные ID по центроидам тетраэдров.

Нативная проверка монтажа F3–Cz:

```bash
cd solver-wasm
cargo run --release --example head_check -- ../web/public/assets/head-v1.1.bin ../web/public/assets/model-head.json ../data/work/head_f3cz.json
cd ..
.venv/bin/python tools/mesh_pipeline/compare_leadfield.py
```

На этой машине пресет `default` (24 CPU, кэш холодный) занял около 3.5–4 минут на первом полном прогоне; после заполнения `data/work` повторная пересборка при изменении только downstream-шагов занимает секунды. Текущий бандл: 167 189 узлов, 1 005 048 тетраэдров, 24.6 МиБ. CGAL удалил/отфильтрован 37 численно вырожденных sliver-тетраэдра (объём ≤1e-6 мм³) до FEM; это записано в `data/work/head_build_report_default.json`.
