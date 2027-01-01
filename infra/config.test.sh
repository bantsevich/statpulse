#!/usr/bin/env bash
# Static checks of the IAM policy and the compose files; no Docker daemon or AWS access needed.
set -euo pipefail
cd "$(dirname "$0")/.."
fail() { echo "config test failed: $*" >&2; exit 1; }

jq -e '[.Statement[] | select(.Resource == "arn:aws:s3:::<BACKUP_BUCKET>/daily/*") | .Action] | flatten
  | index("s3:GetObject") and index("s3:PutObject")' infra/iam/instance-policy.json >/dev/null ||
  fail "the instance role must put and get backups under daily/ (restore drill)"

AWS_REGION=eu-central-1 docker compose --env-file infra/smoke.env -f docker-compose.prod.yml -f docker-compose.aws.yml \
  config --format json | jq -e '.services.backup.environment.AWS_REGION == "eu-central-1"' >/dev/null ||
  fail "the backup container must get AWS_REGION"

echo "config: 2 passed"
