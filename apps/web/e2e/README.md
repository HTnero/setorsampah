# Browser tests (stage 7.2)

Playwright runs the built PWA in Chromium on a 360 px phone screen, against the development stack's API and notify-sink.

```powershell
# Part of a stage 7 verification run, after the web build:
powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Stage 7
# Or on its own, with the stack up and the web app built:
docker compose --env-file .env -f infra/compose/docker-compose.yml run --rm e2e
```

| File              | Checks                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `global-setup.ts` | Makes a new depositor and collector through the API, a completed pickup, a payout request and an assigned pickup, and signs in the demo operator and admin |
| `screens.spec.ts` | Every screen of every role: no sideways scrolling at 360 px, text sizes, 44 px touch targets, axe-core WCAG 2.1 A and AA (PRD 8.7, 9)                      |
| `flows.spec.ts`   | Registering and booking in the app, with the same checks on the screens of that flow                                                                       |
| `pwa.spec.ts`     | Installable full-screen; the collector's list offline; logout blocked while actions wait (PRD 8.8)                                                         |
| `perf.spec.ts`    | First load and later loads on a throttled phone profile (PRD 9)                                                                                            |

Each run creates its own people with new phone numbers, so it leaves extra rows in the development database. Results are in `apps/web/test-results/` (ignored by git), with a trace for each failed test: `npx playwright show-trace <file>`.

The Playwright version in `apps/web/package.json` and the `e2e` image in `infra/compose/docker-compose.yml` must stay the same.
