#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
NO_TAG=0
for arg in "$@"; do
  case "$arg" in
    --no-tag) NO_TAG=1 ;;
    *) echo "Неизвестный аргумент: $arg" >&2; exit 2 ;;
  esac
done

VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION")"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z]+[0-9]*)?$ ]]; then
  echo "Некорректная VERSION: $VERSION" >&2
  exit 1
fi
if ! grep -q "^## \[$VERSION\]" "$ROOT/CHANGELOG.md"; then
  echo "В CHANGELOG.md нет раздела ## [$VERSION]" >&2
  exit 1
fi

if [[ -x "$ROOT/web/scripts/gen-version.mjs" || -f "$ROOT/web/scripts/gen-version.mjs" ]]; then
  node "$ROOT/web/scripts/gen-version.mjs"
else
  echo "Нет web/scripts/gen-version.mjs" >&2
  exit 1
fi

echo "==> cargo test (solver-wasm)"
(cd "$ROOT/solver-wasm" && cargo test --release)

# TODO этап 2+: собрать WASM и web-приложение.
echo "TODO: wasm-pack build --no-opt --target web --release"
echo "TODO: npm/vite build web"
echo "TODO: golden-тесты ROI"
echo "TODO: создать build/stimsim-$VERSION.zip и build/stimsim-latest.zip"

if [[ "$NO_TAG" == "1" ]]; then
  echo "--no-tag: коммит, аннотированный тег и push пропущены"
else
  echo "TODO: проверить чистое дерево, создать commit и аннотированный тег v$VERSION, push tag"
fi
