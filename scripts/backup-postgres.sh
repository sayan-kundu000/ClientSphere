#!/usr/bin/env bash
set -euo pipefail

OUTPUT_FILE="${1:-./clientsphere_backup_$(date +%Y%m%d_%H%M%S).dump}"
if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL is not set."
  exit 1
fi

echo "Starting PostgreSQL backup to ${OUTPUT_FILE}..."
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$OUTPUT_FILE"
ls -lh "$OUTPUT_FILE"
echo "Backup completed successfully."
