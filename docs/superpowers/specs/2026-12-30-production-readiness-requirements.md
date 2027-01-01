# StatPulse: production readiness — product requirements

Date: 2026-12-30
Status: draft, awaiting approval
Technical design: [2026-12-30-production-readiness-technical-design.md](2026-12-30-production-readiness-technical-design.md)

## Intent

StatPulse is a pet project with two jobs: show full-stack skills to employers and let its author gain and apply hands-on skills with modern backend systems. Today the backend works locally, but the frontend runs on client-side mock data, the backend is not deployed anywhere, and the UI shows metrics the backend can never produce. The goal is a live, always-on service a recruiter can open from a portfolio link and see real monitoring data within one click, built the way a production service would be.

## Users

- **Portfolio visitor (recruiter, interviewer):** opens the link, wants to see a working product in seconds, will not fill in forms.
- **Approved user:** someone the author let in; creates and manages their own monitors and alert channels.
- **Author (admin):** operates the service, approves access requests.

## Goals

1. The live site shows only real data from the backend; no fake or mock data anywhere.
2. The service runs 24/7 on AWS and never stops checking because nobody is looking.
3. A visitor sees live monitoring data in one click, without registering.
4. Strangers cannot use the service to send requests to arbitrary URLs; access is granted on request.
5. The UI shows what an uptime service is expected to show, nothing invented, and works on a phone.
6. The service is operated like a production system: safe deploys, backups, health checks, logs, tests.

## Non-goals

- Multi-region checks, a DEGRADED status, APM-style metrics (traffic throughput, P99, error rate).
- Email delivery to real inboxes (email channel keeps writing delivery logs).
- Instant push updates; refreshing every ~30 s is enough.
- Teams, roles beyond user and admin.

## Anti-goals (a failure even if everything technically works)

- Any number on screen that is invented or not backed by stored data.
- Monitoring that pauses when nobody visits.
- A demo visitor able to create, edit or delete anything.
- Secrets ever ending up in git or in API responses. _(None are committed today; this keeps it that way.)_

## Requirements

### R1. Live demo

- The login screen has a "View live demo" button that opens the product with no form.
- The demo shows several real public websites being monitored, including one that is reliably down, so a DOWN state, incidents and alert deliveries are visible.
- Demo data is read-only: write controls are visibly disabled with an explanation, and the server refuses changes.

### R2. Access on request

- Anyone can submit a sign-up request with email, password and an optional short reason (≤ 280 characters).
- After submitting, the person sees that the request was sent and they can log in once approved.
- Logging in before approval says the request is pending; after rejection, that it was declined.
- The author is notified of each new request and approves or rejects it on an admin page that only the author sees.
- Known limit: the applicant gets no message about the decision; they learn it on their next login attempt.

### R3. What the UI shows

Remove (not backed by real data or not meaningful for uptime monitoring):

- Performance page (P50/P95/P99, throughput, error rate).
- Dashboard "Error Rate", "Region", DEGRADED status, "Quick Access" duplicate navigation, incident "Model Fields" debug block, fake IDs like `INC-2847`, static "Routing policy" card, placeholder name "John Doe" and default avatar, chart axis numbered by check index.

Show:

- **Dashboard:** counts of monitors up / down / paused, open incidents, average response time over 24 h; a dense monitor table with status, name, URL, 24 h status bar, 24 h uptime, last response time, last checked. Paused monitors say "Paused".
- **Monitor detail:** uptime for 24 h / 7 d / 30 d; response-time chart over real time with a working range selector (1 h / 24 h / 7 d); last check details (HTTP status code, error message); this monitor's incidents; edit, pause, delete.
- **Incidents:** across all monitors, with monitor name, reason, started at, duration or "ongoing", resolved at; filter by open / resolved.
- **Alerts:** the user's real channels with create / edit / delete / enable and a "send test" action; delivery log with event, channel, status, time.
- **Admin:** pending access requests with email, reason, date; approve / reject.
- Empty states (no monitors, no incidents), loading states, readable error messages.

### R4. Look and feel

- Calm, dense, readable operations UI in the spirit of Better Stack / UptimeRobot.
- No truncated text where there is room; long URLs available on hover; no horizontal scrolling.
- Fully usable at 375 px width.

### R5. Operations

- Runs on AWS, always on, served over HTTPS.
- Every merge to `main` that passes checks is deployed automatically.
- Daily database backups stored off the server; a restore has been tried at least once.
- Health and readiness checks, structured logs, clean shutdown without losing in-flight work.
- Abuse protection: limited sign-up and login attempts, a cap on monitors per user, minimum check interval of 60 s, a cap on pending access requests.
- Automated tests run in CI for the API, the worker and key frontend flows.
