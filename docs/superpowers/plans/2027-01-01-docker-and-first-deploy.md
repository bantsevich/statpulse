# Docker Images and First Deploy to EC2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the API, worker, Postgres, Redis, Caddy and daily backups as one Docker Compose stack, prove it locally and in CI, then deploy it by hand to an EC2 instance set up in the AWS console.

**Architecture:** A root `Dockerfile` builds every image from the npm workspace: targets `api`, `worker`, `migrate` and `backup`. `docker-compose.prod.yml` runs the stack anywhere. `docker-compose.aws.yml` is an overlay used only on EC2 that switches logging to CloudWatch. `infra/deploy.sh` runs on the instance: it renders `.env` from SSM Parameter Store, pulls images from ECR and starts the stack. Step 3 (CI/CD) will trigger the same script through SSM Run Command.

**Tech Stack:** Docker (buildx, linux/arm64 for EC2), Docker Compose v2, Caddy 2, timescale/timescaledb 2.17.2-pg15, redis:7-alpine, AWS CLI v2, Bash.

**Spec:** `docs/superpowers/specs/2026-12-30-production-readiness-technical-design.md` (section 1 "Deployment topology", "Order of work" step 2) and `docs/superpowers/specs/2026-12-30-production-readiness-requirements.md` (R5).

## Global Constraints

- Images built for `linux/arm64` for EC2. CI builds the native architecture for the smoke test only.
- Instance `t4g.small`, 2 GB swap, Postgres `shared_buffers=256MB`, Node `--max-old-space-size=384`, 20 GB gp3 root volume.
- Only Caddy publishes ports (80, 443). Postgres and Redis are not exposed.
- TimescaleDB image pinned to `timescale/timescaledb:2.17.2-pg15`, the same tag CI uses. Never `latest`.
- Redis runs with AOF on, on a named volume.
- Migrations run with `prisma migrate deploy` as a one-shot container before api and worker start.
- Secrets live in SSM Parameter Store (SecureString) under `/statpulse/prod/*`. The deploy step renders them into the `.env` that Compose reads. Never in git.
- Instance IAM role, no access keys on the box: pull from ECR, write to the backup bucket, read `/statpulse/prod/*`, write CloudWatch Logs, SSM managed instance.
- ECR repositories `statpulse-api`, `statpulse-worker`, `statpulse-migrate`, `statpulse-backup`, with a lifecycle rule keeping the last 10 images.
- Backups: daily `pg_dump` to S3. Versioning off, lifecycle deletes after 30 days, public access blocked. A restore is tested once by hand and documented.
- CloudWatch log retention 14 days.
- AWS resources are created by hand in the console, with every step written into `docs/aws-setup.md` (what to click, which values, why) plus a teardown checklist. IAM policies live as JSON in `infra/iam/`.
- Commits carry the author only: no `Co-Authored-By`, no "Generated with Claude".

### Calls made in this plan (deviations from the spec, for review)

- **One root `Dockerfile` with four targets instead of one per app.** The build context has to be the repo root anyway, because the workspace packages are needed. A shared build stage compiles `packages/*` once for both apps.
- **Node 24.16.0 in images, and CI switched to `node-version-file: .nvmrc`.** The spec says "Node 22 (matches `.nvmrc`)", but `.nvmrc` and Netlify are on 24.16.0. Matching `.nvmrc` was the spec's intent.
- **Caddy trusts incoming `X-Forwarded-For`** (`trusted_proxies static 0.0.0.0/0 ::/0`). Caddy then appends to the header instead of replacing it with Netlify's IP. The API already trusts the first XFF entry only when `x-statpulse-proxy-secret` matches (`getClientIp`), so forged headers without the secret change nothing. Sending the secret from the Netlify proxy is step 4.
- **No domain required.** `API_DOMAIN` can be `<elastic-ip-with-dashes>.sslip.io`, which Let's Encrypt accepts. A real domain is a single parameter change.
- **Four ECR repositories instead of two** (api, worker, migrate, backup). Migrate and backup are separate images so the runtime images stay free of the Prisma CLI and the AWS CLI.

## Review Focus

1. A failed migration must keep the old api and worker containers from being replaced by ones that start against an unmigrated schema. Expect `depends_on: migrate: condition: service_completed_successfully`, and `deploy.sh` exiting non-zero.
2. Redis or Postgres not ready at boot must not crash the api. This is the deferred minor from PR #12. Expect api `depends_on` both with `service_healthy`.
3. `docker compose down` / redeploy must not delete data. Expect named volumes for Postgres, Redis and Caddy (certificates). Nothing in `deploy.sh` runs `down -v`.
4. A secret value containing a newline or quote must not corrupt `.env` or leak into logs. `render-env.sh` refuses it with the parameter name only, never the value.
5. The worker must get its 30 s shutdown window on redeploy. Expect `stop_grace_period: 35s` on the worker, since Docker's default 10 s would SIGKILL in-flight checks.

---

## File Structure

```text
Dockerfile                    # targets: api, worker, migrate, backup
.dockerignore
docker-compose.prod.yml       # full stack, runs anywhere
docker-compose.aws.yml        # EC2-only overlay: awslogs logging
infra/
├── Caddyfile
├── backup/backup.sh          # pg_dump -Fc → S3, loops daily
├── deploy.sh                 # on the instance: render env, pull, migrate, up, wait /ready
├── render-env.sh             # SSM /statpulse/prod/* → KEY=value lines
├── render-env.test.sh        # stubbed `aws`, no network
├── smoke.env                 # non-secret values for the local/CI smoke test
├── smoke-test.sh             # build, up, check /ready and demo login, down -v
└── iam/
    ├── instance-trust.json
    └── instance-policy.json
docs/aws-setup.md             # console walkthrough + teardown checklist
```

### Task 1: Images

**Files:**

- Create: `Dockerfile`, `.dockerignore`

**Interfaces:**

- Produces: build targets `api` (CMD `node dist/index.js` in `/app/apps/backend-api`), `worker` (CMD `node dist/index.js` in `/app/apps/worker`), `migrate` (CMD `npx prisma migrate deploy` in `/app/packages/database`), `backup` (from `postgres:15-alpine` + `aws-cli`, ENTRYPOINT `/backup.sh`). The api image also contains `dist/scripts/seed-demo.js` and `dist/scripts/make-admin.js`.

- [ ] **Step 1: Write the checks and watch them fail**

Run: `docker build --target api -t statpulse-api:local .`
Expected: FAIL, no Dockerfile.

- [ ] **Step 2: Write `Dockerfile` and `.dockerignore`**

- Stages: `deps` (`node:24.16.0-bookworm-slim`, `npm ci`), `build` (`npm run build --workspace=@statpulse/database --workspace=@statpulse/url-safety --workspace=@statpulse/notifications --workspace=@statpulse/api --workspace=@statpulse/worker`), `prod-deps` (`npm ci --omit=dev --workspace=@statpulse/api --workspace=@statpulse/worker --include-workspace-root=false`, then copy the packages' `dist/`).
- Runtime targets run as user `node` with `NODE_ENV=production` and `NODE_OPTIONS=--max-old-space-size=384`.
- `migrate` is built from `build`, which has the Prisma CLI.
- `.dockerignore` excludes `node_modules`, `**/dist`, `.env*` except `.env.example`, `.git`, `apps/frontend`, `.superpowers`, `docs`.
- Add `infra/backup/backup.sh` as a placeholder that exits 1 with the message "not implemented". Task 3 replaces it.

- [ ] **Step 3: Run the checks**

Run: `for t in api worker migrate backup; do docker build -q --target $t -t statpulse-$t:local . || exit 1; done`
Expected: four image ids.

Run: `docker run --rm statpulse-api:local id -u`
Expected: not `0`.

Run: `docker run --rm statpulse-api:local node -e "require('vitest')"`
Expected: FAIL `Cannot find module 'vitest'`. Dev dependencies are not in the runtime image.

Run: `docker run --rm statpulse-api:local ls dist/scripts`
Expected: lists `make-admin.js` and `seed-demo.js`.

Run: `docker run --rm statpulse-api:local grep -r "JWT_SECRET=" / --include=.env -l 2>/dev/null | head -1`
Expected: empty. No `.env` baked in.

- [ ] **Step 4: Commit**

```bash
git add Dockerfile .dockerignore infra/backup/backup.sh
git commit -m "build: docker images for api, worker, migrate and backup"
```

### Task 2: Compose stack, Caddy and smoke test (local and CI)

**Files:**

- Create: `docker-compose.prod.yml`, `infra/Caddyfile`, `infra/smoke.env`, `infra/smoke-test.sh`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**

- Consumes: Task 1 targets.
- Produces: services `caddy`, `migrate`, `api`, `worker`, `postgres`, `redis`, `backup`. Image names come from `${API_IMAGE}`, `${WORKER_IMAGE}`, `${MIGRATE_IMAGE}`, `${BACKUP_IMAGE}`, and each service also has a `build:` section pointing at its target. Compose reads `POSTGRES_PASSWORD`, `JWT_SECRET`, `PROXY_SECRET`, `API_DOMAIN`, `CORS_ORIGIN`, `BACKUP_S3_URI`, `ADMIN_TELEGRAM_BOT_TOKEN`, `ADMIN_TELEGRAM_CHAT_ID` from `.env`. `DATABASE_URL` and `REDIS_URL` are composed inside the file. Volumes: `pgdata`, `redisdata`, `caddydata`, `caddyconfig`.

- [ ] **Step 1: Write `infra/smoke-test.sh` and watch it fail**

The script uses `docker compose -p statpulse-smoke --env-file infra/smoke.env -f docker-compose.prod.yml`, with `trap` running `down -v` on exit. In order, it:

1. Asserts `docker compose config --format json` shows `ports` only on `caddy`.
2. Runs `up -d --build --wait` with `--scale backup=0`.
3. Polls `curl -sk https://localhost/ready` until HTTP 200, for at most 120 s.
4. Runs `run --rm api node dist/scripts/seed-demo.js`, then checks that `curl -sk -X POST https://localhost/auth/demo` returns a JSON body with `token`.
5. Asserts `curl -sk -X POST https://localhost/auth/demo -H 'X-Forwarded-For: 1.2.3.4'` still works. The header passes Caddy without breaking anything.
6. Runs `restart postgres redis`, then polls `/ready` until 200 again. This is Review Focus 2 at runtime.
7. Prints `SMOKE OK`.

`infra/smoke.env` holds throwaway values: `API_DOMAIN=localhost` (Caddy issues an internal cert), `CORS_ORIGIN=http://localhost:3000`, test-only secrets, and the four `*_IMAGE=statpulse-*:local` names.

Run: `bash infra/smoke-test.sh`
Expected: FAIL, no `docker-compose.prod.yml`.

- [ ] **Step 2: Write `docker-compose.prod.yml` and `infra/Caddyfile`**

- `postgres`: `timescale/timescaledb:2.17.2-pg15`, `command: postgres -c shared_buffers=256MB`, healthcheck `pg_isready`, volume `pgdata`.
- `redis`: `redis:7-alpine`, `command: redis-server --appendonly yes`, healthcheck `redis-cli ping`, volume `redisdata`.
- `migrate`: `restart: "no"`, depends on `postgres` healthy.
- `api` and `worker`: depend on `migrate` completed successfully and on `postgres` and `redis` healthy. Healthchecks `node -e "fetch('http://localhost:3001/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"` (worker: port 3002). Worker gets `stop_grace_period: 35s`.
- `caddy`: `caddy:2-alpine`, ports `80:80`, `443:443`, depends on `api` healthy, volumes `caddydata` and `caddyconfig`.
- `backup`: starts with the stack in production (see Task 3).
- Every long-running service gets `restart: unless-stopped`.
- `infra/Caddyfile`: global `servers { trusted_proxies static 0.0.0.0/0 ::/0 }`, site `{$API_DOMAIN}` with `reverse_proxy api:3001`.

- [ ] **Step 3: Run the smoke test**

Run: `bash infra/smoke-test.sh`
Expected: last line `SMOKE OK`; afterwards `docker volume ls | grep statpulse-smoke` is empty.

- [ ] **Step 4: Add a `smoke` job to CI**

Add the job in `.github/workflows/ci.yml`: `needs: integrity-check`, `runs-on: ubuntu-latest`, steps `actions/checkout` and `bash infra/smoke-test.sh`. In the same file, switch `node-version: 22` to `node-version-file: .nvmrc`.

- [ ] **Step 5: Commit**

```bash
git add docker-compose.prod.yml infra/Caddyfile infra/smoke.env infra/smoke-test.sh .github/workflows/ci.yml
git commit -m "build: production compose stack with caddy and smoke test"
```

### Task 3: Backups to S3

**Files:**

- Modify: `infra/backup/backup.sh`, `docker-compose.prod.yml`, `infra/smoke-test.sh`

**Interfaces:**

- Produces: `backup.sh` needs `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` and `BACKUP_S3_URI` (e.g. `s3://statpulse-backups-<suffix>/daily`). It writes `${BACKUP_S3_URI}/statpulse-<UTC yyyy-mm-ddTHHMMSSZ>.dump` in `pg_dump -Fc` format. With `--once` it makes one backup and exits. Otherwise it loops every `BACKUP_INTERVAL_SECONDS` (default `86400`).

- [ ] **Step 1: Add the failing smoke check**

In `smoke-test.sh`, before `SMOKE OK`:

- `run --rm -e BACKUP_S3_URI= backup --once` must exit non-zero, and its output must contain `BACKUP_S3_URI is required`.
- `run --rm --entrypoint pg_dump backup --version` must print a version starting with 15.

Run: `bash infra/smoke-test.sh`
Expected: FAIL at the backup check (the placeholder prints "not implemented").

- [ ] **Step 2: Implement `backup.sh`**

- Use `set -euo pipefail` and check every required variable.
- Pipe `pg_dump -Fc` into `aws s3 cp - <key>`.
- Log one line per run, with the key and size, never the password.
- A failed run logs and exits non-zero under `--once`. In loop mode it logs and tries again at the next interval.
- The compose `backup` service gets `PG*` from the same `.env`, `PGHOST=postgres`, and depends on `postgres` healthy.

- [ ] **Step 3: Run the smoke test**

Run: `bash infra/smoke-test.sh`
Expected: `SMOKE OK`.

- [ ] **Step 4: Commit**

```bash
git add infra/backup/backup.sh docker-compose.prod.yml infra/smoke-test.sh
git commit -m "feat(infra): daily pg_dump backups to s3"
```

### Task 4: Deploy script and env rendering

**Files:**

- Create: `infra/render-env.sh`, `infra/render-env.test.sh`, `infra/deploy.sh`, `docker-compose.aws.yml`

**Interfaces:**

- Produces:
  - `render-env.sh <ssm-path>` prints `KEY=value` lines to stdout, one per parameter under the path (the name's last segment is the key). It uses `aws ssm get-parameters-by-path --recursive --with-decryption --query 'Parameters[].[Name,Value]' --output text`. It exits 1 with `invalid value in parameter <name>` if a value contains a newline, `"`, `'`, `$`, or a backtick.
  - `deploy.sh`, run from `/opt/statpulse` on the instance:
    1. render `.env` (mode 600) from `/statpulse/prod`;
    2. `aws ecr get-login-password | docker login`;
    3. `docker compose -f docker-compose.prod.yml -f docker-compose.aws.yml pull`;
    4. `up -d --wait` (migrate runs first through `depends_on`);
    5. poll `https://$API_DOMAIN/ready` for up to 120 s;
    6. exit non-zero on any failure.
  - `docker-compose.aws.yml` sets `logging: { driver: awslogs, options: { awslogs-region: ${AWS_REGION}, awslogs-group: /statpulse/prod, awslogs-stream: <service> } }` on every service.

- [ ] **Step 1: Write `render-env.test.sh` and watch it fail**

The test puts a stub `aws` first on `PATH` that prints fixed tab-separated `Name\tValue` lines, then asserts:

- `/statpulse/prod/JWT_SECRET	abc123` renders the line `JWT_SECRET=abc123`;
- a value with a quote exits 1, and stderr contains `invalid value in parameter /statpulse/prod/BAD` but not the value itself;
- an empty path result exits 1 with `no parameters under /statpulse/prod`.

Run: `bash infra/render-env.test.sh`
Expected: FAIL, `render-env.sh` missing.

- [ ] **Step 2: Implement `render-env.sh`, `deploy.sh`, `docker-compose.aws.yml`**

- [ ] **Step 3: Run checks**

Run: `bash infra/render-env.test.sh`
Expected: `render-env: 3 passed`.

Run: `bash -n infra/deploy.sh && docker compose --env-file infra/smoke.env -f docker-compose.prod.yml -f docker-compose.aws.yml config -q`
Expected: no output, exit 0. Set `AWS_REGION=eu-central-1` in the shell for this check.

Run: `grep -n "down -v\|volume rm\|prune" infra/deploy.sh`
Expected: no matches (Review Focus 3).

- [ ] **Step 4: Add `render-env.test.sh` to CI** as a step in the `smoke` job.

- [ ] **Step 5: Commit**

```bash
git add infra/render-env.sh infra/render-env.test.sh infra/deploy.sh docker-compose.aws.yml .github/workflows/ci.yml
git commit -m "feat(infra): deploy script rendering env from ssm parameter store"
```

### Task 5: IAM policies and the AWS setup guide

**Files:**

- Create: `infra/iam/instance-trust.json`, `infra/iam/instance-policy.json`, `docs/aws-setup.md`
- Modify: `README.md` (short "Deployment" section linking `docs/aws-setup.md`), `.env.example` (comment block listing the `/statpulse/prod/*` parameters)

**Interfaces:**

- Produces: the parameter list `/statpulse/prod/{POSTGRES_PASSWORD,JWT_SECRET,PROXY_SECRET,ADMIN_TELEGRAM_BOT_TOKEN,ADMIN_TELEGRAM_CHAT_ID}` (SecureString) and `/statpulse/prod/{API_DOMAIN,CORS_ORIGIN,BACKUP_S3_URI,AWS_REGION,API_IMAGE,WORKER_IMAGE,MIGRATE_IMAGE,BACKUP_IMAGE}` (String). Task 6 and step 3's deploy job use the same names.

- [ ] **Step 1: Write the policies**

- The trust policy allows `ec2.amazonaws.com`.
- The permission policy allows:
  - `ecr:GetAuthorizationToken` on `*`;
  - ECR pull actions on the four repositories;
  - `s3:PutObject` on the backup bucket prefix;
  - `ssm:GetParametersByPath` on `parameter/statpulse/prod` and `parameter/statpulse/prod/*`, plus `kms:Decrypt` on the AWS-managed SSM key through `kms:ViaService`;
  - `logs:CreateLogStream` and `logs:PutLogEvents` on `log-group:/statpulse/prod:*`.
- Session Manager is covered by attaching the AWS managed `AmazonSSMManagedInstanceCore`.
- Account id, region and bucket name are `<ACCOUNT_ID>`, `<REGION>` and `<BACKUP_BUCKET>` placeholders, replaced when pasting.

Run: `for f in infra/iam/*.json; do jq -e . "$f" >/dev/null || exit 1; done; echo ok`
Expected: `ok`.

- [ ] **Step 2: Write `docs/aws-setup.md`**

Sections, in the order the author clicks through them:

1. Region choice.
2. ECR repositories plus lifecycle rule.
3. S3 bucket plus lifecycle and public-access block.
4. CloudWatch log group `/statpulse/prod` with 14-day retention.
5. IAM role from `infra/iam/`.
6. SSM parameters, with how to generate secrets (`openssl rand -hex 32`; values must not contain quotes or `$`).
7. Security group 80/443 in, no 22.
8. EC2 `t4g.small`, Amazon Linux 2023 arm64, 20 GB gp3, the role attached.
9. Elastic IP.
10. DNS: a real domain, or `<ip-with-dashes>.sslip.io`.
11. Bootstrap over Session Manager: docker, compose plugin, 2 GB swap, `/opt/statpulse` with the compose files, `infra/` and `deploy.sh`.
12. First push of arm64 images from the laptop (`docker buildx build --platform linux/arm64 --target <t> --push`).
13. First `deploy.sh`.
14. `make-admin` and `seed-demo` through `docker compose run --rm api node dist/scripts/...`.
15. Backup check and restore drill (`pg_restore` into a scratch database).
16. Teardown checklist listing every resource above, in deletion order.

Each step says what to click, which values, and why.

- [ ] **Step 3: Check**

Run: `npm run format:check`
Expected: passes.

- [ ] **Step 4: Commit**

```bash
git add infra/iam docs/aws-setup.md README.md .env.example
git commit -m "docs: aws console setup guide and iam policies"
```

### Task 6: First deploy with the author (manual, guided)

No code. The author does the clicking in the AWS console, following `docs/aws-setup.md`. The executor guides, runs the laptop-side commands (image pushes) once the author has authenticated the AWS CLI, and fixes the guide wherever reality differs.

- [ ] **Step 1:** Walk through sections 1–12 with the author. Correct the guide inline where console labels or values differ.
- [ ] **Step 2:** The author runs `deploy.sh` on the instance. Expected: exit 0.
- [ ] **Step 3:** From the laptop, `curl -s https://<API_DOMAIN>/ready` returns `{"ready":true,...}`, and `curl -s -X POST https://<API_DOMAIN>/auth/demo` returns a token.
- [ ] **Step 4:** Run `backup --once` on the instance. Expected: a `.dump` object appears in the bucket. The restore drill succeeds and is recorded in the guide.
- [ ] **Step 5:** Logs for `api` appear in CloudWatch group `/statpulse/prod`.
- [ ] **Step 6: Commit** guide corrections: `git commit -m "docs: aws setup corrections from first deploy"`.
