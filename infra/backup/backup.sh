#!/bin/sh
# Dumps the database (pg_dump custom format) and uploads it to S3.
# --once: one backup, exit code tells the result. Otherwise: one backup every BACKUP_INTERVAL_SECONDS.
set -eu -o pipefail

for name in PGHOST PGUSER PGPASSWORD PGDATABASE BACKUP_S3_URI; do
  eval "value=\${$name:-}"
  if [ -z "$value" ]; then
    echo "backup: $name is required" >&2
    exit 1
  fi
done

run_backup() {
  key="${BACKUP_S3_URI%/}/statpulse-$(date -u +%Y-%m-%dT%H%M%SZ).dump"
  file=$(mktemp)
  trap 'rm -f "$file"' EXIT
  # Explicit returns: set -e does not apply inside a function called from `||`.
  pg_dump -Fc -f "$file" || return 1
  aws s3 cp --only-show-errors "$file" "$key" || return 1
  echo "backup: uploaded $key ($(wc -c <"$file" | tr -d ' ') bytes)"
  rm -f "$file"
}

if [ "${1:-}" = "--once" ]; then
  run_backup
  exit 0
fi

while true; do
  run_backup || echo "backup: failed, next attempt in ${BACKUP_INTERVAL_SECONDS:-86400}s" >&2
  sleep "${BACKUP_INTERVAL_SECONDS:-86400}"
done
