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

## Demo accounts (development only)

`scripts\verify.ps1` loads demo data (`npm run seed`). Sign-in codes (OTPs) are not really sent: open http://localhost:8025 to read them.

The app is at http://localhost:5173/masuk (phone sign-in) and http://localhost:5173/admin/masuk (web admin). A new phone number goes through registration; a date of birth under 18 asks for a guardian, whose consent link also appears at http://localhost:8025.

| Who            | How to sign in                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Depositor      | Phone `0812 0000 0003` in the app, then the code from http://localhost:8025. The first time, the app asks you to choose a PIN                    |
| Collector      | Phone `0812 0000 0002`, as above                                                                                                                 |
| Operator       | Phone `0812 0000 0001` in the app, or `operator@setorsampah.test` / `operator-demo-2026!` in the web admin                                       |
| Platform admin | `admin@setorsampah.test` / `admin-demo-2026!` in the web admin, plus a code from any authenticator app set up with the secret `JBSWY3DPEHPK3PXP` |

These passwords and secrets are public. Never load the demo data into a real deployment.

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
