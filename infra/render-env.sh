#!/usr/bin/env bash
# Prints every SSM parameter under <path> as KEY=value (KEY = last segment of the name), for Compose's .env.
# Values are never echoed in errors. deploy.sh sources the result as shell, so values are limited to
# letters, digits and . _ : / @ , + = - (URLs, image names, tokens, hex secrets); anything else is refused.
set -euo pipefail
path="${1:?usage: render-env.sh <ssm-path>}"

raw=$(aws ssm get-parameters-by-path --path "$path" --recursive --with-decryption \
  --query 'Parameters[].[Name,Value]' --output text)
if [ -z "$raw" ]; then
  echo "render-env: no parameters under $path" >&2
  exit 1
fi

last_name=""
while IFS= read -r line; do
  if [[ "$line" != "$path"/*$'\t'* ]]; then
    # A line that does not start with a parameter name is the continuation of a multi-line value.
    echo "render-env: invalid value in parameter ${last_name:-$path}" >&2
    exit 1
  fi
  name="${line%%$'\t'*}"
  value="${line#*$'\t'}"
  last_name="$name"
  if [[ ! "$value" =~ ^[A-Za-z0-9._:/@,+=-]+$ ]]; then
    echo "render-env: invalid value in parameter $name" >&2
    exit 1
  fi
  printf '%s=%s\n' "${name##*/}" "$value"
done <<<"$raw"
