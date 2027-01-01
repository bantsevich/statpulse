#!/usr/bin/env bash
# Rolls out the stack. Used by deploy.sh (EC2) and smoke-test.sh (local, CI).
# Usage: rollout.sh <docker compose global args...>, e.g. rollout.sh -p statpulse -f docker-compose.prod.yml
set -euo pipefail

# Migrate before `up`: `up` removes the old api/worker containers before it learns that migrate failed,
# which would leave the site down. A failed migration here stops the rollout with the old stack still serving.
docker compose "$@" run --rm migrate
docker compose "$@" up -d --wait --remove-orphans
