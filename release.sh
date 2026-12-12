#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
if [[ -f "$HOME/.cargo/env" ]]; then source "$HOME/.cargo/env"; fi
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

ZIPDIR="$ROOT/build"
ZIP="$ZIPDIR/stimsim-$VERSION.zip"
LATEST="$ZIPDIR/stimsim-latest.zip"
if [[ -e "$ZIP" ]]; then
  echo "Отказ: артефакт уже существует: $ZIP" >&2
  exit 1
fi

if [[ "$NO_TAG" == "0" ]]; then
  if [[ -n "$(git -C "$ROOT" status --porcelain)" ]]; then
    echo "Отказ: рабочее дерево не чистое; для тега нужен чистый коммит" >&2
    exit 1
  fi
  if git -C "$ROOT" rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null; then
    echo "Отказ: тег v$VERSION уже существует" >&2
    exit 1
  fi
fi

echo "==> gen-version"
node "$ROOT/web/scripts/gen-version.mjs"

echo "==> cargo test (solver-wasm)"
(cd "$ROOT/solver-wasm" && cargo test --release)

echo "==> WASM build"
(cd "$ROOT/web" && npm run build:wasm)

echo "==> npm dependencies"
(cd "$ROOT/web" && npm ci || npm install)

echo "==> web typecheck/test/build"
(cd "$ROOT/web" && npm run typecheck && npm test -- --run && npm run build)

echo "==> golden check"
(cd "$ROOT/solver-wasm" && cargo run --release --example golden -- check)

echo "==> zip"
mkdir -p "$ZIPDIR"
(cd "$ROOT/web/dist" && zip -qr "$ZIP" .)
cp -f "$ZIP" "$LATEST"
echo "создано: $ZIP ($(du -h "$ZIP" | cut -f1))"
echo "обновлено: $LATEST"

if [[ "$NO_TAG" == "1" ]]; then
  echo "--no-tag: аннотированный тег и push пропущены"
else
  git -C "$ROOT" tag -a "v$VERSION" -m "StimSim v$VERSION"
  if git -C "$ROOT" remote get-url origin >/dev/null 2>&1; then
    git -C "$ROOT" push origin "v$VERSION"
  else
    echo "Предупреждение: remote origin отсутствует; push тега пропущен" >&2
  fi
fi
