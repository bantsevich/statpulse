#!/usr/bin/env bash
# Tests render-env.sh against a stubbed `aws` command; no AWS access needed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
stub_dir="$(mktemp -d)"
trap 'rm -rf "$stub_dir"' EXIT

# The stub prints whatever STUB_OUTPUT holds, as `aws ssm get-parameters-by-path ... --output text` would.
printf '#!/usr/bin/env bash\nprintf "%%b" "$STUB_OUTPUT"\n' >"$stub_dir/aws"
chmod +x "$stub_dir/aws"

passed=0
fail() { echo "render-env test failed: $*" >&2; exit 1; }
render() { PATH="$stub_dir:$PATH" STUB_OUTPUT="$1" bash "$here/render-env.sh" /statpulse/prod; }

out=$(render '/statpulse/prod/JWT_SECRET\tabc123\n/statpulse/prod/API_DOMAIN\tapi.example.com\n')
[ "$out" = $'JWT_SECRET=abc123\nAPI_DOMAIN=api.example.com' ] || fail "renders KEY=value lines, got: $out"
passed=$((passed + 1))

if err=$(render "/statpulse/prod/BAD\\tva'lue\\n" 2>&1 >/dev/null); then fail "a quote in a value must be refused"; fi
grep -q 'invalid value in parameter /statpulse/prod/BAD' <<<"$err" || fail "names the bad parameter, got: $err"
grep -q "va'lue" <<<"$err" && fail "must not print the secret value"
passed=$((passed + 1))

if err=$(render '/statpulse/prod/KEY\tline1\nline2-secret\n' 2>&1 >/dev/null); then fail "a multi-line value must be refused"; fi
grep -q 'invalid value in parameter /statpulse/prod/KEY' <<<"$err" || fail "names the multi-line parameter, got: $err"
grep -q 'line2-secret' <<<"$err" && fail "must not print the multi-line value"
passed=$((passed + 1))

if err=$(render '/statpulse/prod/CORS_ORIGIN\thttps://a.app, https://b.app\n' 2>&1 >/dev/null); then
  fail "whitespace in a value must be refused: deploy.sh sources .env as shell"
fi
grep -q 'invalid value in parameter /statpulse/prod/CORS_ORIGIN' <<<"$err" || fail "names the parameter with whitespace, got: $err"
passed=$((passed + 1))

if err=$(render '' 2>&1 >/dev/null); then fail "an empty result must be refused"; fi
grep -q 'no parameters under /statpulse/prod' <<<"$err" || fail "explains the empty path, got: $err"
passed=$((passed + 1))

echo "render-env: $passed passed"
