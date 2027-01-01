# Backend production basics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the API and worker production-ready and add the backend for the live demo, registration on request and the new UI read endpoints (spec "Order of work", step 1).

**Architecture:** Changes stay inside the existing layered modules (`routes → controller → service → repository`, validation via `normalize*` + `AppError`). A new tiny package `@statpulse/notifications` holds the channel senders so the API (test-send, admin notifications) and the worker share one implementation. Integration tests run the real Express app against a separate TimescaleDB database and Redis.

**Tech Stack:** Express 4, Prisma 7 + TimescaleDB (pg15), BullMQ, Vitest, supertest, pino / pino-http, helmet, cors, express-rate-limit, tsx (scripts).

**Spec:** `docs/superpowers/specs/2026-12-30-production-readiness-technical-design.md` (sections 3, 4, 4a, 6 "Backend additions", 7) and `docs/superpowers/specs/2026-12-30-production-readiness-requirements.md` (R1, R2, R5).

## Global Constraints

- Branch: `feat/backend-production-basics`; one PR to `main` at the end.
- Run npm scripts from the repo root; workspace packages are consumed from `dist/`, so rebuild a package after editing it (`npm run build --workspace=<name>`).
- Every new env var is added to `.env.example` with a safe placeholder, and read in `apps/backend-api/src/config/env.ts` (API) or at the top of the worker entry.
- Minimum check interval: 60 s. Max monitors per user: env `MAX_MONITORS_PER_USER`, default 10. Max pending registration requests: env `MAX_PENDING_REGISTRATIONS`, default 50. Registration reason: optional, ≤ 280 characters.
- API responses never contain `passwordHash` or alert channel secrets (`botToken`).
- Unit tests: `*.test.ts`; integration tests: `*.int.test.ts` (need Postgres + Redis). Done = `npm run lint && npm run typecheck && npm test && npm run test:integration && npm run format:check` green from the root.
- Error responses keep the existing shape `{ "error": "<message>" }`; success responses keep `{ "data": ... }`.

## Review Focus

1. A token issued before the user was rejected (or never approved) must stop working on the next request, not at token expiry → Task 6 test `rejects a token whose user is no longer ACTIVE`.
2. The demo user must be refused on every non-GET route, including `POST /alert-channels/:id/test` and `PUT`/`PATCH`/`DELETE` → Task 7 test `demo user gets 403 on every write`.
3. A client forging `X-Forwarded-For` without the proxy secret must not change its rate-limit identity → Task 3 test `ignores X-Forwarded-For without the proxy secret`.
4. A monitor with no checks yet (just created, or paused before the first check) must return `uptime: null`, an all-null status bar and `lastResult: null`, not a 500 → Task 9 test `monitor without results`.
5. Registering again with an email that is already pending (any letter case) returns 409, not a second request → Task 6 test `duplicate pending email`.

---

### Task 1: Integration test harness

**Files:**

- Create: `.env.test` (committed; local test values only: `DATABASE_URL=postgresql://statpulse:statpulse_local_password@localhost:5432/statpulse_test`, `REDIS_URL=redis://localhost:6379/1`, `JWT_SECRET=test-secret-not-for-production`, `LOG_LEVEL=silent`)
- Create: `apps/backend-api/vitest.config.ts`, `apps/backend-api/vitest.integration.config.ts`
- Create: `apps/backend-api/src/test/global-setup.ts`, `apps/backend-api/src/test/db.ts`
- Create: `apps/backend-api/src/app.int.test.ts`
- Modify: `apps/backend-api/package.json`, root `package.json`, `.github/workflows/ci.yml`, `README.md` (one "Integration tests" subsection)

**Interfaces:**

- Produces: `resetDatabase(): Promise<void>` in `src/test/db.ts` (truncates `"AlertDeliveryLog","AlertChannel","Incident","MonitorResult","Monitor","User"` with `CASCADE`); script `npm run test:integration` (root runs `dotenv -e .env.test -- npm run test:integration --workspaces --if-present`).

- [ ] **Step 1:** Create branch `feat/backend-production-basics`. Add devDependencies `supertest`, `@types/supertest`, `tsx` to `@statpulse/api`.
- [ ] **Step 2:** `vitest.config.ts` excludes `**/*.int.test.ts`; `vitest.integration.config.ts` includes only `src/**/*.int.test.ts`, `fileParallelism: false`, `globalSetup: ['src/test/global-setup.ts']`. Add API script `"test:integration": "vitest run --config vitest.integration.config.ts"`.
- [ ] **Step 3:** `global-setup.ts`: throw unless `process.env.DATABASE_URL` contains `_test` (protects the dev DB), then run `npx prisma migrate deploy` with `cwd` = `packages/database` via `execSync`, `stdio: 'inherit'`.
- [ ] **Step 4: Write the test** `app.int.test.ts`:

```ts
it('GET /health returns ok', async () => {
  const res = await request(createApp()).get('/health');
  expect(res.status).toBe(200);
  expect(res.body.status).toBe('ok');
});
```

- [ ] **Step 5:** Create the test DB once locally: `docker exec statpulse-postgres-dev createdb -U statpulse statpulse_test`. Run `npm run test:integration` → PASS.
- [ ] **Step 6:** CI: Node 22; job services `timescale/timescaledb:2.17.2-pg15` (env matching `.env.test`, db `statpulse_test`, health-cmd `pg_isready`) and `redis:7-alpine`; add step `npm run test:integration` after `npm test`; set `DATABASE_URL`/`REDIS_URL`/`JWT_SECRET` from `.env.test` values at job level so `npm test` and build also see them.
- [ ] **Step 7:** Document the `createdb` command and `npm run test:integration` in README. Commit `test: add integration test harness`.

---

### Task 2: Structured logging, readiness, graceful shutdown (API)

**Files:**

- Create: `apps/backend-api/src/shared/logger.ts`, `apps/backend-api/src/shared/http/readiness.ts`, `apps/backend-api/src/shared/http/readiness.test.ts`
- Modify: `src/app.ts`, `src/index.ts`, `src/shared/http/error-handler.ts`, `src/modules/monitors/monitor.service.ts` (replace `console.log`), `src/config/env.ts`, `src/app.int.test.ts`

**Interfaces:**

- Produces: `logger` (pino instance, level from env `LOG_LEVEL`, default `info`); `checkReadiness(checks: Record<string, () => Promise<unknown>>): Promise<{ ready: boolean; checks: Record<string, 'ok' | 'fail'> }>`.

- [ ] **Step 1: Write failing unit tests** in `readiness.test.ts`:
  - `all checks ok → { ready: true, checks: { db: 'ok', redis: 'ok' } }`
  - `a rejecting check → ready: false and that check 'fail'` (the other stays `'ok'`).
- [ ] **Step 2:** Run `npm test --workspace=@statpulse/api` → FAIL.
- [ ] **Step 3:** Implement `checkReadiness` with `Promise.allSettled`. Add `GET /ready` in `app.ts`: checks `db: () => prisma.$queryRaw\`SELECT 1\``, `redis: async () => (await monitorQueue.client).ping()`; 200 with the result when ready, 503 otherwise. Add `pino-http`with`logger`(skip`/health`and`/ready`via`autoLogging.ignore`). Error handler logs with `logger.error({ err }, ...)`and returns`"Unexpected API error"` for non-`AppError` (no internal messages leak on 500).
- [ ] **Step 4:** Run unit tests → PASS. Add int test `GET /ready returns 200 with db and redis ok`; run `npm run test:integration` → PASS.
- [ ] **Step 5:** `index.ts`: keep the `server` from `app.listen`; on `SIGTERM`/`SIGINT` log, `server.close()`, then `monitorQueue.close()`, `prisma.$disconnect()`, `process.exit(0)`; force-exit with code 1 after 10 s. Replace all `console.*` in `apps/backend-api/src` with `logger`.
- [ ] **Step 6:** Commit `feat(api): structured logs, readiness, graceful shutdown`.

---

### Task 3: Security headers, CORS, trusted client IP, auth rate limits

**Files:**

- Create: `apps/backend-api/src/shared/http/client-ip.ts`, `client-ip.test.ts`, `apps/backend-api/src/shared/http/rate-limits.ts`, `apps/backend-api/src/modules/auth/auth.int.test.ts`
- Modify: `src/app.ts`, `src/modules/auth/auth.routes.ts`, `src/config/env.ts`, `.env.example`

**Interfaces:**

- Consumes: `logger` (Task 2).
- Produces: `getClientIp(req: Request, proxySecret: string | undefined): string`; `loginLimiter`, `registerLimiter`, `demoLimiter` (express-rate-limit, `keyGenerator: (req) => getClientIp(req, env.proxySecret)`); env `CORS_ORIGIN` (comma-separated), `PROXY_SECRET` (optional).

- [ ] **Step 1: Write failing unit tests** `client-ip.test.ts`:
  - `uses the first X-Forwarded-For address when x-statpulse-proxy-secret matches` → `'203.0.113.7'` from `'203.0.113.7, 10.0.0.1'`.
  - `ignores X-Forwarded-For without the proxy secret` → returns `req.ip`.
  - `ignores X-Forwarded-For when PROXY_SECRET is unset` → `req.ip`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `getClientIp`; compare the secret with `timingSafeEqual` on equal-length buffers. Run → PASS.
- [ ] **Step 4:** In `app.ts` add `helmet()` and `cors({ origin: env.corsOrigins })` before routes. Limits: login 10 per 15 min, register 5 per hour, demo 30 per 15 min, `standardHeaders: 'draft-7'`, `legacyHeaders: false`, message `{ error: 'Too many requests, try again later' }`. Apply in `auth.routes.ts`.
- [ ] **Step 5: Integration test** `auth.int.test.ts`: `11th failed login from one IP returns 429`. Run `npm run test:integration` → PASS.
- [ ] **Step 6:** Commit `feat(api): helmet, cors, trusted client ip, auth rate limits`.

---

### Task 4: Abuse limits and secret-free channel responses

**Files:**

- Modify: `src/modules/monitors/monitor.validation.ts` (`MIN_INTERVAL_SECONDS = 60`), `monitor.validation.test.ts`, `monitor.service.ts`, `monitor.repository.ts`, `src/config/env.ts`, `.env.example`
- Create: `src/modules/monitors/monitor.int.test.ts`, `src/modules/alert-channels/alert-channel.int.test.ts`
- Create: `src/test/auth.ts` with `createActiveUser(email?: string): Promise<{ id: string; token: string }>` (inserts an ACTIVE user via Prisma and signs with `issueAuthToken`; after Task 6 it sets `status: 'ACTIVE'` explicitly)

**Interfaces:**

- Produces: `countUserMonitors(userId: string): Promise<number>` in `monitor.repository.ts`; `createActiveUser` test helper used by all later int tests.

- [ ] **Step 1: Failing tests:** unit `normalizeIntervalSeconds(59)` throws `intervalSeconds must be at least 60`; int `creating the 11th monitor returns 403 "Monitor limit reached (10)"`; int `GET /alert-channels never includes botToken` (create a TELEGRAM channel, assert `JSON.stringify(res.body)` does not contain the token value and `botTokenConfigured === true`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Change the constant; in `createHttpMonitor` check `countUserMonitors(userId) >= env.maxMonitorsPerUser` before creating → `AppError(\`Monitor limit reached (${limit})\`, 403)`. Use `https://example.com` in tests (passes SSRF checks; needs DNS in CI).
- [ ] **Step 4:** Run unit + int → PASS. Commit `feat(api): monitor limits and 60s minimum interval`.

---

### Task 5: `@statpulse/notifications` package

**Files:**

- Create: `packages/notifications/package.json` (name `@statpulse/notifications`, scripts like `@statpulse/url-safety`), `tsconfig.json`, `tsconfig.build.json`, `src/index.ts`, `src/index.test.ts`
- Modify: `apps/worker/src/alert-delivery.ts`, `apps/worker/package.json`, `apps/backend-api/package.json`

**Interfaces:**

- Produces:
  - `sendTelegramMessage(input: { botToken: string; chatId: string; text: string }): Promise<string>` — throws `Error('Telegram delivery failed: <status> <body>')` on non-2xx.
  - `sendChannelMessage(channel: { type: 'TELEGRAM' | 'EMAIL'; config: unknown }, text: string): Promise<string>` — EMAIL returns `'Email delivery logged locally'` (no SMTP, per non-goals).

- [ ] **Step 1: Failing tests** with `vi.stubGlobal('fetch', ...)`: posts `{ chat_id, text, disable_web_page_preview: true }` to `https://api.telegram.org/bot<token>/sendMessage`; non-ok response rejects with the status in the message; EMAIL resolves to the fixed string without calling fetch.
- [ ] **Step 2:** Run `npm test --workspace=@statpulse/notifications` → FAIL. **Step 3:** Move the sender out of `alert-delivery.ts` into the package; worker imports `sendChannelMessage`. Build the package.
- [ ] **Step 4:** Package tests PASS; worker tests still PASS. Commit `refactor: extract channel senders into @statpulse/notifications`.

---

### Task 6: User status, roles and registration on request

**Files:**

- Modify: `packages/database/prisma/schema.prisma`; Create migration `packages/database/prisma/migrations/20261230000000_user_access_control/migration.sql`
- Modify: `src/modules/auth/auth.repository.ts`, `auth.service.ts`, `auth.controller.ts`, `auth.middleware.ts`, `auth.validation.ts`, `auth.validation.test.ts` (create if missing), `auth.int.test.ts`, `src/test/auth.ts`, all routers using `requireAuth`
- Create: `src/modules/auth/admin-notifier.ts`

**Interfaces:**

- Consumes: `sendTelegramMessage` (Task 5), `logger` (Task 2), `registerLimiter` (Task 3).
- Produces:
  - Prisma: `enum UserRole { USER ADMIN }`, `enum UserStatus { PENDING ACTIVE REJECTED }`, `User.role UserRole @default(USER)`, `User.status UserStatus @default(PENDING)`, `User.isDemo Boolean @default(false)`, `User.reason String?`, `@@index([status, createdAt])`.
  - `AuthContext = { userId: string; email: string; role: 'USER' | 'ADMIN'; isDemo: boolean }`.
  - `requireAuth` becomes async (wrap with `asyncHandler` or catch → `next(err)`): verifies the token, loads the user, 401 if missing, 403 `Account is not active` unless `ACTIVE`.
  - `normalizeReason(value: unknown): string | undefined` (trim, empty → undefined, > 280 → `AppError('reason must be at most 280 characters')`).
  - `notifyAdmin(text: string): Promise<void>` — Telegram if `ADMIN_TELEGRAM_BOT_TOKEN` and `ADMIN_TELEGRAM_CHAT_ID` are set, else `logger.info`; never throws (logs failures).

- [ ] **Step 1:** Migration SQL adds the enums and columns with `status` default `'ACTIVE'` first (existing users become ACTIVE), then `ALTER COLUMN "status" SET DEFAULT 'PENDING'`. Run `npm run db:migrate`, `npm run db:build`.
- [ ] **Step 2: Failing tests:** unit `normalizeReason` (undefined, trims, 281 chars throws). Int:
  - `register creates a PENDING request and returns 202 without a token` (body `{ data: { status: 'PENDING' } }`).
  - `duplicate pending email` → second register with `Foo@Example.com` after `foo@example.com` returns 409.
  - `login while PENDING returns 403 "Your access request is awaiting approval"`; `login while REJECTED returns 403 "Your access request was declined"`.
  - `rejects a token whose user is no longer ACTIVE` (ACTIVE user gets token → set status REJECTED in DB → `GET /monitors` 403).
  - `register returns 503 "Registration requests are temporarily closed" when MAX_PENDING_REGISTRATIONS pending exist` (insert 50 PENDING users with `prisma.user.createMany`, then register once more; no env overrides).
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implement: `registerUser` stores `reason`, returns `{ status: 'PENDING' }`, calls `notifyAdmin(\`New access request: ${email}\n${reason ?? ''}\`)`without awaiting failures; controller responds 202.`loginUser`checks status after the password check.`meController`returns`role`and`isDemo`. `createActiveUser`sets`status: 'ACTIVE'`.
- [ ] **Step 5:** Run unit + int → PASS. Commit `feat(api): registration on request with user status`.

---

### Task 7: Demo account

**Files:**

- Create: `src/modules/auth/demo-guard.ts`, `src/scripts/seed-demo.ts`, `src/modules/auth/demo.int.test.ts`
- Modify: `auth.routes.ts`, `auth.controller.ts`, `auth.service.ts`, `monitor.routes.ts`, `alert-channel.routes.ts`, `src/config/env.ts`, API `package.json`, root `package.json`, `.env.example`

**Interfaces:**

- Consumes: `AuthContext.isDemo` (Task 6), `demoLimiter` (Task 3).
- Produces: `rejectDemoWrites` middleware (after `requireAuth`; non-GET/HEAD from `isDemo` → 403 `The demo account is read-only`); `POST /auth/demo` → `{ data: { user, token } }` for the user with `email = env.demoUserEmail` (default `demo@statpulse.dev`) and `isDemo = true`, 404 `Demo is not available` if absent; root script `db:seed:demo` → `dotenv -e .env -- npm run seed:demo --workspace=@statpulse/api`, API script `"seed:demo": "tsx src/scripts/seed-demo.ts"`.

- [ ] **Step 1: Failing int tests:**
  - `POST /auth/demo returns a token for the seeded demo user` (call the seed function directly).
  - `demo user can GET /monitors`.
  - `demo user gets 403 on every write`: `POST /monitors`, `PATCH /monitors/:id`, `DELETE /monitors/:id`, `POST /alert-channels`, `POST /alert-channels/:id/test` (route from Task 9 — add this assertion in Task 9 if executing in order).
  - `seed is idempotent` (run twice → still one demo user, same monitor count).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. `seed-demo.ts` exports `seedDemo(): Promise<void>` and runs it when executed directly; it upserts the demo user (`status: 'ACTIVE'`, `isDemo: true`, random unusable password hash), 4–6 monitors with `intervalSeconds: 60` (e.g. `https://github.com`, `https://www.wikipedia.org`, `https://www.cloudflare.com`, `https://example.com`, plus one that reliably fails: `https://example.com/statpulse-demo-404` with `expectedStatus: 200`), and one EMAIL channel `Demo inbox` (`demo@statpulse.dev`). Monitors get scheduled by the existing `syncActiveMonitorSchedulers` at API start.
- [ ] **Step 4:** Run → PASS. Commit `feat(api): read-only demo account`.

---

### Task 8: Admin approval endpoints

**Files:**

- Create: `src/modules/admin/admin.routes.ts`, `admin.controller.ts`, `admin.service.ts`, `admin.repository.ts`, `admin.validation.ts`, `admin.validation.test.ts`, `admin.int.test.ts`, `src/modules/auth/require-admin.ts`, `src/scripts/make-admin.ts`
- Modify: `src/app.ts`, API `package.json`, root `package.json`

**Interfaces:**

- Consumes: `requireAuth`, `AuthContext.role` (Task 6).
- Produces: `requireAdmin` (403 `Admin access required` unless `role === 'ADMIN'`); `GET /admin/users?status=PENDING|ACTIVE|REJECTED` (default `PENDING`, newest first, fields `id, email, reason, status, createdAt`); `PATCH /admin/users/:id` with `{ status: 'ACTIVE' | 'REJECTED' }` → updated user; `normalizeUserStatusFilter(value: unknown)`, `normalizeStatusChange(value: unknown)`; root script `user:make-admin` → `dotenv -e .env -- npm run make-admin --workspace=@statpulse/api --`, API `"make-admin": "tsx src/scripts/make-admin.ts"` (takes the email argument, sets `role: ADMIN, status: ACTIVE`, exits 1 with a message if the user does not exist).

- [ ] **Step 1: Failing tests:** unit validation (unknown status → 400). Int: `non-admin gets 403 on /admin/users`; `admin lists pending requests with reason`; `admin approves → user can log in`; `admin rejects → login returns 403 declined`; `PATCH unknown id → 404`; admin cannot change an `isDemo` user (409 `The demo account cannot be changed`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement following the monitors module layering. **Step 4:** Run → PASS. Commit `feat(api): admin approval of access requests`.

---

### Task 9: Read endpoints for the UI and channel test-send

**Files:**

- Create migration `packages/database/prisma/migrations/20261230010000_realtime_five_minute_metrics/migration.sql`: `ALTER MATERIALIZED VIEW "MonitorResultFiveMinuteMetrics" SET (timescaledb.materialized_only = false);` (real-time aggregate: fresh data without waiting for the refresh policy)
- Create: `src/modules/monitors/uptime.ts`, `uptime.test.ts`; `src/modules/incidents/incident.routes.ts`, `incident.controller.ts`, `incident.service.ts`, `incident.repository.ts`, `incident.validation.ts`, `incident.int.test.ts`
- Modify: `monitor.repository.ts`, `monitor.service.ts`, `monitor.controller.ts`, `monitor.routes.ts`, `monitor.int.test.ts`, `alert-channel.routes.ts`, `alert-channel.controller.ts`, `alert-channel.service.ts`, `alert-channel.int.test.ts`, `src/app.ts`

**Interfaces:**

- Consumes: `sendChannelMessage` (Task 5), `rejectDemoWrites` (Task 7).
- Produces:
  - `type UptimeBucket = { bucketStart: Date; checkCount: number; availability: number | null }`.
  - `computeUptime(buckets: UptimeBucket[]): number | null` — check-weighted: `Σ(availability × checkCount) / Σ checkCount`, rounded to 4 decimals; `null` when no checks.
  - `buildStatusBar(buckets: UptimeBucket[], now: Date): Array<{ start: string; availability: number | null }>` — exactly 24 hourly segments ending at the current hour (oldest first), each the check-weighted availability of its 5-minute buckets, `null` without checks.
  - Repository: `listFiveMinuteBuckets(monitorIds: string[], from: Date): Promise<Array<UptimeBucket & { monitorId: string }>>` (one query on `"MonitorResultFiveMinuteMetrics"`).
  - `GET /monitors` items gain `uptime24h: number | null` and `statusBar24h` (one bucket query for all of the user's monitors).
  - `GET /monitors/:id/summary` → `{ uptime: { h24, d7, d30 }, lastResult: { createdAt, statusCode, responseTimeMs, isUp, errorMessage } | null }`.
  - `GET /incidents?status=open|resolved&limit=` → incidents across the user's monitors, newest `startedAt` first, each with `monitor: { id, name, url }`; default limit 50, max 200 (reuse `normalizeResultsLimit` semantics).
  - `POST /alert-channels/:id/test` → sends `StatPulse test message from channel "<name>"`; 200 `{ data: { status: 'SENT', providerResponse } }`, or 502 `{ error: 'Test delivery failed: <message>' }`; does not write `AlertDeliveryLog` (it requires an incident).

- [ ] **Step 1: Failing unit tests** `uptime.test.ts`: weighted uptime (`[{checkCount: 3, availability: 1}, {checkCount: 1, availability: 0}]` → `0.75`); empty → `null`; status bar has 24 segments, hour with no buckets is `null`, segments ordered oldest → newest, the last one starts at `now` truncated to the hour.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `uptime.ts`. Run → PASS.
- [ ] **Step 4: Failing int tests:** insert `MonitorResult` rows directly with Prisma (timestamps within the last hours), then:
  - `GET /monitors includes uptime24h and a 24-segment statusBar24h`.
  - `GET /monitors/:id/summary returns uptime windows and lastResult with statusCode and errorMessage`.
  - `monitor without results` → `uptime24h: null`, all segments `null`, summary `lastResult: null`, `uptime.h24: null`.
  - `GET /incidents?status=open` returns only open incidents of the caller (another user's incident is absent).
  - `POST /alert-channels/:id/test` for an EMAIL channel returns 200 `SENT`; for another user's channel 404; demo user 403.
- [ ] **Step 5:** Apply migration, implement, run all int tests → PASS. Commit `feat(api): uptime, status bar, summary, incidents and channel test endpoints`.

---

### Task 10: Worker logging, health, graceful shutdown, DB-level incident test

**Files:**

- Create: `apps/worker/src/logger.ts`, `apps/worker/src/check-result.ts`, `apps/worker/src/health-server.ts`, `apps/worker/src/check-result.int.test.ts`, `apps/worker/vitest.config.ts`, `apps/worker/vitest.integration.config.ts`
- Modify: `apps/worker/src/index.ts`, `apps/worker/src/alert-delivery.ts`, `apps/worker/package.json`, `.env.example`

**Interfaces:**

- Consumes: `.env.test`, `global-setup` approach from Task 1 (copy the `_test` guard + `migrate deploy`; a 15-line duplicate is cheaper than a shared test package).
- Produces: `saveCheckResult(result: CheckResult): Promise<void>` exported from `check-result.ts` (moved unchanged from `index.ts`); `startHealthServer(port: number, isReady: () => Promise<boolean>): http.Server` serving `GET /health` (200) and `GET /ready` (200/503; ready = DB `SELECT 1` ok and the BullMQ worker is running); env `WORKER_HEALTH_PORT` default 3002.

- [ ] **Step 1: Failing int tests** (`check-result.int.test.ts`, mock `deliverAlertEvent` with `vi.mock('./alert-delivery')`):
  - `UNKNOWN + down result → status DOWN, one open incident with the error as reason`.
  - `second down result does not open a second incident`.
  - `DOWN + up result → status UP, incident resolvedAt set, INCIDENT_RESOLVED event delivered`.
- [ ] **Step 2:** Run `npm run test:integration` → FAIL (module missing). **Step 3:** Move `saveCheckResult` and `CheckResult` into `check-result.ts`; `index.ts` keeps only job wiring.
- [ ] **Step 4:** Run → PASS. **Step 5:** Replace `console.*` with pino `logger`; start the health server; on `SIGTERM`/`SIGINT` call `worker.close()` (waits for the active job), `prisma.$disconnect()`, close the health server, exit 0; force-exit 1 after 30 s.
- [ ] **Step 6:** Full check from the root: `npm run lint && npm run typecheck && npm test && npm run test:integration && npm run format:check` → all green. Commit `feat(worker): structured logs, health server, graceful shutdown`.
- [ ] **Step 7:** Update `.env.example` and README (new env vars, `db:seed:demo`, `user:make-admin`), push the branch, open the PR.
