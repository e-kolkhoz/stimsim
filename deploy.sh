#!/usr/bin/env bash
# Деплой StimSim на e-kolkhoz.duckdns.org/stimsim/ (статика за nginx).
# Сервер слабый (1 vCPU / 1 ГБ), поэтому сборка выполняется локально, на сервер уходит готовый dist.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
HOST="${STIMSIM_DEPLOY_HOST:-root@5.180.82.159}"
TARGET="${STIMSIM_DEPLOY_PATH:-/var/www/html/stimsim/}"
BASE="${STIMSIM_DEPLOY_BASE:-/stimsim/}"

cd "$ROOT/web"
node scripts/gen-version.mjs
npm run typecheck
npx vitest run
npx vite build --base="$BASE"

# nginx на сервере собран с gzip_static: предсжимаем всё крупнее 1 КБ
cd dist
find . -type f -size +1k ! -name "*.gz" -exec gzip -k -9 {} \;

rsync -az --delete ./ "$HOST:$TARGET"
echo "задеплоено: $HOST:$TARGET (base $BASE)"
