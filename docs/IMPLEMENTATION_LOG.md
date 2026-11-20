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
