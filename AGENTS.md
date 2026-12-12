# AGENTS.md — правила работы с репозиторием StimSim

Документация в Markdown пишется по-русски. Идентификаторы в коде — по-английски. Комментарии в коде нужны только для нетривиальных физических или форматных соглашений.

## Окружение

- Python: виртуальное окружение `.venv/` в корне репозитория. Основные пакеты: `numpy`, `scipy`, `gmsh`, `meshio`, `nibabel`, `nilearn`.
- Rust: stable через `rustup` в `~/.cargo`; установлен target `wasm32-unknown-unknown`.
- WASM-сборка: `wasm-pack` из npm. В `solver-wasm/.cargo/config.toml` для wasm-target включён `+simd128`.

## Сборка и тесты солвера

```bash
cd solver-wasm
cargo test --release
cargo run --release --example perf -- tests/data/layered_sphere.bin
wasm-pack build --no-opt --target web --release -- --features wasm
```

Нативные тесты являются обязательной численной приёмкой: они проверяют симметрию матрицы, сходимость PCG, баланс токов, инвариантность смены полярности, аналитический бенчмарк концентрических сфер и краевой эффект CEM.

Независимая сверка со SciPy:

```bash
cd solver-wasm
cargo run --release --example dump_solution -- tests/data/homogeneous_sphere.bin ../build/scipy_compare
cd ..
.venv/bin/python tools/mesh_pipeline/tests/test_scipy_compare.py
```

Тестовые сетки лежат в `solver-wasm/tests/data/` в формате `STIMSIM1`. Генерация сфер:

```bash
.venv/bin/python tools/mesh_pipeline/make_sphere_mesh.py solver-wasm/tests/data/layered_sphere.bin --kind layered --h 4.0
.venv/bin/python tools/mesh_pipeline/make_sphere_mesh.py solver-wasm/tests/data/homogeneous_sphere.bin --kind homogeneous --h 5.0
.venv/bin/python tools/mesh_pipeline/analytic_sphere.py solver-wasm/tests/data/analytic_reference.json
```


## Веб-приложение

Перед `npm install` в `web/` обязательно собрать WASM-пакет, потому что зависимость указана как `file:../solver-wasm/pkg`:

```bash
cd web
npm run build:wasm
npm install
```

Обычные команды в `web/`:

```bash
npm run dev         # dev-server Vite
npm run typecheck   # tsc --noEmit
npm run lint        # eslint
npm test            # vitest
npm run build       # typecheck + production build
```

Если порт 5173 занят, Vite автоматически выбирает следующий свободный порт и печатает его в логе; в этой рабочей среде dev-server обычно оказывался на `http://127.0.0.1:5174/`.

## Инварианты физики, которые нельзя нарушать

1. Входные узлы сетки хранятся в миллиметрах. Перевод в метры выполняется один раз внутри солвера при сборке и постобработке. Внутренние единицы: `phi` — В, `E` — В/м, `J` — А/м², ток — А, `z` — Ом·м².
2. `E = -grad(phi)` на каждом тетраэдре.
3. Внешняя нормаль `n` направлена из модели наружу. Конвенция: `E_n = -E·n`; поэтому `E_n > 0` соответствует току, входящему в объём/кору.
4. Сумма токов всех электродов должна быть нулевой; солвер обязан отклонять конфигурацию с ненулевой суммой.
5. Потенциал определён до константы. Земляной узел выбирается детерминированно: минимальный индекс узла, не принадлежащего электродам; строка и столбец исключаются симметрично.
6. Суммирование при сборке и PCG должно быть детерминированным: никаких потоков и нефиксированного порядка reduction. Случайные изменения чисел в golden-тестах недопустимы.
7. При смене полярности всех токов знак `phi` и нормальных компонентов инвертируется, а `|E|` и `|J|` сохраняются в пределах численной невязки.
8. Для CEM баланс тока проверяется согласованным потоком слабой формулировки через `(U-phi)/z`; сырой градиент в соседнем тетраэдре — только низкочастотно сходящаяся trace-оценка, а не точный закон сохранения.

## Источники правды по версиям

- Версия приложения: `VERSION` в корне.
- Версия модели: `model_version` в `web/public/assets/model.json` (появится на этапе веб-приложения).
- Версия солвера: `version` в `solver-wasm/Cargo.toml`.
- `web/src/version.ts` — автогенерируемый файл (`APP_VERSION`, `GIT_SHA`, `BUILD_DATE`), вручную не редактировать.
- Проводимости тканей — данные модели (`meta.tissues` в бинарнике и позже `model.json`), а не константы кода солвера.

Релиз собирается `./release.sh`; для проверки без создания тега использовать `./release.sh --no-tag`. Скрипт прогоняет solver/web тесты, golden check и создаёт `build/stimsim-$VERSION.zip` плюс `build/stimsim-latest.zip`.

## Golden, пресеты и анатомическая модель
- Golden-тесты: `cd solver-wasm && cargo run --release --example golden check`; генерация: `cargo run --release --example golden generate`.
- Пресеты лежат в `web/public/assets/presets.json` и читаются вебом и Rust.
- Пайплайн головы: `cd tools/mesh_pipeline && ../../.venv/bin/python build_head_model.py`.
- Кора: `cortex_verts` сглажена и нужна только для рендера; расчёты используют `cortex_verts_raw`.
