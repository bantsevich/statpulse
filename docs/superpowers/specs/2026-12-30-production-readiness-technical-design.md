# StatPulse: production readiness — technical design

Date: 2026-12-30
Status: draft, awaiting approval
Requirements: [2026-12-30-production-readiness-requirements.md](2026-12-30-production-readiness-requirements.md)

How the requirements are built. Intent, users, goals and non-goals live in the requirements document.

## Approaches considered

| Approach                                                                                                         | Trade-off                                                                                                                                    | Verdict                |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| **A. AWS EC2 (`t4g.small`) + Docker Compose**, AWS-native around it (ECR, S3, SSM, CloudWatch, IAM, GitHub OIDC) | Real AWS practice with the pieces used at work, keeps all TimescaleDB features.                                                              | **Chosen by author.**  |
| B. AWS managed (ECS Fargate + RDS + ElastiCache + ALB)                                                           | Most "enterprise" AWS, but RDS has no TimescaleDB extension (hypertables, retention, continuous aggregates are used by existing migrations). | Rejected: TimescaleDB. |
| C. Vercel or other serverless                                                                                    | Request-scoped functions cannot run the always-on BullMQ worker.                                                                             | Rejected.              |

Demo and access decisions are recorded in the requirements document.

## Design

### 1. Deployment topology

```
Browser ──► Netlify (Next.js frontend, /api/* proxy route)
                     │ HTTPS
                     ▼
            AWS EC2 t4g.small (Amazon Linux 2023 or Ubuntu, arm64, Elastic IP)
            Security group: inbound 80/443 only, no SSH (shell via SSM Session Manager)
            Docker Compose:
            ├─ caddy      :443 → api   (automatic Let's Encrypt cert)
            ├─ api        Express, internal port 3001
            ├─ worker     BullMQ worker
            ├─ postgres   timescale/timescaledb (pinned pg15, EBS volume)
            ├─ redis      redis:7-alpine (AOF on, volume)
            └─ backup     daily pg_dump → S3
            Logs: Docker awslogs driver → CloudWatch Logs (14-day retention)
```

- Instance: `t4g.small` (2 vCPU, 2 GB) with 2 GB swap, Postgres `shared_buffers=256MB`, Node `--max-old-space-size=384`; 20 GB gp3 root volume. Images built for `linux/arm64` only.
- Instance IAM role (no access keys on the box): pull from ECR, write to the backup S3 bucket, read SSM parameters, write CloudWatch Logs, SSM managed instance.
- Images live in private ECR repositories (`statpulse-api`, `statpulse-worker`) with a lifecycle rule keeping the last 10 images.
- Secrets live in SSM Parameter Store (SecureString) under `/statpulse/prod/*`; the deploy step renders them into the `.env` Compose reads. Never in git.
- Backups: daily `pg_dump` uploaded to an S3 bucket (versioning off, lifecycle: delete after 30 days, block public access). A restore is tested once by hand and documented in README.
- CloudWatch log retention 14 days.
- Domain: `api.<domain>` pointing to the Elastic IP; Route 53 if the author wants DNS in AWS.
- Infrastructure (EC2, security group, Elastic IP, IAM roles, ECR, S3, Parameter Store, GitHub OIDC provider) is set up by hand in the AWS console, chosen by the author to learn how the pieces fit. Every step is written down in `docs/aws-setup.md` as it is done (what to click, which values, why), including a teardown checklist listing every resource created. IAM policies are kept as JSON files in `infra/iam/` and pasted into the console, so permissions stay reviewable in git.
- One `docker-compose.prod.yml` at repo root; one multi-stage `Dockerfile` per app (`apps/backend-api`, `apps/worker`). Only Caddy publishes ports; Postgres and Redis are not exposed.
- Migrations run with `prisma migrate deploy` as a one-shot container before api/worker start.
- Pin the TimescaleDB image to the same Postgres major used locally (pg15) instead of `latest`.

### 2. CI/CD

- Existing CI (`.github/workflows/ci.yml`) moves to Node 22 (matches `.nvmrc`) and keeps format/lint/typecheck/test/build.
- New deploy job on push to `main` after CI passes: authenticate to AWS through GitHub OIDC (an IAM role trusted only for this repo's `main`; no long-lived AWS keys in GitHub), build arm64 images, push to ECR, then trigger an SSM Run Command on the instance that renders `.env` from Parameter Store, runs migrations and `docker compose pull && docker compose up -d`, and fails the job if `/ready` does not return 200 within a timeout.
- Remove tracked `dist/` folders (`apps/backend-api/dist`, `apps/worker/dist`, `packages/url-safety/dist`) and add `dist/` to `.gitignore`.

### 3. Backend production basics

- `GET /health` (process alive) and `GET /ready` (DB `SELECT 1` and Redis `PING` succeed, else 503). Worker exposes the same pair on a small internal HTTP port for Docker healthchecks.
- Structured JSON logging with pino (request logs in API, job logs in worker) replacing `console.*`.
- Graceful shutdown on SIGTERM/SIGINT: API stops accepting connections; worker closes BullMQ worker (finishing the current job), Prisma and Redis.
- `helmet`, CORS restricted to the Netlify origin (configurable env), rate limit on `/auth/login` and `/auth/register`.
- All browser traffic reaches the API through the Netlify proxy, so the API sees Netlify IPs. The proxy forwards the client IP in `X-Forwarded-For` plus a shared secret header (`PROXY_SECRET`); the API trusts the forwarded IP only when the secret matches, and rate limits use that IP. _(Builder's call.)_
- Abuse limits for a public server: max monitors per user (env, default 10), minimum interval raised from 30 s to 60 s.
- Alert channel API never returns secrets (already returns `botTokenConfigured`; keep it that way and cover with a test).

### 4. Demo account (requirement R1)

- `User.isDemo boolean` (migration). A seed script (`npm run db:seed:demo`, idempotent) creates the demo user and 4–6 public monitors: several stable sites and one endpoint that reliably fails, so incidents and a DOWN state are visible. The demo has one EMAIL channel only (writes delivery logs, sends nothing, needs no secret), so the Alerts page has a real delivery log. _(Builder's call.)_
- Backend middleware rejects every non-GET request from a demo user with 403 and a clear message.
- `POST /auth/demo` returns a token for the demo user (no password exposed). Rate-limited.
- Frontend: "View live demo" button calls the demo route handler; while in demo, a banner and disabled write controls (UI per R1).

### 4a. Registration on request (requirement R2)

- `User.role` (`USER` | `ADMIN`) and `User.status` (`PENDING` | `ACTIVE` | `REJECTED`), migration sets existing users to `ACTIVE`. The author's account is made `ADMIN` by a one-off script (`npm run user:make-admin -- <email>`).
- `POST /auth/register` creates a `PENDING` user and returns 202 with no token; the form says "Request sent, you can log in once it is approved". An optional short "why" field (≤ 280 chars) is stored with the request.
- `POST /auth/login` for `PENDING` returns 403 "awaiting approval", for `REJECTED` 403 "request declined". `requireAuth` also rejects non-`ACTIVE` users, so a status change takes effect on the next request.
- The author is notified of each request through Telegram, reusing the existing Telegram sender, configured by env (`ADMIN_TELEGRAM_BOT_TOKEN`, `ADMIN_TELEGRAM_CHAT_ID`); if unset, only a log line is written. _(Builder's call.)_
- Admin page `/admin/requests` (visible only to `ADMIN`): list of pending requests with email, reason, date; Approve / Reject buttons. Backed by `GET /admin/users?status=PENDING` and `PATCH /admin/users/:id` with `{ status }`, guarded by a `requireAdmin` middleware. _(Builder's call.)_
- Global cap: registration requests are refused when `PENDING` count exceeds an env limit (default 50), plus the per-IP rate limit on `/auth/register`.
- Known limit: without SMTP the applicant is not notified of the decision; they find out on next login attempt. Noted as a follow-up together with real email delivery.

### 5. Frontend: real API

- `apps/frontend/app/lib/api-client.ts` is rewritten to call the backend through the existing proxy route `app/api/[...path]`. Mock files (`dashboard-data.ts`, `ops-mock-data.ts`, localStorage workspace) are deleted.
- Auth token is stored in an httpOnly, Secure, SameSite=Lax cookie set by Next route handlers (login, register, demo, logout); the proxy reads the cookie and adds `Authorization: Bearer`. The browser never sees the JWT. _(Builder's call, chosen over localStorage for XSS safety.)_
- Data refresh by polling (30 s) while the tab is visible.

### 6. UI implementation (requirements R3, R4)

- Split `DashboardWorkspace.tsx` into per-page components while implementing R3.
- Reuse the existing design tokens in `globals.css`; no new design system.
- Delete `DEGRADED` and `region` from `apps/frontend/app/lib/dashboard-types.ts`; status types match the Prisma `MonitorStatus` enum (plus a client-side "paused" derived from `isActive`).
- The range selector changes the `from`/`bucketSeconds` of `GET /monitors/:id/metrics`.

Backend additions the UI needs:

- `GET /monitors` adds per-monitor `uptime24h` and the 24 h status bar series (from the 5-minute continuous aggregate).
- `GET /monitors/:id/summary` (or fields on an existing endpoint, builder's call): uptime 24 h / 7 d / 30 d, last result with status code and error message.
- `GET /incidents?status=open|resolved` across the user's monitors.
- `POST /alert-channels/:id/test` sends a test message through the channel.

### 7. Tests

- Integration tests for API routes (auth, monitors, demo read-only guard, alert channels) against real Postgres/Redis in CI via service containers.
- Unit tests for new pure logic (uptime calculation, demo guard, readiness).
- Worker test for status transition → incident open/close against the DB.
- Frontend: tests for the API client error handling and one smoke test per page are enough.

## Order of work

1. Backend production basics + demo account + registration on request + new read endpoints (with tests).
2. Docker images, `docker-compose.prod.yml`, Caddy, backups; first deploy to EC2.
3. CI/CD auto-deploy, `dist/` removal.
4. Frontend on the real API + cookie auth (mock data deleted).
5. UI cleanup and redesign per section 6.
6. README rewrite (remove outdated "not implemented" lines, add architecture diagram and live demo link).

Each step lands as its own PR. The backend is live before the frontend PR that deletes mock data merges, so the Netlify site built from `main` never points at a missing API. _(Builder's call.)_

## Left to the builder

- Exact pino setup, rate-limit library and thresholds.
- Chart library choice (prefer what is light and works with Next 16; or hand-rolled SVG if simpler).
- Which demo URLs to seed, as long as one reliably fails.
- Endpoint shapes for the new read APIs, following existing module conventions.
