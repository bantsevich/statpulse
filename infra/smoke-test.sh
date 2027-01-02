#!/usr/bin/env bash
# Builds the production stack, starts it with throwaway values and checks it serves traffic.
set -euo pipefail
cd "$(dirname "$0")/.."

compose() { docker compose -p statpulse-smoke --env-file infra/smoke.env -f docker-compose.prod.yml "$@"; }
fail() { echo "SMOKE FAIL: $*" >&2; compose logs --tail 30 >&2 || true; exit 1; }
trap 'compose down -v --remove-orphans >/dev/null 2>&1 || true' EXIT

wait_ready() {
  for _ in $(seq 1 60); do
    [ "$(curl -sk -o /dev/null -w '%{http_code}' https://localhost:8443/ready)" = 200 ] && return 0
    sleep 2
  done
  fail "/ready did not return 200 within 120s"
}

published=$(compose config --format json | jq -r '.services | to_entries[] | select(.value.ports) | .key')
[ "$published" = caddy ] || fail "only caddy may publish ports, got: $published"

compose up -d --build --wait --scale backup=0 || fail "stack did not become healthy"
wait_ready

compose run --rm api node dist/scripts/seed-demo.js >/dev/null || fail "demo seed failed"
curl -sk -X POST https://localhost:8443/auth/demo | jq -e '.data.token' >/dev/null || fail "demo login returned no token"
curl -sk -X POST https://localhost:8443/auth/demo -H 'X-Forwarded-For: 1.2.3.4' | jq -e '.data.token' >/dev/null ||
  fail "demo login with X-Forwarded-For returned no token"

compose restart postgres redis >/dev/null
wait_ready

backup_out=$(compose run --rm -e BACKUP_S3_URI= backup --once 2>&1) && fail "backup without BACKUP_S3_URI must fail"
grep -q 'BACKUP_S3_URI is required' <<<"$backup_out" || fail "backup did not explain the missing BACKUP_S3_URI: $backup_out"
backup_out=$(compose run --rm -e PGHOST=no-such-host backup --once 2>&1) && fail "backup with an unreachable database must fail"
grep -q 'uploaded' <<<"$backup_out" && fail "failed backup claimed an upload"
compose run --rm --entrypoint pg_dump backup --version | grep -q ' 15\.' || fail "backup image must ship pg_dump 15"

# A failing migration must leave the running api in place (deploy.sh runs the same rollout).
docker build -q -t statpulse-migrate:broken - >/dev/null <<<$'FROM alpine:3\nCMD ["false"]'
docker tag statpulse-api:local statpulse-api:next
docker tag statpulse-worker:local statpulse-worker:next
MIGRATE_IMAGE=statpulse-migrate:broken API_IMAGE=statpulse-api:next WORKER_IMAGE=statpulse-worker:next \
  bash infra/rollout.sh -p statpulse-smoke --env-file infra/smoke.env -f docker-compose.prod.yml >/dev/null 2>&1 &&
  fail "rollout with a failing migration must fail"
[ "$(curl -sk -o /dev/null -w '%{http_code}' https://localhost:8443/ready)" = 200 ] ||
  fail "a failing migration took the running api down"

echo "SMOKE OK"
