# StatPulse

Uptime monitoring service, built as a portfolio project and for hands-on practice with modern backend systems. Express API and BullMQ worker share TimescaleDB (via Prisma) and Redis; Next.js frontend. Setup lives in `README.md`, scripts in `package.json`.

## Rules

- Read environment variable names from `.env.example`; `.env` holds real secrets and stays unread.
- Commits and PRs carry the author only: no `Co-Authored-By` trailer, no "Generated with Claude" line.
- Run npm scripts from the repo root: the root scripts load `.env` through `dotenv-cli`.

## Current work

Requirements and technical design for the active effort live in `docs/superpowers/specs/`. Read them before planning a feature.

## Backend (`apps/backend-api`)

- One folder per domain in `src/modules/<name>/`, layered `routes → controller → service → repository`, plus `validation`. Controllers map HTTP only, services own business rules, repositories are the only place that touches Prisma.
- Input validation is hand-written `normalize*` functions in `*.validation.ts` that throw `AppError(message, statusCode)`. New input follows the same pattern.
- Route handlers are wrapped in `asyncHandler`; errors reach `shared/http/error-handler`.
- Every query on user-owned data is scoped by the user id from `getAuthContext(req)`.

## Outbound requests to user URLs (SSRF)

Any request to a URL a user supplied goes through `@statpulse/url-safety`: `assertSafeHttpUrl` when the API accepts it, `safeFetch` in the worker before each request and redirect. Fixed third-party endpoints (Telegram API) use plain `fetch`.

## Database (`packages/database`)

- `MonitorResult` is a TimescaleDB hypertable with composite primary key `(id, createdAt)`; look rows up by monitor and time, never by `id` alone.
- The hypertable, the 90-day retention policy and the continuous aggregate `MonitorResultFiveMinuteMetrics` exist only in raw SQL migrations; Prisma's schema does not know them. Change them with a new hand-written SQL migration, and apply schema changes through `npm run db:migrate`.
- Apps import workspace packages from their compiled `dist/`. After editing anything in `packages/*`, rebuild it (`npm run db:build`, `npm run build --workspace=@statpulse/url-safety`) before running or testing an app.

## Frontend (`apps/frontend`)

- Next.js 16 with breaking changes: follow `apps/frontend/AGENTS.md` before writing frontend code.
- One folder per component: `Name/Name.tsx`, `Name/Name.module.css`, `Name/index.ts`.
- `app/lib/api-client.ts` still serves client-side mock data; switching to the real API is a planned step in the specs.

## Done means

Tests are Vitest, colocated as `*.test.ts`. A change is done when `npm run lint`, `npm run typecheck`, `npm test` and `npm run format:check` pass from the root, and new logic has a test.

Work lands on a `feat/<topic>` branch and merges to `main` through a PR.
