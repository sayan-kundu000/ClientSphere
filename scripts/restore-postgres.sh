#!/usr/bin/env bash
set -euo pipefail

DUMP_FILE="${1:?Usage: restore-postgres.sh <dump-file>}"
TARGET_URL="${VERIFY_DATABASE_URL:-${DATABASE_URL:-}}"
if [ -z "$TARGET_URL" ]; then
  echo "ERROR: VERIFY_DATABASE_URL or DATABASE_URL is required."
  exit 1
fi

echo "Restoring ${DUMP_FILE} into target database..."
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$TARGET_URL" "$DUMP_FILE"
echo "Verifying restored row counts..."
psql "$TARGET_URL" -c "SELECT (SELECT COUNT(*) FROM organizations) AS orgs, (SELECT COUNT(*) FROM leads) AS leads, (SELECT COUNT(*) FROM opportunities) AS opps;"
echo "Restore verification complete."
