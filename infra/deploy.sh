#!/usr/bin/env bash
# Runs on the EC2 instance from the checkout in /opt/statpulse:
# renders .env from SSM, pulls images from ECR, starts the stack (migrations run first) and waits for /ready.
# Never removes volumes: database, Redis and certificates survive every deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${AWS_REGION:?set AWS_REGION, e.g. in /etc/environment}"
export AWS_REGION

umask 077
trap 'rm -f .env.new' EXIT
bash infra/render-env.sh /statpulse/prod >.env.new
mv .env.new .env

set -a
# shellcheck disable=SC1091
source .env
set +a

# CI passes the commit SHA so images match the checked-out compose file; unset keeps the tags from SSM.
if [ -n "${IMAGE_TAG:-}" ]; then
  [[ "$IMAGE_TAG" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "deploy: invalid IMAGE_TAG" >&2; exit 1; }
  for var in API_IMAGE WORKER_IMAGE MIGRATE_IMAGE BACKUP_IMAGE; do
    export "$var=${!var%:*}:$IMAGE_TAG"
  done
fi

registry="${API_IMAGE%%/*}"
aws ecr get-login-password | docker login --username AWS --password-stdin "$registry" >/dev/null

compose_args=(-p statpulse -f docker-compose.prod.yml -f docker-compose.aws.yml)
compose() { docker compose "${compose_args[@]}" "$@"; }
compose pull --quiet
bash infra/rollout.sh "${compose_args[@]}"

for _ in $(seq 1 60); do
  if [ "$(curl -s -o /dev/null -w '%{http_code}' "https://$API_DOMAIN/ready")" = 200 ]; then
    echo "deploy: https://$API_DOMAIN/ready is 200"
    exit 0
  fi
  sleep 2
done
echo "deploy: https://$API_DOMAIN/ready did not return 200 within 120s" >&2
compose ps >&2
exit 1
