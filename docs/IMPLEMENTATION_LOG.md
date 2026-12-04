# SetorSampah: Implementation Log

One entry per stage of `docs/IMPLEMENTATION_PLAN.md`, written when the stage starts and completed when it ends. Raw output of every verification run is in `logs/stages/<stage>/<run>/` on the developer's machine (not committed); each entry names the run it relies on.

**How verification works.** Code is written by Claude. Docker runs on the developer's Windows machine, where Claude can't run commands itself, so each check is a run of `scripts\verify.ps1 -Stage <n>` started by the developer. Claude reads the saved logs and records the results here.

**Entry format**

```
## Stage <n>: <title>
- Started / finished: <date time WIB>
- Goal: <requirement IDs>
- Changes: <files>
- Verification: <run id> — <result per step>
- Decisions and issues: <notes>
- Commit: <hash>
```

---

## Phase 0: Environment and skeleton

Started 2026-11-13 22:58 WIB. All seven stages were written together and verified in one run, because each run needs the developer. Commits were made per stage once the run passed.

### Stage 0.1: Monorepo and tooling

- Started: 2026-11-13 22:58 WIB · Finished: 2026-11-13 23:20 WIB
- Goal: repository layout (plan section 2), npm workspaces, TypeScript, lint and format config
- Changes: `package.json`, `tsconfig.base.json`, `eslint.config.js`, `.prettierrc.json`, `.prettierignore`, `.editorconfig`, `.gitattributes`, `.gitignore`, `.env.example`, `README.md`, `packages/shared/`
- Verification: Run `20261113-231819` (107 s): `install` ok (260 packages), `format` ok (no files changed), `lint` ok, `typecheck` ok, `test` ok (shared: 3 passed)
- Decisions and issues:
  - npm workspaces, because npm is already in the Node image and pnpm isn't.
  - Prettier runs with `--write` in the verification script before the lint check, because the code is written without a local install of the formatter plugins.
  - `.gitattributes` forces LF line endings, so scripts run inside Linux containers work after a Windows checkout.
  - npm warned that ESLint 9 is no longer supported. Moving to ESLint 10 is left for the dependency audit in stage 7.3.
- Commit: `d045302`

### Stage 0.2: Docker services

- Started: 2026-11-13 22:58 WIB · Finished: 2026-11-13 23:20 WIB
- Goal: plan section 3
- Changes: `infra/compose/docker-compose.yml`, `infra/compose/seaweedfs/s3.json`
- Verification: Run `20261113-231819` (107 s): `pull` ok, `up` ok, `wait-healthy` ok: all 7 long-running services healthy and `migrate` exited 0 within 8 s. Docker Engine 29.9.3, Compose v2 on Docker Desktop
- Decisions and issues:
  - **Photo storage is SeaweedFS, not MinIO.** MinIO stopped publishing community Docker images in October 2025. SeaweedFS is S3-compatible and Apache 2.0 licensed. The bucket is created in phase 4, when photo uploads arrive, so `minio-init` is dropped.
  - Development uses the official `node:22-bookworm-slim` image with the repository mounted, rather than custom images, so code changes need no rebuild. Production Dockerfiles move to stage 7.4.
  - Dependencies live in Docker volumes, not in the Windows folder, which keeps installs fast and avoids Windows path problems.
  - A `tools` service (not started by `up`) runs npm commands for the verification script.
  - SeaweedFS logs a few "not current leader" messages while it elects itself at start-up; they stop once it is healthy and need no action.
- Commit: `a8b5c7a`

### Stage 0.3: API skeleton

- Started: 2026-11-13 22:58 WIB · Finished: 2026-11-13 23:20 WIB
- Goal: `/healthz`, structured logging with redaction (DESIGN 8.3), error envelope (DESIGN 7.1), request IDs; migration runner and worker skeleton
- Changes: `apps/api/` (`app.ts`, `server.ts`, `worker.ts`, `config.ts`, `logger.ts`, `db/pool.ts`, `db/migrate.ts`, `app.test.ts`), `db/migrations/0001_extensions.sql`
- Verification: Run `20261113-231819` (107 s): `test` ok (api: 7 passed), `typecheck` ok; `smoke`: `/healthz` answered 200 with database and storage ok; the unknown route answered 404 (see stage 0.7 for the envelope check)
- Decisions and issues:
  - Own small migration runner (SQL files in name order, one transaction each, advisory lock) instead of a library; enough for plain SQL migrations.
  - The worker writes a heartbeat file that the Docker health check reads; real jobs come with phase 1.
- Commit: `03ceccf`

### Stage 0.4: Web skeleton

- Started: 2026-11-13 22:58 WIB · Finished: 2026-11-13 23:20 WIB
- Goal: SvelteKit single-page PWA, app-shell service worker (PWA-2), i18n catalogue (PWA-3), design tokens (DESIGN 10.3)
- Changes: `apps/web/`
- Verification: Run `20261113-231819` (107 s): `typecheck` ok (svelte-check: 0 errors, 0 warnings), `build-web` ok; `smoke`: the web app answered 200 and its `/healthz` proxy reached the API
- Decisions and issues:
  - The manifest uses an SVG icon for now; PNG icons for installation on Android come with stage 2.8.
  - The service worker doesn't take over open tabs on update (no `skipWaiting`), so a collector is never switched to new code mid-pickup.
- Commit: `0666258`

### Stage 0.5: Mock messaging and storage

- Started: 2026-11-13 22:58 WIB · Finished: 2026-11-13 23:20 WIB
- Goal: development stand-in for WhatsApp and SMS; storage reachable from the API
- Changes: `tools/notify-sink/server.mjs`; storage check in `apps/api/src/server.ts`
- Verification: Run `20261113-231819` (107 s): `smoke`: notify-sink accepted a test WhatsApp message (202) and listed it; API health reports storage ok
- Decisions and issues: the storage adapter itself (presigned uploads) is written in stage 4.5, where it's first used.
- Commit: `63c2fc7`

### Stage 0.6: CI and bundle budget

- Started: 2026-11-13 22:58 WIB · Finished: 2026-11-13 23:20 WIB
- Goal: CI on GitHub Actions; first-load budget check (PRD 9)
- Changes: `.github/workflows/ci.yml`, `scripts/check-bundle-size.mjs`
- Verification: Run `20261113-231819` (107 s): `build-web` ok, first load 45.3 KB compressed of the 300 KB budget (20 files). CI itself runs after the workflow file is added and pushed
- Decisions and issues: CI uses `npm ci`, so it needs `package-lock.json`, which the first `install` step creates.
  - `.github/workflows/ci.yml` couldn't be written from Claude's side, because `.github` is a protected location for its file tools. The file was handed to the developer, who saved it to `.github/workflows/ci.yml`; it is committed with stage 0.7. CI runs on GitHub for the first time after the push.
- Commit: `2b3e1d8`

### Stage 0.7: Logging conventions and verification script

- Started: 2026-11-13 22:58 WIB · Finished: 2026-11-13 23:50 WIB
- Goal: plan section 4
- Changes: `scripts/verify.ps1`, `scripts/down.ps1`, `.github/workflows/ci.yml` (from stage 0.6), `docs/IMPLEMENTATION_PLAN.md` v0.2, this file
- Verification:
  - Run `20261113-231819`: every step passed except one `smoke` check. The API answered 404 as intended, but the script read an empty body, because Windows PowerShell 5.1's `Invoke-WebRequest` throws on 4xx responses and loses their body.
  - Run `20261113-233712`: same failure. This run still used the old script (see below).
  - Run `20261113-234648` (48 s): **all 13 steps passed**, all 7 smoke checks ok, including the 404 error envelope (`{"error":{"code":"NOT_FOUND","message_key":"error.not_found",…}}`).
- Decisions and issues:
  - The smoke tests use .NET `HttpClient`, which returns error responses with their body in both Windows PowerShell 5.1 and PowerShell 7.
  - Copying a file from Claude's workspace to the developer's folder twice reported success but left the previous version in place. Every copy is now checked by comparing checksums on both sides before a run is requested.
  - See "How verification works" above.
- Commit: the commit titled "Stage 0.7: Logging conventions and verification script"

---

**Phase 0 complete:** 2026-11-13 23:50 WIB. Every service in plan section 3 runs healthy from `docker compose up`; the web page loads and reaches `/healthz`. CI on GitHub still has to pass once after the first push. Waiting for review before phase 1.

---

## Phase 1: Data foundation and ledger core

Started 2026-11-20 10:24 WIB, after the phase 0 push (`origin/main` at `8db14c5`). As in phase 0, all stages were written together and are verified in one run.

**Checked before the first run**, in Claude's workspace, which has PostgreSQL 16 but no PostGIS and no project dependencies:

- The three migrations apply cleanly to an empty PostgreSQL 16 database, with the PostGIS columns swapped for plain text, and create all 37 tables in DESIGN 4.2.
- The database rules behave as intended there, tried by hand as the app role and the owner: two open pickups allowed and a third refused; window capacity; one credit per pickup; no negative buckets; one open payout request; a cash payout can't be marked paid without a slip photo; a pickup can't be completed without its figures; append-only tables refuse UPDATE and DELETE from the app (permission denied) and from the owner (trigger); the app can't write the migration history.
- The reconciliation, job-claim and idempotency queries return what the code expects.
- The shared helpers type-check under the project's compiler options and reproduce the PRD 8.4 example and the DESIGN 10.6 formats.
- UUIDv7, encryption, the permission table, the personal-data guard for analytics and request hashing were run with Node.

### Stage 1.1: Schema and database rules

- Started: 2026-11-20 10:24 WIB · Finished: 2026-11-20 11:03 WIB
- Goal: DESIGN 4.2 tables, DESIGN 4.3 constraints, BOOK-4, PAY-12, BAL-3
- Changes: `db/migrations/0002_core_schema.sql`, `db/migrations/0003_integrity.sql`, `apps/api/src/scheduling/windows.ts`, `apps/api/src/db/schema.test.ts`
- Verification: Run `20261120-105723` (122 s, all 16 steps passed): `schema.test.ts` 15 of 15 passed, including the simultaneous-booking cases. Migrations 0002 and 0003 applied to the development database in run `20261120-105345` (446 ms and 10 ms)
- Decisions and issues:
  - Status values are `text` with CHECK lists rather than Postgres enums, so later phases can add values with a plain migration.
  - The open-pickup limit is a trigger with a per-depositor advisory lock, so two bookings arriving together can't both slip under the limit.
  - Unique indexes also stop a pickup being credited twice and a payout request being reserved twice.
- Commit: `e97666c`

### Stage 1.2: App database role

- Started: 2026-11-20 10:24 WIB · Finished: 2026-11-20 11:03 WIB
- Goal: the app connects with a role that can't change or delete append-only rows (plan 1.2, ADM-5, BAL-2)
- Changes: `apps/api/src/db/migrations.ts`, `apps/api/src/db/migrate.ts`, `apps/api/src/config.ts`, `infra/compose/docker-compose.yml`, `.env.example`
- Verification: Run `20261120-105723` (122 s, all 16 steps passed): `wait-healthy` ok with the API, worker and seed connecting as `setorsampah_app`; `migrate` reported `appRole: setorsampah_app`; the append-only cases in `schema.test.ts` passed for the app role and the owner
- Decisions and issues:
  - Migrations run as the database owner (`MIGRATE_DATABASE_URL`); the API, worker and seed use `setorsampah_app` (`DATABASE_URL`). The migration runner creates the role and re-applies its grants after every run, so new tables are covered automatically.
  - Append-only tables are protected twice: the app role has no UPDATE or DELETE on them, and a trigger refuses both for every role, the owner included.
- Commit: `27c55b5`

### Stage 1.3: Shared helpers

- Started: 2026-11-20 10:24 WIB · Finished: 2026-11-20 11:03 WIB
- Goal: rupiah and weight arithmetic (PRICE-8, WEIGH-3), local time (DESIGN 4.1), status values
- Changes: `packages/shared/src/` (`money.ts`, `weight.ts`, `time.ts`, `statuses.ts` and tests)
- Verification: Run `20261120-105723` (122 s, all 16 steps passed): shared package 17 of 17 passed (`money`, `weight`, `time`, `errors`)
- Decisions and issues: Indonesia has no daylight saving time, so WIB, WITA and WIT are fixed offsets and no time zone database is needed.
- Commit: `67fcbcd`

### Stage 1.4: Cross-cutting API pieces

- Started: 2026-11-20 10:24 WIB · Finished: 2026-11-20 11:03 WIB
- Goal: `authorize()` (PRD 3.2), idempotency keys (DESIGN 7.1), audit writer (ADM-5), analytics writer (ANL-1), local encryption (DESIGN 5.3, 8.3)
- Changes: `apps/api/src/lib/` (`policy.ts`, `idempotency.ts`, `audit.ts`, `analytics.ts`, `crypto.ts`, `uuid.ts`, `errors.ts` and tests), `apps/api/src/app.ts`, `apps/web/src/lib/i18n/id.ts`
- Verification: Run `20261120-105723` (122 s, all 16 steps passed): `policy.test.ts` 10, `crypto.test.ts` 5 and `records.test.ts` 8 passed; `app.test.ts` 7 passed with the new error handling
- Decisions and issues:
  - The permission table has no action that lets an operator or admin confirm a weighing, so "confirm on behalf" can't be added by accident (PRD 3.2, 8.4).
  - The analytics writer refuses any property whose name contains a personal word (name, phone, address, account, holder, email, PIN, OTP, code, password), however deeply nested.
  - IDs are UUIDv7, generated in the API, because PostgreSQL 16 can't generate them.
- Commit: `60268f6`

### Stage 1.5: Ledger

- Started: 2026-11-20 10:24 WIB · Finished: 2026-11-20 11:03 WIB
- Goal: DESIGN 5.4 with D-3, D-4, D-5, D-7; PRD 8.5
- Changes: `apps/api/src/ledger/ledger.ts`, `apps/api/src/ledger/ledger.test.ts`, `apps/api/src/db/tx.ts`, `apps/api/src/db/pool.ts`
- Verification: Run `20261120-105723` (122 s, all 16 steps passed): `ledger.test.ts` 11 of 11 passed, including the PRD 8.4 example and 20 simultaneous payout requests on one account (exactly 10 succeeded)
- Decisions and issues: Postgres `bigint` values are read as JavaScript numbers. Every amount fits safely, and the reader throws on any value that doesn't.
- Commit: `e5d3c1d`

### Stage 1.6: Property tests and reconciliation job

- Started: 2026-11-20 10:24 WIB · Finished: 2026-11-20 11:03 WIB
- Goal: ledger invariants under random operations; daily reconciliation (PRD 9)
- Changes: `apps/api/src/ledger/ledger.property.test.ts`, `apps/api/src/ledger/reconcile.ts`, `apps/api/src/ledger/reconcile.test.ts`, `apps/api/src/jobs/`, `apps/api/src/worker.ts`
- Verification: Run `20261120-105723` (122 s, all 16 steps passed): the property test passed all 30 seeded sequences of 25 steps (13.7 s); `reconcile.test.ts` 6 of 6 passed. In the running stack the worker ran `reconcile-ledger` for 2026-11-20: 0 accounts, 0 differences
- Decisions and issues:
  - **The worker uses a small scheduler built on a `job_runs` table instead of pg-boss** (DESIGN 3.2). Each run is claimed once per key across workers, and a failed run is retried up to 3 times. This needs no extra schema or library. pg-boss can still be added in phase 6 if notification sending needs its queues.
  - Reconciliation runs daily from 00:30 WIB. On a fresh worker start it runs at once if today's run hasn't happened yet.
- Commit: `9e902ae`

### Stage 1.7: Seed data

- Started: 2026-11-20 10:24 WIB · Finished: 2026-11-20 11:03 WIB
- Goal: one bank sampah with a service area, the category catalogue, prices and one user per role
- Changes: `apps/api/src/db/seed.ts`, `apps/api/src/db/seed-cli.ts`, `apps/api/src/db/seed.test.ts`, `scripts/verify.ps1` (new `db-up`, `db-ready` and `seed` steps)
- Verification: Run `20261120-105723` (122 s, all 16 steps passed): `seed.test.ts` 4 of 4 passed; the `seed` step loaded 1 bank sampah, 4 users, 6 categories, 6 prices and 24 timetable rows; the smoke checks all passed
- Decisions and issues:
  - "Bank Sampah Contoh RW 05", a made-up bank sampah in Grogol, West Jakarta, near Universitas Tarumanagara. It has a pickup fee of Rp 2.000, a 3 kg minimum, cash and e-wallet payouts, and Monday to Saturday windows from 08.00 to 17.00.
  - Test infrastructure: API tests create a fresh `setorsampah_test` database on every run and never touch development data. The CI workflow now starts a PostGIS service for them; the updated `.github/workflows/ci.yml` was handed to the developer to save, as before.
- Commit: the commit titled "Stage 1.7: Seed data, verification steps and CI database"

**Verification runs**

- Run `20261120-104356`: every step failed because Docker Desktop wasn't running. No code was exercised.
- Run `20261120-105345`: 14 of 16 steps passed, with the stack healthy, migrations applied and the seed loaded. `typecheck` and `test` failed on one line in `ledger.property.test.ts`: an edit meant for the test's model was applied in two places, and the second copy referred to a variable that doesn't exist there. Every other test passed. The line was removed.
- Run `20261120-105723`: **all 16 steps passed**, 84 tests (17 shared, 67 API).

**Commits.** Each stage has its own commit, but the stages were verified together, so only the last commit of the phase is known to build and pass on its own. The first commit attempt left a stale `.git/HEAD.lock`, because deleting files in the repository folder hadn't been approved for this session. After approval, the lock and the temporary objects left by that attempt were removed, `git fsck` reported no problems, and the remaining stages were committed.

---

**Phase 1 complete:** 2026-11-20 11:03 WIB. Migrations run cleanly from empty (the test database is rebuilt on every run), the PRD 8.4 example and the ledger invariants pass as tests, and the seed data loads. Waiting for review before phase 2.

---

## Phase 2: Identity and accounts

Started 2026-11-20 11:08 WIB, after the phase 1 push (`origin/main` at `1c8724a`). Phase 2 is verified in two runs: **run A** covers the API (stages 2.1 to 2.7) with every PRD 8.1 criterion as a test; **run B** covers the app screens (stage 2.8).

**Checked before run A**, in Claude's workspace:

- Migration 0004 applies after 0001 to 0003 on PostgreSQL 16, and its new rules hold: one open PIN reset per user, OTP purposes, lower-case staff emails.
- All 67 SQL statements in the new identity code, and the new seed statements, prepare against the schema, so every table and column they name exists.
- The authenticator-code implementation matches the RFC 6238 test vectors. The phone, PIN and age rules give the expected answers.

### Stages 2.1 to 2.7: Identity API

- Started: 2026-11-20 11:08 WIB · Finished: 2026-11-20 11:30 WIB
- Goal: AUTH-1 to AUTH-13, D-2, D-11; PRD 4.1, 7.3, 8.1
- Changes: `db/migrations/0004_identity.sql`; `apps/api/src/identity/` (OTP, PIN, sessions, users, TOTP, routes and tests); `apps/api/src/http/` (cookie and CSRF handling, validation, services); `apps/api/src/notify/messages.ts`; `packages/shared/src/identity.ts` (phone numbers, PIN rules) and `ageOn`/`isMinor` in `time.ts`; the guardian-consent cleanup job; demo sign-ins in the seed; `README.md`
- Verification: Run `20261120-112327` (116 s, all 17 steps passed, first attempt): API tests 100 of 100 passed, including `8.1-registration-login-pin.test.ts` 7 of 7 (one test per PRD 8.1 criterion), `otp-sessions.test.ts` 11 of 11, `accounts.test.ts` 12 of 12 and the RFC 6238 vectors in `totp.test.ts`; shared tests 24 of 24, including `identity.test.ts` 7 of 7. Migration 0004 applied in the running stack; seed and the 7 smoke checks passed
- Decisions and issues:
  - **Sign-in steps.** An OTP, once verified, gives a single-use proof, valid for 10 minutes. The next step presents it: register, enter the PIN on a new device, set a first PIN, or reset the PIN. A wrong PIN doesn't use the proof up, so the person can retry within those 10 minutes.
  - **Trusted devices.** A device is trusted once the PIN has been entered on it. After that, an OTP alone signs in (AUTH-1).
  - **First PIN.** Staff created by an operator, and the demo accounts, have no PIN yet, so their first sign-in asks for one (D-11).
  - **PIN hashing** uses Argon2id from `@node-rs/argon2`, which ships prebuilt binaries, so nothing is compiled in the container. The pepper is applied as an HMAC before hashing.
  - **Web sessions.** Staff sign in to the web admin by email and password. Platform admins also need an authenticator code (AUTH-7). Web sessions last 12 hours; PWA sessions last 30 days of inactivity.
  - **Collector photos.** The API requires a photo key when an operator creates a collector (AUTH-9). The photo upload itself arrives with the storage work in stage 4.5, and the collector-management screen in phase 4. Until then, operators create collectors through the API.
  - **Messages.** Guardian-consent and phone-change messages are sent straight away, like OTPs. The general notification outbox is phase 6.
- Commit: the commit titled "Stages 2.1 to 2.7: Identity API"

### Stage 2.8: App screens for sign-in and accounts

- Started: 2026-11-20 11:32 WIB · Finished: 2026-11-20 11:55 WIB
- Goal: PRD 4.1, 8.1, PWA-3; AUTH-1 to AUTH-12 in the app; DESIGN 10.1, 10.2, 10.6, 10.7
- Changes, all in `apps/web`:
  - `src/lib/`: API client with CSRF header and device ID (`api.ts`), session and sign-in state (`session.svelte.ts`), error text (`errors.ts`), return-after-sign-in rules (`nav.ts`), mode names, types
  - components: PIN pad, new PIN with confirmation, code field, resend countdown
  - routes: `/masuk` (phone, code, PIN, first PIN, forgotten PIN), `/daftar`, `/mode`, `/` (home per mode), `/akun` (name, phone change, deletion), `/wali/[token]`, `/operator/reset-pin`, `/admin/masuk`, `/admin`, `/syarat`, `/privasi`
  - the root layout's sign-in guard and offline banner; Bahasa Indonesia text for every screen and every identity API error in `i18n/id.ts`; shared styles in `app.css`
  - unit tests `nav.test.ts` and `errors.test.ts`; `vitest` and `@setorsampah/shared` added to the web package
  - `README.md`: where to try the screens
- Checked before the run, in Claude's workspace: the TypeScript helpers type-check under strict settings, and the 17 web unit tests pass with a small test harness. Svelte tools aren't available there, so the screens were first checked in this run.
- Verification: Run `20261120-114423` (119 s, all 17 steps passed, first attempt): `svelte-check` 0 errors and 0 warnings with `--fail-on-warnings`; tests 141 of 141 (24 shared, 100 API, 17 web); web build 90.0 KB compressed of the 300 KB first-load budget (53 files); seed and the 7 smoke checks passed. Prettier reformatted 6 of the new files in the format step.
- Decisions and issues:
  - **Errors** are shown from the API's `message_key`, with the numbers in `details` where the API sends them: tries left, how long to wait for a new code, until when the PIN is locked (in WIB).
  - **The sign-in proof** stays in memory only. A reload during sign-in starts again from the phone number.
  - **Offline.** The last `/v1/me` answer is kept in local storage, without anything secret, so the app opens offline.
  - **Session expired** (DESIGN 10.7): a page that needs a session sends the person to sign in with `?lanjut=` and back afterwards. Only pages of this app are accepted as a return path.
  - **Device ID** is a random UUID v4 made with `crypto.getRandomValues`. `crypto.randomUUID` isn't available over plain http on a LAN, which is how the app is tested on a phone.
  - **Not built yet.** Booking, balance and the collector's list are shown as "Segera hadir" until phases 3 to 5. The admin menus arrive with phases 3 to 7, suspension buttons with the user pages (ADM-2), and the collector-management screen in phase 4. The terms and privacy pages are summaries marked as awaiting legal review (PRD open question 1).
- Commit: the commit titled "Stage 2.8: App screens for sign-in and accounts"

---

**Phase 2 complete:** 2026-11-20 11:55 WIB. Every PRD 8.1 acceptance criterion passes as an API test (`8.1-registration-login-pin.test.ts`), and every sign-in and account step has a screen. Waiting for review before phase 3.

---

## Phase 3: Bank sampah setup and booking

Started 2026-11-20 12:03 WIB, after review of phase 2. Like phase 2, it is verified in two runs: **run A** covers the API (stages 3.1 to 3.5 and 3.7) with every PRD 8.2 criterion as a test; **run B** covers the screens (stage 3.6 and the settings screens).

### Stages 3.1 to 3.5 and 3.7: Bank sampah, settings, windows and booking API

- Started: 2026-11-20 12:03 WIB · Finished: 2026-11-20 12:37 WIB
- Goal: ADM-1, PRICE-1 to PRICE-7, OPS-4, SLOT-1 to SLOT-4, AREA-1 to AREA-4 (and the AREA-5 registration), BOOK-1 to BOOK-8; PRD 8.2
- Changes:
  - `db/migrations/0005_booking.sql`: one closure per date or window, outbox indexes, `bank_sampah.hub_address`
  - `apps/api/src/catalog/`: admin endpoints for bank sampah, operators and the catalogue (`admin-routes.ts`); operator settings, prices, timetable, window capacity and closures (`settings-routes.ts`); prices in effect at a time (`prices.ts`)
  - `apps/api/src/booking/`: address, coverage, interest, prices, windows, booking, history, cancel and the collector's list (`routes.ts`); routing (`routing.ts`); cancelling and the views for each role (`pickups.ts`)
  - `apps/api/src/scheduling/windows.ts`: window generation and window states; the hourly `generate-windows` job
  - `apps/api/src/notify/outbox.ts`, `apps/api/src/lib/geo.ts`
  - the seed creates the demo windows and a hub address; account deletion also removes interest registrations
  - tests: `8.2-booking.test.ts` (one per PRD 8.2 criterion), `booking.test.ts`, `settings.test.ts`, `admin.test.ts`, `windows.test.ts`; helpers in `test/booking.ts`
- Checked before the run, in Claude's workspace: migration 0005 applies after 0001 to 0004, and all 98 SQL statements in the new and changed files prepare against the schema (with PostGIS functions stubbed, as PostGIS isn't installed there).
- Verification:
  - Run `20261120-121701`: test step failed, 130 of 145. All 15 failures were one bug in a test helper, which stored phone numbers as `0812…` instead of `+62812…`.
  - Run `20261120-122359`: test step failed, 144 of 145. The price-drop notice missed a booking made in the same instant as the price change, because it counted the new price as the price at booking time. It now leaves the new price row out of that lookup.
  - Run `20261120-122831` (143 s, all 17 steps passed): tests 186 of 186 (24 shared, 145 API, 17 web), including `8.2-booking.test.ts` 7 of 7; the worker started with the `generate-windows` job; seed and the 7 smoke checks passed.
- Decisions and issues:
  - **Window generation** runs hourly instead of daily at 00:30 in each time zone (DESIGN 5.8). Creating windows is idempotent, so one hourly run covers WIB, WITA and WIT, and a new or reactivated bank sampah gets its windows within the hour. Saving the timetable also creates any missing windows at once. Windows that already exist keep their capacity and bookings when the timetable changes.
  - **Windows are exactly 2 hours** (SLOT-1) and may not overlap on the same day.
  - **Routing (AREA-3).** The windows offered for a date come from the nearest covering bank sampah with an open window that day. A booking is accepted for a window of any active bank sampah whose area covers the address, so a window filling up between viewing and booking doesn't cause a misleading "outside area" error.
  - **Closures (SLOT-3).** Bookings not yet started (Requested, Assigned) are cancelled and their depositors notified; pickups already under way are left for the operator, and the response says how many. A date can be closed in advance; its windows are created closed. Reopening a closure isn't built yet.
  - **Price-drop notices (PRICE-6)** are written in the same transaction as the new price, not by a separate job. Only bookings whose window ends after the new price takes effect are affected, since the price applies at weighing (PRICE-4).
  - **A category that stops being accepted** doesn't cancel open bookings. Their depositors are notified instead, because the collector won't take it.
  - **Notifications** are written to `notifications_outbox`, but nothing sends them until phase 6. WhatsApp is used for the templates DESIGN 9 lists (including price drop); the rest wait for push.
  - **Idempotency keys** are required for booking now. The other writes get them in stage 7.3.
  - **Booking photos** (BOOK-1, up to 3) arrive with photo storage in stage 4.5.
  - **The collector's pickup list** (`GET /v1/collector/pickups`) was built now for the PRD 8.2 check that it never contains the code. It is built field by field, and the test checks every key and value. The rest of the collector app is phase 4.
  - **Operators are created by admins** with a web password of at least 12 characters, and optionally a phone number for the PWA (PIN set at first sign-in, D-11).
  - **Price limits per category (PRICE-10, P1)** are enforced when an admin sets them; none are set by default.
- Commit: the commit titled "Stages 3.1 to 3.5 and 3.7: Bank sampah, settings, windows and booking API"

### Stage 3.6 and the settings screens: Booking, operator and admin screens

- Started: 2026-11-20 12:38 WIB · Finished: 2026-11-20 12:50 WIB
- Goal: BOOK-1 to BOOK-8 and AREA-2, AREA-5 in the app; OPS-4, SLOT-1 to SLOT-4 and ADM-1 screens; DESIGN 10.2, 10.4, 10.5, 10.7, 10.8
- Changes, all in `apps/web`:
  - depositor: `/alamat` (map pin, address, landmark, coverage, "Kabari saya"), `/setor` (three steps with a running estimate), `/penjemputan/[id]` (status, code card, collector, cancel), `/riwayat`, `/harga`, a new home, and the bottom tabs
  - operator: `/operator/pengaturan` (fee, minimum, payout methods, categories and prices), `/operator/jadwal` (weekly timetable, windows per day, capacity, closures)
  - admin: `/admin/bank-sampah` and `/admin/bank-sampah/[id]` (area drawn on the map, hub, suspend, operators), `/admin/kategori`, and links on `/admin`
  - `src/lib/`: `booking.ts` (types, kg and status formatting), `codes.ts` (pickup codes kept on the phone), components `MapView`, `StatusChip`, `BottomNav`; `api.ts` sends an Idempotency-Key when asked; Bahasa Indonesia text for every new screen and API error
  - `leaflet` and `@types/leaflet` added; unit tests in `booking.test.ts`
- Checked before the run, in Claude's workspace: the TypeScript helpers type-check under strict settings and the 8 new web tests pass with a small harness. Svelte tools aren't available there.
- Verification: Run `20261120-124755` (163 s, all 17 steps passed, first attempt): `svelte-check` 0 errors and 0 warnings; tests 194 of 194 (24 shared, 145 API, 25 web); web build 178.3 KB compressed of the 300 KB budget (77 files); seed and the 7 smoke checks passed.
- Decisions and issues:
  - **Maps** use Leaflet with OpenStreetMap tiles, loaded only on the map screens. The map screens need internet; production tiles go behind the provider adapter in stage 7.5.
  - **No Leaflet-Geoman.** The service area is drawn by tapping its corners, with "undo" and "start again". This keeps a dependency and about 70 KB out of the build.
  - **Pickup codes** are kept in the phone's local storage after the first load, so the code card opens offline (BOOK-6). They are removed when the pickup closes or the person signs out. DESIGN 5.3 says IndexedDB; local storage is enough for at most 2 codes.
  - **Saldo tab** joins the bottom tabs with the balance screens in phase 5.
  - **Booking photos** (up to 3) are added to step 3 with photo storage in stage 4.5.
  - **If a window fills while booking**, the person returns to step 2 with the categories and weights kept (PRD 7.1).
- Commit: the commit titled "Stage 3.6: Booking, operator settings and admin screens"

---

**Phase 3 complete:** 2026-11-20 12:50 WIB. Every PRD 8.2 acceptance criterion passes as an API test (`8.2-booking.test.ts`), including the check that the collector's pickup list never carries the code, and every booking, settings and admin step has a screen. Waiting for review before phase 4.

---

## Phase 4: Assignment, collector app and confirmation

Started 2026-11-20 13:50 WIB, after review of phase 3. The code was written first in Claude's workspace and copied into the repository only after the developer's class demo, so the demo kept running phase 3. API and screens were verified in one run.

### Stages 4.1 to 4.9: Assignment, collection, weighing and confirmation

- Started: 2026-11-20 13:50 WIB · Finished: 2026-11-20 14:17 WIB
- Goal: ASSIGN-1 to ASSIGN-4, OPS-2, OPS-5, COLL-1 to COLL-6, WEIGH-1 to WEIGH-11, PRICE-9, BOOK-1 photos; PRD 7.2, 8.3, 8.4; D-6, D-9, D-12, D-14, D-17
- Changes:
  - `db/migrations/0006_collection.sql`: `sync_actions`, `ops_alerts`, start and arrival times, reminders sent, the phone's prices on each item, the booking block, the action behind each code attempt
  - `apps/api/src/collection/`: status changes, weighing, completion with the ledger credit, codes and rejection (`core.ts`); the sync queue (`sync.ts`); what collectors receive (`views.ts`); operator list, assignment, cancellation and alerts, collector state and sync, photos, depositor confirm and reject (`routes.ts`); assignment checks every 5 minutes and confirmation checks hourly (`jobs.ts`)
  - `apps/api/src/lib/photos.ts`: S3 storage with Signature Version 4 written out, and a memory store for tests; the health check now makes a signed request to the photo bucket
  - booking: blocked after 3 "not present" failures, up to 3 booking photos; the depositor's view shows the attempt
  - `apps/web`: collector app (`/petugas`, `/petugas/[id]`, `/petugas/[id]/timbang`) with the IndexedDB queue and sync pill (`lib/collector/`), photo compression (`lib/photo.ts`); operator pickup list with bulk assignment, cancel and problems (`/operator/penjemputan`); confirm and reject on the depositor's pickup screen; booking photos; sign-out blocked while the queue isn't empty
  - tests: `8.3-assignment.test.ts`, `8.4-collection.test.ts` (one per PRD criterion), `sync.test.ts` (stage 4.9 replays), `confirmation.test.ts`, `photos.test.ts`; helpers in `test/collection.ts`
- Checked before the run, in Claude's workspace: migration 0006 applies; every new SQL statement prepares (PostGIS stubbed); no unused names; the web helpers type-check strictly; the request signing reproduces AWS's published example signature.
- Verification: Run `20261120-141124` (345 s, all 17 steps passed, first attempt): `svelte-check` 0 errors and 0 warnings; tests 226 of 226 (24 shared, 177 API, 25 web), including `8.3-assignment.test.ts` 3 of 3 and `8.4-collection.test.ts` 8 of 8; the health check reported `photos: ok`, so signed requests work against SeaweedFS; the worker runs the two new jobs; web build 201.4 KB of the 300 KB budget. (Run `20261120-140551` started before the files were copied and only rechecked phase 3.)
- Decisions and issues:
  - **One path for codes.** Online and offline codes both travel through `POST /v1/sync`; the phone marks which. "Awaiting verification" exists only on the phone (D-17).
  - **Photos go through the API**, not to presigned storage URLs (DESIGN 6.1). The browser then only talks to the app's own address, so the storage port needn't be reachable from phones, and no CORS setup is needed. The phone uploads a photo after the action that uses it has synced.
  - **Order and repeats.** Actions are applied by the phone's sequence number, each in its own transaction, and every answer is stored in `sync_actions`, so a repeat returns `duplicate`. Guards check the current status rather than the version the phone saw (DESIGN 5.1).
  - **Device time** is used for submission and arrival when it isn't in the future and isn't more than 48 hours old; otherwise the server's time (D-14).
  - **Price check.** If the server's prices give the depositor less than the phone showed, a code is recorded as `ignored`, the depositor is asked to confirm, and the operator sees a price mismatch (DESIGN 5.2).
  - **Problems for the operator** are rows in `ops_alerts`, raised once per pickup and kind, and resolved by assignment or by the operator.
  - **Running late** is also raised at the end of the window for pickups under way (PRD 7.2).
  - **The collector's daily summary (COLL-7)** comes with handover in stage 5.6.
- Commit: the commit titled "Stages 4.1 to 4.9: Assignment, collector app and confirmation"

---

**Phase 4 complete:** 2026-11-20 14:17 WIB. Every PRD 8.3 and 8.4 acceptance criterion passes as an API test, including offline codes and replays. The airplane-mode walkthrough on a real phone is still to be done by hand.

---

## Phase 5: Balances, payouts and handover

Started 2026-11-20 14:20 WIB, after phase 4. API and screens were written in Claude's workspace, copied in two parts before one verify run, and fixed once.

### Stages 5.1 to 5.6: Saldo, payouts, operator queue, admin tools and handover

- Started: 2026-11-20 14:20 WIB · Finished: 2026-11-20 14:56 WIB
- Goal: BAL-1 to BAL-6, PAY-1 to PAY-14, HAND-1 to HAND-6, COLL-7; PRD 4.5 to 4.7, 7.3, 8.5, 8.6; D-7, D-8, D-10, D-15
- Changes:
  - `db/migrations/0007_payouts_handover.sql`: the problem list also covers payouts and collectors (exactly one subject per alert, new kinds), `admin_alerted_at` on payout requests, one open handover per collector
  - `apps/api/src/payouts/routes.ts`: balances and history; the saved payout account (number encrypted, last 4 shown); requests with the PIN, minimum, available balance, one open request, nothing owed, the method offered and cash only for minors; cancel, Received, Not received (opens a dispute, the amount stays paid out); the operator queue, with the full account number only on the detail; slip upload; Paid with the cash or transfer checks and the guardian's WhatsApp for minors; operator cancellation; admin reversal (D-7) and a cash request for a suspended depositor (D-8)
  - `apps/api/src/payouts/jobs.ts` (hourly): Received after 7 days Paid with no open dispute (`received_source = auto`), an operator alert after 3 days unpaid and a system alert for the admin after 7
  - `apps/api/src/handover/routes.ts`: the collector's daily summary, starting a handover (expected weight per category from the pickups carried, cancelled-after-weighing pickups listed as returned), the operator's received weights with variance and the 5% note rule, the variance report; never touches the ledger
  - `apps/api/src/handover/jobs.ts` (hourly): the missing-handover alert per collector, resolved by the next handover
  - `apps/api/src/collection/routes.ts`: alerts list carries `payoutId` and `collectorId`; `notify/outbox.ts`: payout templates
  - `apps/web`: Saldo tab with balances, history and payout status actions (`/saldo`, `/saldo/[bankId]`), Minta Pencairan with the PIN (`/saldo/[bankId]/cairkan`); operator Pencairan (`/operator/pencairan`) and Serah terima (`/operator/serah-terima`); collector Serah terima (`/petugas/serah-terima`), off until the queue is empty (D-15); new problem kinds on the operator list
  - tests: `8.5-payouts.test.ts` (10, one per PRD criterion), `8.6-handover.test.ts` (3), `admin.test.ts` (reversal, on behalf), `lib/payouts.test.ts` (variance and amounts); helpers in `test/payouts.ts`
- Checked before the run, in Claude's workspace: migration 0007 applies; all 66 new or changed SQL statements prepare; the API and page scripts type-check with no unused names.
- Verification: run `20261120-144122` failed one test: the admin test sorted `audit_log` by `created_at`, which is called `at`. Fixed the test to sort by `id`. Run `20261120-144939` (396 s, all steps passed): tests 247 of 247 (24 shared, 192 API, 31 web), including `8.5-payouts.test.ts` 10 of 10 and `8.6-handover.test.ts` 3 of 3; `svelte-check` with no warnings; web build 224.3 KB of the 300 KB budget.
- Decisions and issues:
  - **Not received** keeps the request Paid with a "disputed" label, as DESIGN 5.5 says; the 7-day auto-Received skips requests with an open dispute.
  - **Reversal** returns the request to Requested and holds the money again; it is refused if the depositor has since opened a newer request, since only one may be open.
  - **Expected handover weight** counts Completed, Awaiting confirmation and Expired pickups (expired waste was still collected). "Awaiting verification" lives only on the phone, so the summary counts it there.
  - **Missing handover** uses calendar days in the bank sampah's time zone: waste weighed on day D alerts from D + 2 at 00:00, not the next operating day.
  - **The guardian's message** for a minor's payout is an outbox row with the phone in the payload and no recipient user, sent once phase 6 adds the sender.
- Commit: the commit titled "Stages 5.1 to 5.6: Balances, payouts and handover"

---

**Phase 5 complete:** 2026-11-20 14:56 WIB. Every PRD 8.5 and 8.6 acceptance criterion passes as an API test. The "reconciliation reports no differences after a full demo day" check is still to be done by hand.

---

## Phase 6: Disputes, oversight, notifications and reports

Started 2026-11-20 15:05 WIB, after phase 5. Written in two parts, each verified before the next was copied in.

### Stages 6.1 to 6.3: Disputes, admin tools and fraud flags

- Started: 2026-11-20 15:05 WIB · Finished: 2026-11-20 16:08 WIB
- Goal: DISP-1 to DISP-5, ADM-2 to ADM-6, BAL-5, AUTH-12 screens; PRD 7.3, 8.7; D-4, D-7, D-13
- Changes:
  - `db/migrations/0008_disputes_oversight.sql`: disputes keep their bank sampah, the operator who answered and the adjustment; `received_source = dispute`; one open fraud flag per kind and person; audit log indexes
  - `apps/api/src/disputes/routes.ts`: opening on a completed pickup within 48 hours (and through "Not received"), up to 3 evidence photos, the subject's full record (items, timeline with device and server times and locations, photos, codes; or the payout with its slip), the operator's answer within 2 days, the admin queue with the 5-working-day target, and the decision: an upheld pickup posts an adjustment (anything past the balance becomes owed), an upheld payout returns to Requested, a rejected payout closes as received; both sides are notified
  - `apps/api/src/oversight/routes.ts`: search by name, phone, email or ID; a user's balances, ledger, pickups, payouts and flags; adjustments that must name a reference belonging to that depositor and bank sampah, with the audit row; overdue payouts and what each bank sampah owes; the audit log; fraud flag review
  - `apps/api/src/oversight/fraud.ts` (hourly): shared identity (phone or device), self-confirmation, rejected offline codes, expired pickups, phone prices above the server's
  - `lib/analytics.ts`: an event can carry the app's time
  - `apps/web`: report a problem from a completed pickup (`/penjemputan/[id]/sengketa`); operator disputes (`/operator/sengketa`); admin Sengketa, Pengguna, Pengawasan pencairan, Tanda kecurangan and Log audit (`/admin/*`)
  - tests: `8.7-operator-admin.test.ts` (5), `disputes.test.ts` (6)
- Checked before the run, in Claude's workspace: migration 0008 applies; all 76 new or changed SQL statements prepare; the API and page scripts type-check.
- Verification: run `20261120-160151` (342 s, all steps passed, first attempt): tests 258 of 258 (24 shared, 203 API, 31 web), including `8.7-operator-admin.test.ts` 5 of 5; `svelte-check` with no warnings; web build 247.8 KB of the 300 KB budget.
- Decisions and issues:
  - **PRD 8.7, 360 px layout** is a browser check and moves to stage 7.2. The isolation criterion is tested across payouts, handovers, disputes, alerts and pickups; stage 7.3 extends it to every staff endpoint.
  - **A collector who is also a depositor** shares one user record (one account per phone number), so "shared identity by phone" means that user has an active collector membership and a balance or pickup at the same bank sampah.
  - **A rejected "not received" dispute** closes the payout with `received_source = dispute`, so the confirmed-received metric still counts only the depositor's own taps (D-10).
  - **The web build grew by 23 KB** with the admin screens; they load on demand, but the budget counts every chunk.
- Commit: the commit titled "Stages 6.1 to 6.3: Disputes, admin tools and fraud flags"

### Stages 6.4 to 6.6: Notifications, reports and metrics

- Started: 2026-11-20 16:10 WIB · Finished: 2026-11-20 16:34 WIB
- Goal: NOTIF-1 to NOTIF-4, OPS-6, ANL-1; PRD 2.2, 8.8; DESIGN 9, 11
- Changes:
  - `db/migrations/0009_notifications.sql`: `push_subscriptions`; outbox state `skipped`
  - `apps/api/src/notify/webpush.ts`: Web Push without a package: aes128gcm payload encryption (RFC 8291) and VAPID signing (RFC 8292) with `node:crypto`; a development key pair in `config.ts` (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` override it)
  - `notify/dispatch.ts`: the worker sends the outbox on every tick (30 s): push to every live subscription, WhatsApp then SMS for the DESIGN 9 templates when there is no push or every subscription has gone; push-only notices without a subscription are `skipped`; failures retried at 1, 2, 4, 8, then 15 minutes for up to an hour, then `failed`
  - `notify/templates.ts`: the Bahasa Indonesia text of every notification, with a link for WhatsApp; `notify/outbox.ts`: push when subscribed, and `notifyOperators`; `notify/routes.ts`: the public key and subscribe or unsubscribe
  - new notices: collector on the way (NOTIF-1); operators hear of unassigned, never-started, rejected-code, overdue-payout and missing-handover alerts and PIN reset requests (NOTIF-4)
  - `reports/routes.ts`: seven operator reports for a date range in the bank sampah's time zone, each as CSV with a byte-order mark; admins choose the bank sampah
  - `analytics/metrics.ts`: the seven PRD 2.2 metrics from `analytics_events` alone (`GET /v1/admin/metrics`); events now carry the app's time and the ids the metrics join on (pickup, payout, handover, depositor, collector), the arrival's window, and the handover's variance; `handover.completed` is now `handover.recorded` as in DESIGN 11
  - `apps/web`: push handlers in the service worker; "Aktifkan notifikasi" on Akun (`lib/push.ts`); Laporan for operators (`/operator/laporan`) and Laporan platform with the metrics for admins (`/admin/laporan`), sharing `ReportTables.svelte`
  - tests: `8.8-notifications.test.ts` (4), `webpush.test.ts` (3, including the RFC 8291 example byte for byte), `reports.test.ts` (3)
- Checked before the run, in Claude's workspace: migration 0009 applies; the SQL statements prepare (one report query had an ungrouped time zone, fixed); the encryption reproduces RFC 8291 section 5 and the VAPID token verifies.
- Verification: run `20261120-162435` failed lint only: the CSV byte-order mark was a literal character in two files (`no-irregular-whitespace`); written as `﻿` instead. Run `20261120-162952` (264 s, all steps passed): tests 268 of 268 (24 shared, 213 API, 31 web), including `8.8-notifications.test.ts` 4 of 4; web build 255.7 KB of the 300 KB budget; the worker starts with every job.
- Decisions and issues:
  - **Channel at queue time and at send time.** The outbox records push when the person has a subscription; the sender falls back to WhatsApp if none is left. A push-only notice for someone without push is recorded as `skipped`, ready for the in-app list (NOTIF-5, P1).
  - **PRD 8.8 browser criteria** (add to home screen, offline collector list, logout block) move to stage 7.2 with the 360 px check; the push itself is tested with a stand-in push service, so a real-phone check is still to do by hand.
  - **Event names** follow the code (`pickup.requested` for DESIGN 11's `pickup.booked`).
  - **Budget:** the build is at 255.7 KB of 300 KB; stage 7.1 should look at the admin screens' shared chunk.
- Commit: the commit titled "Stages 6.4 to 6.6: Notifications, reports and metrics"

---

**Phase 6 complete:** 2026-11-20 16:34 WIB. Every PRD 8.7 and 8.8 criterion the API can check passes as a test, and every PRD 2.2 metric is computed from events in a test. The 360 px layout and the three browser criteria of 8.8 are left for phase 7.

---

## Phase 7: Hardening and pilot readiness

Started 2026-11-26, about 23:00 WIB, after phase 6. Written in three parts: performance and security (7.1, 7.3), the production stack and providers (7.4, 7.5), then the browser checks and the pilot material (7.2, 7.6).

### Stages 7.1 and 7.3 to 7.5: Budget, security, production stack and providers

- Started: 2026-11-26, about 23:00 WIB · Finished: 2026-11-27 00:48 WIB
- Goal: PRD 6.1 (budget), 8.7 (isolation), 9 (backups); DESIGN 3.2, 8.3, 9, 12
- Changes:
  - `scripts/check-bundle-size.mjs`: the 300 KB budget now measures what a first visit downloads (`/`, `/masuk`, `/daftar`: the app shell, the entry chunks, the layout and the route, from the Vite manifest), with the whole build printed for information
  - `db/migrations/0010_rate_limits.sql` and `apps/api/src/lib/ratelimit.ts`: fixed-window limits kept in Postgres, per IP, device, user or email, on OTP requests and checks, registration, PIN login, setup and reset, phone change, guardian OTP, staff login and payout requests; 429 `RATE_LIMITED` with `Retry-After` and "Terlalu banyak percobaan"; a daily clean-up job; `TRUST_PROXY` so the IP is the client's behind Caddy
  - `apps/api/src/security/security.test.ts`: an operator and a collector of a second bank sampah call **every** staff route in the route table with the first bank sampah's ids; none succeeds or returns those ids, and the first bank sampah's records are unchanged. No staff response carries a pickup code or its ciphertext. The rate limits are tested
  - `verify.ps1`: `npm audit --omit=dev --audit-level=high`; in stage 7, `restore-test` and `prod-check`
  - **zod 3 → 4** for GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized collections; fixed only in 4.6.6): `parse()` takes `z.ZodType<T>`, the phone check uses `code: 'custom'`
  - `infra/docker/api.Dockerfile` (one image for the API, worker and migrations), `web.Dockerfile` (the PWA built and served by Caddy), `Caddyfile` (automatic HTTPS, HSTS and other headers, `/v1` proxied with a 2 MB body limit, immutable caching for hashed files)
  - `infra/compose/docker-compose.prod.yml`: required secrets, `COOKIE_SECURE`, no published database or storage ports, WAL archiving, and a `backup` service (`backup.sh`: nightly `pg_dump` kept 7 days, weekly `pg_basebackup` and WAL kept 14 days)
  - `scripts/generate-secrets.mjs` (fresh `.env.prod`, VAPID pair and storage keys), `.env.prod.example`, `.dockerignore`
  - `scripts/restore-test.ps1`: dump, restore into a scratch database, compare every table's rows and every balance against its ledger entries
  - `scripts/prod-check.ps1`: builds and starts the production stack on ports 8080 and 8443 with fresh secrets, checks HTTPS, the API behind the proxy, the SPA fallback, the headers, the redirect and the first backup, then removes it
  - `config.ts`: `checkProductionConfig()`; the API and the worker refuse to start in production with a development secret or with insecure cookies
  - `notify/providers.ts`: WhatsApp Cloud API (`setorsampah_<template>`, the OTP as an authentication template) and Twilio SMS behind `NOTIFY_PROVIDER=live`; `lib/kms.ts`: the data key unwrapped by Google Cloud KMS (`KMS_PROVIDER=gcp`)
  - `MapView.svelte`: tile server from `VITE_TILE_URL` and `VITE_TILE_ATTRIBUTION` at build time
  - `docs/RUNBOOK.md`: deployment, updates, providers and templates, KMS, backups, restore and point-in-time recovery, monitoring, phone testing over HTTPS
  - tests: `security.test.ts` (7), `providers.test.ts` (5: WhatsApp, SMS, fallback, missing settings, KMS), `config.test.ts` (1)
- Checked before the run, in Claude's workspace: the restore test's SQL runs; the API type-checks with the new files; the secrets generator writes valid settings.
- Verification:
  - Run `20261127-001411` (719 s) failed 4 steps. The isolation test flagged the price history route, which takes a platform-wide category id and answers with the caller's own (empty) history, so the test now lists it as a shared id. The typecheck failure was a method type in the same test. The audit found the zod advisory. The production web image lacked `tsconfig.base.json`.
  - Run `20261127-003340` (334 s): every step passed except `prod-check`. Tests 281 of 281 (24 shared, 226 API, 31 web); first load 73.6 KB (`/`), 73.3 KB (`/masuk`) and 76.8 KB (`/daftar`) of 300 KB; audit clean; restore test passed.
  - `prod-check.ps1` on its own, twice: storage restarted with "permission denied" on its settings file, which the generator had written as 0600 while SeaweedFS runs as its own user (now 0644; the runbook says to keep the checkout private). Then every check passed, including the first dump and base backup.
- Decisions and issues:
  - **Budget scope.** PRD 6.1 is about the first load on a slow phone, so the budget measures first-load routes; operator and admin screens load on demand. The whole build (255.7 KB) is still printed.
  - **Code entry** already allows 3 attempts per pickup (D-9), so there is no extra collector-wide limit on it.
  - **No Content-Security-Policy yet:** SvelteKit's inline start-up script needs a hash per build; listed in the runbook (section 9).
  - **The API runs its TypeScript with `tsx`** in production too: one source of truth and no build step, at the cost of a slightly larger image.
  - **OpenStreetMap's own tiles** are not for production traffic; the pilot needs a tile provider before launch.
  - **Provider accounts** (WhatsApp templates, Twilio, KMS) aren't part of the check; `prod-check` sends messages nowhere.
- Commit: the commit titled "Stages 7.1 and 7.3 to 7.5: Budget, security, production stack and providers"

### Stages 7.2 and 7.6: Browser tests, accessibility and pilot material

- Started: 2026-11-27 00:55 WIB · Finished: 2026-11-27 08:46 WIB
- Goal: PRD 8.7 (360 px), 8.8 (install, offline list, logout block), 9 (accessibility, load times); IMPLEMENTATION_PLAN 6 (browser tests of the main flows); PRD 8 acceptance checklist
- Changes:
  - `apps/web/e2e/`, `playwright.config.ts`: Playwright 1.63 in Chromium at 360 px against the built PWA (`vite preview`, `/v1` proxied to the API), run by a new `e2e` compose service (`mcr.microsoft.com/playwright:v1.63.0-noble`) after the web build in stage 7 verification
    - `global-setup.ts` makes, through the API, a new depositor (completed pickup, balance, cash payout request, a second pickup assigned) and a new collector, and signs in the demo operator and admin (TOTP computed in the test); codes come from notify-sink
    - `screens.spec.ts`: 42 screens across the four roles and signed-out, each checked for sideways scrolling, text of 16 px (nothing under the 14 px small size), 44 px touch targets (controls and links standing alone), and axe-core WCAG 2.1 A and AA
    - `flows.spec.ts`: registering (phone, code, details, PIN twice) and booking in three steps in the app, with the same checks on each step
    - `pwa.spec.ts`: Chrome reports no installability errors; the collector's list opens offline from the service worker with the offline banner; an offline "Mulai" blocks logout with the count, then syncs when back online
    - `perf.spec.ts`: Lighthouse's mobile profile (150 ms, 1.6 Mbit/s, CPU ×4): first load under 3 s, later loads under 1.5 s
  - PNG icons (192, 512, maskable 512) and an Apple touch icon; manifest `id`
  - Fixes found by the tests:
    - **Logout could discard unsynced work** when Akun was opened directly after a reload offline: the count was the in-memory one, still 0. `unsynced()` now reads the outbox and photo store (COLL-6)
    - a file input's built-in text widened forms to 369 px: `.field` controls may shrink (`min-width: 0`)
    - report tables that scroll sideways are focusable regions
    - links standing alone on sign-in screens are 44 px targets (`.link-row`)
  - `apps/api/src/db/pilot.ts`, `pilot-cli.ts` (`npm run pilot`): the first platform admin with a random password and authenticator secret shown once, and the category catalogue without prices; `prod-check.ps1` runs both in the production image
  - `docs/PILOT_CHECKLIST.md`: pilot set-up steps, every PRD 8 criterion with its automated test and a check by hand, PRD 9 checks, sign-off; `docs/DEMO_SCRIPT.md`: a 15-minute walkthrough of one pickup across the four roles
- Checked before the run, in Claude's workspace: the page checks on the built public screens in a local Chromium; installability, the offline shell and load times against a static copy of the build; the test code type-checks against Playwright's types.
- Verification:
  - Run `20261127-013837` (614 s) failed `e2e` only: 41 of 46 passed. The failures were the logout bug, the 369 px forms (booking review, "Laporkan masalah") and the report tables.
  - Run `20261127-083150` (729 s, all steps passed): tests 284 of 284 (24 shared, 229 API, 31 web); browser tests 46 of 46; load times 1.66 s first and 0.58 s later; first load 73.8 KB of 300 KB; production check passed, including `pilot-cli`.
- Decisions and issues:
  - **Load times are measured against `vite preview`**, which doesn't compress; production (Caddy, zstd or gzip) sends about a third of the bytes.
  - **Installability is Chrome's own check** (`Page.getInstallabilityErrors`); opening full-screen from the icon on a real Android phone and an iPhone stays in the checklist as a check by hand (U-8.8.3), as do push on real phones (U-8.8.1).
  - **Each browser test run adds a depositor, a collector and their pickups** to the development database.
  - **The demo seed is the acceptance data.** For a real deployment, `pilot-cli` creates only what the app can't: the first admin and the catalogue; everything else is set up in the web admin.
- Commit: the commit titled "Stages 7.2 and 7.6: Browser tests, accessibility and pilot material"

---

**Phase 7 complete:** 2026-11-27 08:46 WIB. The production-like stack runs from `docker-compose.prod.yml` with backups and a tested restore; every PRD section 8 criterion has an automated test (API or browser) and a check by hand in `docs/PILOT_CHECKLIST.md`; PRD 9's load, size, accessibility and security requirements are checked on every stage 7 run. Still to do by hand before a pilot: push and installing on real phones over HTTPS, provider accounts (WhatsApp templates, SMS, map tiles), off-site backup copies, and a Content-Security-Policy (`docs/RUNBOOK.md` section 9).

---

### After phase 7: sync fix, demo video and screenshots (2026-11-27)

- Changes:
  - **Fix: the collector's queue stopped syncing after a sync attempted offline.** The run returned early and never cleared `syncing`, so nothing was sent again until the app was reopened. `sync()` now checks `navigator.onLine` before starting a run (`apps/web/src/lib/collector/queue.svelte.ts`). `pwa.spec.ts` now goes back to the list after reconnecting instead of reloading, so it covers this.
  - **Test fix:** the booking test read the day buttons with `all()` before they were drawn, so after the day's last booking cutoff it found no open window. It now waits for them; the capture and demo scripts had the same bug.
  - `npm run demo:video` (`apps/web/playwright.demo.config.ts`, `e2e/demo/`): records the demo of one pickup across the four roles into `demos/raw/` (gitignored). The `e2e` compose service relays notify-sink to `localhost:8025` for it (`DEMO_RELAY`).
  - `npm run capture` (`apps/web/playwright.capture.config.ts`, `e2e/capture/`): screenshots of the main screens into `logs/capture/`.
  - `scripts/totp.mjs`: prints the demo admin's current sign-in code, for demos without an authenticator app.
  - `docs/DEMO_SCRIPT.md`: weights that leave enough for the Rp 10.000 payout (4,2 kg PET and 1,1 kg cardboard); the admin code, the PINs and how a forgotten PIN is reset.
- Verification: run `20261127-135402` (720 s, all steps passed), browser tests 46 of 46.
- Commit: the commit titled "After phase 7: Collector sync fix, demo recording and screenshots"

---

### After phase 7: public demo on Vercel (2026-12-04)

- Why: the course asks for a public link, and the free hosts without a card are serverless (Vercel). The Docker stack is unchanged; the Vercel build is an extra way to run the same app (`docs/VERCEL.md`).
- Changes:
  - `apps/api/src/serverless.ts`: the API as one Vercel Function, built by `scripts/vercel-build.mjs` into Vercel's Build Output API format (`.vercel/output`: static PWA, the function, routes, a daily cron). `lib/vercel-env.ts` derives the settings from Vercel and its Neon integration; the API still connects as the restricted app role.
  - Background work without a worker: `jobs/tick.ts` (shared with `worker.ts`) runs after a request at most once a minute, through Vercel's waitUntil, and from the daily cron request `GET /v1/internal/cron` (bearer `CRON_SECRET`; the free plan allows one cron run a day).
  - `PHOTO_STORE=db`: photos in the `photo_objects` table (`pgPhotoStore`), as there is no object storage on the free plan.
  - `NOTIFY_PROVIDER=demo`: messages stored in `demo_messages` and shown on the public page `/pesan` (and `GET /v1/demo/messages`), in place of WhatsApp and SMS. Demo data only.
  - Migration `0011_serverless_demo.sql`: the two tables; both stay empty in the Docker stack.
  - `scripts/vercel-check.mjs` runs the built function against the development database; `scripts/vercel-secrets.mjs` writes `.env.vercel` (not committed); `vercel.json` sets the build command.
  - The unused single-server demo files (Azure/Oracle) were moved out of the repository.
- Verification: run `20261204-201554` (563 s, all steps passed): tests 291 of 291 (24 shared, 236 API, 31 web); browser tests 46 of 46; production check passed. `scripts/vercel-check.mjs` run by hand against the built output.
- Commit: the commit titled "After phase 7: Public demo build for Vercel"
