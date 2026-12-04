#!/bin/sh
set -eu

mkdir -p /app/data/pgdata

echo "[ClientSphere] Starting Python FastAPI Intelligence on 127.0.0.1:8000 ..."
(
  cd /app/apps/intelligence
  exec /opt/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
) &
INTEL_PID=$!

echo "[ClientSphere] Starting Node.js Express Core API on 127.0.0.1:4000 ..."
(
  cd /app/apps/api
  export PORT=4000
  export INTELLIGENCE_URL="${INTELLIGENCE_URL:-http://127.0.0.1:8000}"
  export DATABASE_URL="${DATABASE_URL:-pglite:///app/data/pgdata}"
  exec node dist/server.js
) &
API_PID=$!

cleanup() {
  echo "[ClientSphere] Shutting down background services..."
  kill "$API_PID" "$INTEL_PID" 2>/dev/null || true
}
trap cleanup INT TERM

echo "[ClientSphere] Waiting for Intelligence (:8000) & Core API (:4000) readiness..."
i=0
while [ "$i" -lt 45 ]; do
  if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:4000/ready >/dev/null 2>&1; then
    echo "[ClientSphere] Intelligence & Core API ready."
    break
  fi
  i=$((i + 1))
  sleep 1
done

echo "[ClientSphere] Starting Next.js Web UI on 0.0.0.0:${PORT:-3000} ..."
cd /app/apps/web/.next/standalone
export HOSTNAME=0.0.0.0
export PORT="${PORT:-3000}"
export API_INTERNAL_URL="http://127.0.0.1:4000"
export NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-/backend}"
exec node apps/web/server.js
