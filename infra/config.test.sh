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

caddy_ports() { docker compose "$@" -f docker-compose.prod.yml config --format json |
  jq -r '[.services.caddy.ports[] | "\(.published):\(.target)"] | join(" ")'; }
prod_env="$(mktemp)"; trap 'rm -f "$prod_env"' EXIT
grep -v '_PORT=' infra/smoke.env >"$prod_env"
[ "$(caddy_ports --env-file "$prod_env")" = "80:80 443:443" ] ||
  fail "production caddy must publish 80 and 443 by default"
[ "$(caddy_ports --env-file infra/smoke.env)" = "8080:80 8443:443" ] ||
  fail "the smoke test must publish caddy on 8080 and 8443, away from ports CI runners may hold"

trust=infra/iam/github-deploy-trust.json
policy=infra/iam/github-deploy-policy.json
[ -f "$trust" ] && [ -f "$policy" ] || fail "github deploy role files are missing"

jq -e '(.Statement | length) == 1 and (.Statement[0] |
  .Effect == "Allow" and .Action == "sts:AssumeRoleWithWebIdentity"
  and .Principal == {Federated: "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"}
  and .Condition == {StringEquals: {
    "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
    "token.actions.githubusercontent.com:sub": "repo:bantsevich@907803/statpulse@1273822297:ref:refs/heads/main"}})' "$trust" >/dev/null ||
  fail "the deploy role must trust only GitHub OIDC tokens for this repo's main, with exact conditions"

jq -e '[.Statement[] | select([.Action] | flatten | index("ssm:SendCommand")) | [.Resource] | flatten[]]
  | length > 0 and all(. == "arn:aws:ssm:<REGION>::document/AWS-RunShellScript"
    or . == "arn:aws:ec2:<REGION>:<ACCOUNT_ID>:instance/<INSTANCE_ID>")' "$policy" >/dev/null ||
  fail "SendCommand must be limited to AWS-RunShellScript on the one instance"

jq -e '[.Statement[] | select([.Resource] | flatten | index("*")) | [.Action] | flatten[]]
  | all(. == "ecr:GetAuthorizationToken" or . == "ssm:GetCommandInvocation")' "$policy" >/dev/null ||
  fail "only actions without resource scoping may use Resource *"

echo "config: 7 passed"
