#!/usr/bin/env bash
# Tests deploy.sh against stubbed aws, docker and curl; no AWS or Docker access needed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/repo/infra" "$work/bin"
cp "$here/deploy.sh" "$here/render-env.sh" "$here/rollout.sh" "$work/repo/infra/"

reg=123.dkr.ecr.eu-north-1.amazonaws.com
cat >"$work/bin/aws" <<EOF
#!/usr/bin/env bash
case "\$1 \$2" in
  "ssm get-parameters-by-path")
    printf '%s\t%s\n' /statpulse/prod/API_DOMAIN api.example.com /statpulse/prod/POSTGRES_PASSWORD pw \\
      /statpulse/prod/API_IMAGE $reg/statpulse-api:latest /statpulse/prod/WORKER_IMAGE $reg/statpulse-worker:latest \\
      /statpulse/prod/MIGRATE_IMAGE $reg/statpulse-migrate:latest /statpulse/prod/BACKUP_IMAGE $reg/statpulse-backup:latest ;;
  "ecr get-login-password") echo pw ;;
esac
EOF
# Every docker call records the images compose would use.
cat >"$work/bin/docker" <<EOF
#!/usr/bin/env bash
echo "\$API_IMAGE \$WORKER_IMAGE \$MIGRATE_IMAGE \$BACKUP_IMAGE" >>"$work/docker.log"
EOF
printf '#!/usr/bin/env bash\necho 200\n' >"$work/bin/curl"
chmod +x "$work/bin/"*

passed=0
fail() { echo "deploy test failed: $*" >&2; exit 1; }
deploy() { : >"$work/docker.log"; PATH="$work/bin:$PATH" AWS_REGION=eu-north-1 "$@" bash "$work/repo/infra/deploy.sh" >/dev/null 2>"$work/err"; }
only_tag() {
  local want="$reg/statpulse-api:$1 $reg/statpulse-worker:$1 $reg/statpulse-migrate:$1 $reg/statpulse-backup:$1"
  [ -s "$work/docker.log" ] || fail "docker was never called"
  ! grep -vxF "$want" "$work/docker.log" >/dev/null || fail "expected every call with :$1, got: $(sort -u "$work/docker.log")"
}

deploy env IMAGE_TAG=abc123 || fail "deploy with IMAGE_TAG failed: $(cat "$work/err")"
only_tag abc123
passed=$((passed + 1))

deploy env -u IMAGE_TAG || fail "deploy without IMAGE_TAG failed: $(cat "$work/err")"
only_tag latest
passed=$((passed + 1))

if deploy env 'IMAGE_TAG=x;rm -rf /'; then fail "an unsafe IMAGE_TAG must be refused"; fi
grep -q 'deploy: invalid IMAGE_TAG' "$work/err" || fail "names the bad IMAGE_TAG, got: $(cat "$work/err")"
[ ! -s "$work/docker.log" ] || fail "docker must not run with an unsafe IMAGE_TAG"
passed=$((passed + 1))

echo "deploy: $passed passed"
