# StatPulse

StatPulse is a B2B website and API availability monitoring service inspired by UptimeRobot. It is also a pet project focused on backend engineering, databases, asynchronous processing, and production-oriented architecture.

The project is currently in an early MVP stage. The backend can schedule HTTP checks through Redis, a worker executes them, and the results are stored in PostgreSQL.

## Tech Stack

- Node.js and TypeScript
- Next.js and React
- Express
- TimescaleDB/PostgreSQL
- Prisma
- Redis and BullMQ
- Docker Compose
- npm workspaces

TimescaleDB, alert channels, and the monitoring dashboard are planned but are not implemented yet.

## Repository Structure

```text
apps/
  backend-api/   Express API and monitoring scheduler
  frontend/      Next.js frontend
  worker/        BullMQ worker that performs HTTP checks
packages/
  database/      Prisma schema, migrations, and shared database client
  url-safety/    URL normalization and SSRF protection helpers
```

## Backend API Architecture

The API is split into small layers:

```text
src/
  config/             environment configuration
  infrastructure/     external adapters such as BullMQ queues
  modules/            business modules grouped by domain
    auth/
      *.routes.ts       registration, login, and current-user routes
    alert-channels/
      *.routes.ts       alert channel and delivery log routes
    monitors/
      *.routes.ts       HTTP route definitions
      *.controller.ts   Express request/response mapping
      *.service.ts      business use cases
      *.repository.ts   database access
      *.validation.ts   input normalization and validation
  shared/             reusable HTTP and error helpers
  app.ts              Express app composition
  index.ts            process entrypoint
```

## Prerequisites

Install the following tools:

- Node.js 22
- npm
- Docker with Docker Compose

If you use `nvm`, activate the project version:

```bash
nvm install
nvm use
```

Verify the installed tools:

```bash
node --version
npm --version
docker --version
docker compose version
```

## Local Setup

Install dependencies:

```bash
npm install
```

Create the local environment file:

```bash
cp .env.example .env
```

The expected local configuration is:

```env
DATABASE_URL=postgresql://statpulse:statpulse_local_password@localhost:5432/statpulse_dev
REDIS_URL=redis://localhost:6379
PORT=3001
REQUEST_TIMEOUT_MS=10000
JWT_SECRET=replace-with-a-long-random-local-secret
```

The API currently reads `PORT` and defaults to port `3001` when it is not set.

Monitor URLs are normalized and checked before being stored. Private, local, link-local, multicast, and reserved network targets are blocked by default. The worker repeats this safety check before each HTTP request and before following redirects.

Monitor results are stored in TimescaleDB as time-series data. The local Docker Compose setup uses a TimescaleDB PostgreSQL image, and migrations enable a hypertable, a 90-day raw result retention policy, and a five-minute continuous aggregate for dashboard metrics.

Start PostgreSQL and Redis with Docker Compose:

```bash
npm run docker:up
```

If an older local PostgreSQL volume was initialized with different credentials, recreate the local Docker volume before running migrations:

```bash
docker compose -f docker-compose.dev.yml down -v
npm run docker:up
```

Check local infrastructure containers:

```bash
npm run docker:ps
```

Generate the Prisma client and apply database migrations:

```bash
npm run db:generate
npm run db:migrate
```

Build the shared workspace packages (apps import them from their `dist/` folders, which are not committed):

```bash
npm run build
```

## Running the Applications

Run each application in a separate terminal.

Start the API:

```bash
npm run dev:api
```

Start the monitoring worker:

```bash
npm run dev:worker
```

Start the frontend:

```bash
npm run dev:frontend
```

The applications are available at:

- Frontend: <http://localhost:3000>
- API health endpoint: <http://localhost:3001/health>

## Testing the Monitoring MVP Manually

Register a user:

```bash
curl -X POST http://localhost:3001/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"password123"}'
```

Log in and copy the returned token:

```bash
curl -X POST http://localhost:3001/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"password123"}'
```

Check the current user:

```bash
curl http://localhost:3001/auth/me \
  -H 'Authorization: Bearer <token>'
```

Create a monitor:

```bash
curl -X POST http://localhost:3001/monitors \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <token>' \
  -d '{"name":"Example","url":"https://example.com","method":"GET","expectedStatus":200,"intervalSeconds":60,"timeoutMs":10000}'
```

List monitors and their latest result:

```bash
curl http://localhost:3001/monitors \
  -H 'Authorization: Bearer <token>'
```

Read recent results for a monitor:

```bash
curl 'http://localhost:3001/monitors/<monitor-id>/results?limit=20' \
  -H 'Authorization: Bearer <token>'
```

Read recent incidents for a monitor:

```bash
curl 'http://localhost:3001/monitors/<monitor-id>/incidents?limit=20' \
  -H 'Authorization: Bearer <token>'
```

Read graph-ready metrics buckets for a monitor:

```bash
curl 'http://localhost:3001/monitors/<monitor-id>/metrics?from=2026-07-09T00:00:00.000Z&to=2026-07-10T00:00:00.000Z&bucketSeconds=300' \
  -H 'Authorization: Bearer <token>'
```

Create a Telegram alert channel:

```bash
curl -X POST http://localhost:3001/alert-channels \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <token>' \
  -d '{"type":"TELEGRAM","name":"Ops Telegram","config":{"botToken":"<bot-token>","chatId":"<chat-id>"},"cooldownSeconds":300}'
```

Create an email alert channel for local delivery logs:

```bash
curl -X POST http://localhost:3001/alert-channels \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <token>' \
  -d '{"type":"EMAIL","name":"Ops Email","config":{"email":"ops@example.com"},"cooldownSeconds":300}'
```

List alert delivery logs:

```bash
curl 'http://localhost:3001/alert-channels/deliveries?limit=20' \
  -H 'Authorization: Bearer <token>'
```

Pause a monitor:

```bash
curl -X PATCH http://localhost:3001/monitors/<monitor-id> \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <token>' \
  -d '{"isActive":false}'
```

## Access Control and Demo

New sign-ups are access requests: `POST /auth/register` creates a `PENDING` user who can log in only after an admin approves the request.

Make your own account an admin (register first):

```bash
npm run user:make-admin -- you@example.com
```

Admins review requests with `GET /admin/users?status=PENDING` and approve or reject with `PATCH /admin/users/<id>` and `{"status":"ACTIVE"}` or `{"status":"REJECTED"}`. Set `ADMIN_TELEGRAM_BOT_TOKEN` and `ADMIN_TELEGRAM_CHAT_ID` to get a Telegram message for each new request.

Create the read-only demo account with a few public monitors (idempotent):

```bash
npm run db:seed:demo
```

`POST /auth/demo` then returns a token for it; every write from the demo account is refused.

## Health Checks

- API: `GET /health` (process alive) and `GET /ready` (database and Redis reachable, otherwise 503).
- Worker: the same two endpoints on `WORKER_HEALTH_PORT` (default 3002).

## Integration Tests

Integration tests (`*.int.test.ts`) run the real API against a separate `statpulse_test` database and Redis DB 1, configured in `.env.test`. Create the test database once:

```bash
docker exec statpulse-postgres-dev createdb -U statpulse statpulse_test
```

Run them (migrations are applied automatically):

```bash
npm run test:integration
```

## Deployment

Production runs on one AWS EC2 instance as a Docker Compose stack (`docker-compose.prod.yml`): Caddy with automatic HTTPS, API, worker, TimescaleDB, Redis and a daily `pg_dump` to S3. Secrets come from SSM Parameter Store; logs go to CloudWatch. The console walkthrough, IAM policies (`infra/iam/`) and a teardown checklist are in [docs/aws-setup.md](docs/aws-setup.md).

Every push to `main` that passes CI deploys itself: the `deploy` job assumes an AWS role through GitHub OIDC (no AWS keys in GitHub), pushes arm64 images tagged with the commit to ECR, and runs `infra/deploy.sh` for that commit on the instance through SSM Run Command.

Check the production stack locally (builds the images, starts everything behind Caddy on `https://localhost:8443`, then removes it):

```bash
bash infra/smoke-test.sh
```

## Development Commands

```bash
npm run lint
npm run typecheck
npm test
npm run format:check
npm run build
```

To format the repository:

```bash
npm run format
```

To open Prisma Studio:

```bash
npm run db:studio
```

To stop the local infrastructure:

```bash
npm run docker:down
```

## Current Monitoring Flow

```text
Backend API
  -> manages monitors through HTTP endpoints
  -> manages alert channels through HTTP endpoints
  -> creates one BullMQ repeatable job per active monitor
  -> BullMQ worker performs HTTP requests
  -> worker stores results in PostgreSQL
  -> worker sends alerts on incident open/resolve
```

## Current Limitations

- Only basic HTTP monitoring is implemented.
- Monitor state and incidents are implemented for UP/DOWN transitions.
- The frontend is still the default Next.js starter page.
- Monitor management requires JWT authentication.
- Telegram alert delivery is implemented. Email channels currently write delivery logs locally and can be wired to SMTP later.
- Raw monitor results are retained for 90 days.
- Automated tests cover URL safety, metrics validation, alert validation, and worker state/alert helpers.
- URL checks include SSRF protection, but the service still needs more production hardening before public exposure.

## Development Plan

The local working roadmap lives in `PLAN.MD`.
