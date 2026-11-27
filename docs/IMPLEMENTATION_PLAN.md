# SetorSampah: Implementation Plan

| | |
|---|---|
| **Status** | v0.2; phases 0 to 7 complete (see `docs/IMPLEMENTATION_LOG.md`); the pilot set-up and acceptance tests are in `docs/PILOT_CHECKLIST.md` |
| **Date** | 13 November 2026 |
| **Based on** | `docs/PRD.md` v0.2 and `docs/DESIGN.md` v0.1 (including decisions D-1 to D-17) |
| **Scope** | First release (all P0 requirements). P1 items are listed in section 9 |

## 1. Approach

- Build the MVP in **8 phases (0 to 7)**. Each phase ends with something that runs in Docker and can be demonstrated, and with the PRD acceptance criteria for that phase passing as automated tests.
- Each phase is split into **stages** (for example 2.3). A stage is one focused piece of work, small enough for one commit.
- Work **pauses at the end of every phase** for your review before the next one starts.
- External services that need accounts or money (WhatsApp Business, SMS, cloud KMS, map tiles for production) sit behind adapters. Development uses local stand-ins that run in Docker, so the whole system runs on one machine with no paid accounts.

## 2. Repository layout

The code goes into the existing repository `untar-2026-genap-smart-urbanism-smart6`, next to `docs/`.

```
untar-2026-genap-smart-urbanism-smart6/
├── apps/
│   ├── api/            Fastify API, job worker and migration runner (one image, three commands)
│   └── web/            SvelteKit PWA (depositor, collector, operator) and web admin
├── packages/
│   └── shared/         zod schemas, money and weight helpers, status enums, i18n keys
├── tools/
│   └── notify-sink/    Mock WhatsApp/SMS provider with a page that shows sent messages and OTPs
├── db/
│   ├── migrations/     SQL migrations, numbered
│   └── seed/           Development and demo data
├── infra/
│   └── compose/        docker-compose.yml (docker-compose.prod.yml and Dockerfiles in stage 7.4)
├── scripts/            verify.ps1 (verification run), down.ps1, bundle-size check
├── logs/               Raw stage logs (local only, not committed)
├── docs/
│   ├── PRD.md
│   ├── DESIGN.md
│   ├── IMPLEMENTATION_PLAN.md
│   └── IMPLEMENTATION_LOG.md
└── .github/workflows/  CI
```

npm workspaces manage the three packages. TypeScript everywhere.

## 3. Docker services

"Pods" here means Docker Compose services: one container per service, started together with `docker compose up`.

| Service | Image | Purpose | Port (host) | Phase |
|---|---|---|---|---|
| `postgres` | `postgis/postgis:16-3.4` | Database with PostGIS; data in a named volume | 5432 | 0 |
| `migrate` | `node:22-bookworm-slim` with the repository mounted | One-shot: runs migrations, then exits. `api` and `worker` wait for it | — | 0 |
| `api` | `node:22-bookworm-slim` with the repository mounted | REST API `/v1`, health check at `/healthz` | 3000 | 0 |
| `worker` | `node:22-bookworm-slim` with the repository mounted | Scheduled jobs and notification sending (a small scheduler on the `job_runs` table; see the log, stage 1.6) | — | 0 |
| `web` | `node:22-bookworm-slim` with the repository mounted | Vite dev server. In the production file (stage 7.4): Caddy serving the built PWA and proxying `/v1` to `api` | 5173 | 0 |
| `storage` | `chrislusf/seaweedfs` | S3-compatible storage for photos (MinIO stopped publishing Docker images in October 2025). The bucket is created in stage 4.5 | 8333 | 0 |
| `notify-sink` | `node:22-bookworm-slim` running `tools/notify-sink` | Pretends to be the WhatsApp and SMS providers; shows every message sent, including OTPs, at a web page | 8025 | 0 |
| `dozzle` | `amir20/dozzle` | Web page that shows the live logs of every container | 8888 | 0 |

- Every long-running service has a health check, and `depends_on` waits for dependencies to be healthy.
- Secrets live in `.env` (never committed); `.env.example` lists every variable.
- A second file, `docker-compose.prod.yml`, runs the production-like build (Caddy with HTTPS, no hot reload, no `notify-sink` or `dozzle`, nightly backups) for the pilot (phase 7; `docs/RUNBOOK.md`).
- Encryption in development uses a local key from `.env` through the same interface the cloud KMS will use later (from stage 1.4).
- A `tools` service, not started by `up`, runs npm commands (install, lint, tests, build) for the verification script.

## 4. Logging

"Log every stage" is covered at four levels.

1. **Stage log (committed):** `docs/IMPLEMENTATION_LOG.md` gets an entry when each stage starts and when it ends:

   ```
   ## Stage 2.3: PIN and device trust
   - Started: 2026-11-16 09:10 WIB · Finished: 2026-11-16 11:42 WIB
   - Goal: AUTH-3, AUTH-4, new-device rule (PRD 8.1), D-11
   - Changes: apps/api/src/identity/pin.ts, db/migrations/0007_devices.sql, …
   - Commands run: npm test -w api -- identity (raw output: logs/stages/2.3/20261116-111530/)
   - Results: 14 tests passed, 0 failed; acceptance 8.1 (PIN cases) passing
   - Decisions and issues: weak-PIN list fixed at 20 entries; see note
   - Commit: a1b2c3d
   ```

2. **Raw stage output (local):** the full output of every build, migration and test run for a stage is saved under `logs/stages/<stage>/<run>/`, one file per step. This folder is not committed because it gets large; the summary in the stage log points to it.
3. **Runtime logs:** the API and worker write structured JSON logs (pino) with a request ID, the actor's role and bank sampah, and the duration. Names, phone numbers, addresses, account numbers, PINs and codes are redacted before writing (DESIGN 8.3). All container logs can be watched live in Dozzle.
4. **Git history:** one commit per stage, named after the stage (`Stage 2.3: PIN and device trust`), so the log and the history line up.

## 5. Phases

Sizes are relative (S, M, L) and depend on how much review happens between phases.

### Phase 0: Environment and skeleton (S)

| Stage | Work |
|---|---|
| 0.1 | Monorepo with npm workspaces, TypeScript, lint and format config, `.gitignore`, `.env.example` |
| 0.2 | `docker-compose.yml` with all services in section 3, health checks and named volumes |
| 0.3 | API skeleton: Fastify, `/healthz`, pino logging with redaction, error format (DESIGN 7.1), request IDs |
| 0.4 | Web skeleton: SvelteKit single-page mode, service worker that caches the app shell, i18n catalogue (PWA-3), design tokens (DESIGN 10.3) |
| 0.5 | `notify-sink` mock provider; storage service reachable from the API |
| 0.6 | CI on GitHub Actions: lint, typecheck, tests, web build with the bundle-size check (a PostGIS service container is added in phase 1, when tests first need the database) |
| 0.7 | `docs/IMPLEMENTATION_LOG.md` created; logging conventions documented; `scripts/verify.ps1` |

**Done when:** `docker compose up` brings every service to healthy; the web page loads and calls `/healthz`; CI passes.

### Phase 1: Data foundation and ledger core (M)

| Stage | Work |
|---|---|
| 1.1 | Migrations for every table in DESIGN 4.2, with the constraints in 4.3 (window capacity, open-pickup limit, one open payout, non-negative buckets) |
| 1.2 | Database roles: the app role can't UPDATE or DELETE `audit_log` or `ledger_entries` |
| 1.3 | Shared helpers: rupiah and weight arithmetic in tenths of a kilogram, time zones, status enums |
| 1.4 | Cross-cutting API pieces: `authorize()` policy (role + bank sampah), idempotency keys, audit writer, analytics event writer, local KMS adapter |
| 1.5 | Ledger module: accounts with available, reserved and owed buckets; posting in one transaction with row locks; every entry type in DESIGN 5.4 (D-3, D-4, D-5) |
| 1.6 | Ledger property tests (random sequences, invariants after every step) and the daily reconciliation job |
| 1.7 | Seed data: one bank sampah with a service area, the category catalogue, prices, and one user for each role |

**Done when:** migrations run cleanly from empty; the PRD 8.4 arithmetic example and all ledger invariants pass as tests; seed data loads.

### Phase 2: Identity and accounts (M)

| Stage | Work |
|---|---|
| 2.1 | OTP by WhatsApp with SMS fallback through the adapter (visible in `notify-sink`); expiry, attempts and resend limits (AUTH-1, AUTH-2) |
| 2.2 | Registration: name, date of birth, separate terms and data-processing consents (D-2), address step placeholder |
| 2.3 | PIN with Argon2id and pepper, weak-PIN rules, lockouts, trusted devices, new-device rule (AUTH-3, AUTH-4, D-11) |
| 2.4 | Sessions in cookies, 30-day and 12-hour lifetimes, mode picker for people with depositor and staff accounts (AUTH-8) |
| 2.5 | Guardian consent for minors: pending account, WhatsApp link, guardian OTP, 7-day cleanup (D-2, AUTH-10) |
| 2.6 | PIN reset with operator approval when there's a balance, phone number change (AUTH-5, AUTH-6) |
| 2.7 | Staff login: collectors created by operators with photo (AUTH-9); operator and admin web login with TOTP for admins (AUTH-7); suspension (AUTH-12); profile edit and deletion request (AUTH-11) |
| 2.8 | PWA screens for all of the above, in Bahasa Indonesia |

**Done when:** every acceptance criterion in PRD 8.1 passes.

### Phase 3: Bank sampah setup and booking (L)

| Stage | Work |
|---|---|
| 3.1 | Admin: create and suspend bank sampah, draw service areas on a map (Leaflet-Geoman), create operators (ADM-1); category catalogue (PRICE-1) |
| 3.2 | Operator settings on phone and web: accepted categories, prices with an effective date, pickup fee, minimum weight, payout methods and note (PRICE-2, PRICE-3, PRICE-7, OPS-4) |
| 3.3 | Time windows: weekly template, generation job, closures with cancellation, capacity changes (SLOT-1 to SLOT-4) |
| 3.4 | Address with map pin; coverage check and routing to the nearest hub with fallback (AREA-1 to AREA-4, DESIGN 5.6); interest registration screen |
| 3.5 | Booking API: estimate, minimum weight, open-pickup limit, capacity race, fee snapshot, encrypted pickup code (BOOK-1 to BOOK-6, D-1) |
| 3.6 | Booking flow in the PWA: three steps, pickup code card that works offline, history, cancel before Start (BOOK-5, BOOK-8) |
| 3.7 | Price-drop notice job (PRICE-6); category disabled on an open booking |

**Done when:** every acceptance criterion in PRD 8.2 passes, including the check that collector responses never contain the code.

### Phase 4: Assignment, collector app and confirmation (L)

| Stage | Work |
|---|---|
| 4.1 | Operator pickup list with filters, single and bulk assignment, reassignment, cancellation with reason (ASSIGN-1, ASSIGN-2, OPS-2, OPS-5) |
| 4.2 | Assignment jobs: unassigned alert, cancellation at window end, never-started flag (ASSIGN-3, ASSIGN-4) |
| 4.3 | Collector screens: today and tomorrow list, Start, Arrived, maps and WhatsApp links, failure with photos and the 10-minute rule (COLL-1 to COLL-4) |
| 4.4 | Offline queue: IndexedDB outbox, `/v1/sync` endpoint with ordering and idempotency, per-action results, persistent storage request, sync pill, logout block (COLL-5, COLL-6, DESIGN 6.1) |
| 4.5 | Photos: compression on the phone, bucket setup, presigned uploads to the storage service, pending state |
| 4.6 | Weighing: entry screen, price check against cached prices (D-14), Rp 0 warning (PRICE-9), submit (WEIGH-1 to WEIGH-4) |
| 4.7 | Confirmation: depositor confirms or rejects online, reject-and-reweigh loop (D-6), code entry online and offline with the shared attempt limit (D-9), late codes (D-12), Awaiting verification on the collector's phone (D-17), credit to the ledger on completion (WEIGH-5 to WEIGH-11) |
| 4.8 | Reminders and expiry after 7 days (WEIGH-10); "not present" booking block (PRD 7.2) |
| 4.9 | Sync replay tests: duplicates, reordering, reassignment while offline, cancellation while offline, clock skew |

**Done when:** every acceptance criterion in PRD 8.3 and 8.4 passes, and a full pickup can be done with the collector's phone in airplane mode until the final sync.

### Phase 5: Balances, payouts and handover (M)

| Stage | Work |
|---|---|
| 5.1 | Saldo screens: one balance per bank sampah, reserved and owed amounts, history with running balance (BAL-1 to BAL-6) |
| 5.2 | Payout account and payout request with PIN, minimum, one open request, owed check, cash only for minors (PAY-1 to PAY-5, PAY-12 to PAY-14) |
| 5.3 | Operator payout queue: cash with name check and slip photo, transfer with reference and name check (PAY-8, PAY-9) |
| 5.4 | Received and Not received, 7-day auto-Received with its source recorded (PAY-10, D-10); cancellation (PAY-6, PAY-7); overdue alerts (PAY-11) |
| 5.5 | Admin reversal of a mistaken Paid (D-7) and cash request on behalf of a suspended depositor (D-8) |
| 5.6 | Handover: blocked until the queue is empty (D-15), expected and received weights, variance, notes, returned-waste lines, missing-handover alert (HAND-1 to HAND-6) |

**Done when:** every acceptance criterion in PRD 8.5 and 8.6 passes, and the reconciliation job reports no differences after a full demo day.

### Phase 6: Disputes, oversight, notifications and reports (M)

| Stage | Work |
|---|---|
| 6.1 | Disputes: opening on pickups and payouts, operator response, admin decision with ledger adjustment and owed handling (DISP-1 to DISP-5, D-4) |
| 6.2 | Admin tools: search users, pickups, ledgers and payouts; suspend and reinstate; payout oversight; audit log viewer (ADM-2, ADM-3, ADM-5) |
| 6.3 | Fraud flags, including the new Expired and price-mismatch flags (ADM-6, D-13) |
| 6.4 | Notifications: outbox, channel rules, Web Push with VAPID, all WhatsApp templates through the adapter (NOTIF-1 to NOTIF-4) |
| 6.5 | Operator reports with CSV export (OPS-6) |
| 6.6 | Analytics events for every metric, with the metric queries in DESIGN 11 (ANL-1) |

**Done when:** every acceptance criterion in PRD 8.7 and 8.8 passes, and every metric in PRD 2.2 can be computed from seeded demo events.

### Phase 7: Hardening and pilot readiness (M)

| Stage | Work |
|---|---|
| 7.1 | Performance: first load under 300 KB compressed enforced in CI; Lighthouse runs on a throttled mobile profile (PRD 9) |
| 7.2 | Accessibility: 16 px text, 44 px touch targets, contrast and labels checked on every screen; 360 px layout check (PRD 8.7) |
| 7.3 | Security pass: rate limits on every sensitive endpoint, tenant-isolation tests for every staff endpoint, response contract tests, dependency audit |
| 7.4 | Production compose file, backups with point-in-time recovery notes, restore test, deployment runbook |
| 7.5 | Real provider adapters ready to switch on (WhatsApp BSP, SMS, cloud KMS, map tiles) once accounts exist |
| 7.6 | User acceptance checklist mapped to PRD section 8, demo script, pilot seed data |

**Done when:** the production-like stack runs from `docker-compose.prod.yml`, all PRD section 8 tests pass, and the checklist is ready for a pilot.

## 6. Testing per phase

- **Unit tests** (Vitest) for helpers, pricing, ledger and policy rules.
- **API tests** against a real PostGIS database in Docker, one test file per PRD acceptance section (`8.1-*.test.ts` to `8.8-*.test.ts`), so progress against the PRD is visible in the test report.
- **Browser tests** (Playwright, mobile viewport 360 px) for the main flows: register, book, collect offline, confirm, request payout, pay out.
- Each stage's test output is saved under `logs/stages/<stage>/<run>/` and summarised in the stage log.

## 7. Definition of done for every stage

1. Code, migrations and tests are written.
2. `docker compose up` still brings every service to healthy.
3. Lint, typecheck and tests pass.
4. The stage log entry is complete and the raw output saved.
5. One commit for the stage.

## 8. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Claude can't run Docker itself (section 10) | Each stage waits for a verification run by the developer | One command per stage; the script saves all output for Claude to read |
| WhatsApp template approval takes time | Real OTPs can't be sent at pilot start | Submit templates early (list in DESIGN 9); SMS adapter as a fallback |
| Legal review changes the minors or ledger rules (D-2, PRD open question 1) | Rework in phases 2 and 5 | Those rules sit behind small, isolated modules |
| iOS PWA limits (push only after install, storage eviction) | Weaker experience for iPhone depositors | Collectors on Android only; clear install prompt on iOS |
| Scope is large for one release | Phases slip | Pause after each phase; P1 items already excluded |

## 9. After the first release (P1)

Saved addresses (AREA-2), interest export by kelurahan (AREA-5), price limits (PRICE-10), one-tap rebook (BOOK-9), auto-assignment (ASSIGN-5), large-weight flag (WEIGH-12), operator map view (OPS-2), platform dashboard (ADM-7), notification list (NOTIF-5).

## 10. How the work is run (settled 13 November 2026)

- Docker Desktop runs on the developer's Windows machine. Claude can't run commands there, so each stage is checked by the developer running one command from the repository folder:

  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Stage <n>
  ```

  The script installs dependencies, formats, lints, type-checks, tests, builds the web app, restarts the stack, waits for every service to be healthy and runs smoke tests. Each step's output is saved under `logs/stages/<n>/<run>/`, where Claude reads it.
- "Pods" means Docker Compose services.
- Claude commits each stage on `main`. Pushing is left to the developer; Claude says when there is something to push.
- The unused empty git repository in the parent `Project` folder was removed.
- Work pauses at the end of each phase for review.
