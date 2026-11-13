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
