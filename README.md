# SetorSampah

Household pickup of sorted recyclables for bank sampah. See `docs/PRD.md` (what to build), `docs/DESIGN.md` (how), `docs/IMPLEMENTATION_PLAN.md` (phases) and `docs/IMPLEMENTATION_LOG.md` (what has been done).

## Run it on Windows

Requirements: Docker Desktop running, and git.

From this folder, in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Stage 0
```

The script installs dependencies inside Docker, checks formatting, types and tests, builds the web app, starts every service and checks that each one answers. All output is saved under `logs\stages\`.

When it has finished, these pages are available:

| Page                                  | Address                       |
| ------------------------------------- | ----------------------------- |
| Web app (PWA)                         | http://localhost:5173         |
| API health                            | http://localhost:3000/healthz |
| Messages sent (mock WhatsApp and SMS) | http://localhost:8025         |
| Live container logs (Dozzle)          | http://localhost:8888         |

To stop everything (data is kept):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\down.ps1
```

## Layout

| Folder              | Contents                                          |
| ------------------- | ------------------------------------------------- |
| `apps/api`          | API, job worker and migration runner (TypeScript) |
| `apps/web`          | SvelteKit PWA and web admin                       |
| `packages/shared`   | Code shared by the API and the web app            |
| `tools/notify-sink` | Mock WhatsApp and SMS provider for development    |
| `db/migrations`     | SQL migrations, applied in name order             |
| `infra/compose`     | Docker Compose setup                              |
| `scripts`           | Verification and helper scripts                   |
