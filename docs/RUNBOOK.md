# SetorSampah: Deployment and Operations Runbook

| | |
|---|---|
| **Status** | v0.1, stage 7.4 |
| **Covers** | The production-like stack in `infra/compose/docker-compose.prod.yml`: first deployment, updates, providers, backups and restore |

The pilot runs on one Linux server with Docker. DESIGN 3.2 plans managed containers and managed Postgres in a Jakarta cloud region later; when that happens, the same images run there, and the managed database replaces the `postgres` and `backup` services (use its own point-in-time recovery).

## 1. What runs

| Service | What it does | Reachable from outside |
|---|---|---|
| `web` | Caddy: HTTPS with automatic certificates, the PWA, `/v1` proxied to the API, security headers | Ports 80 and 443 |
| `api` | REST API (`/v1`, `/healthz`) | Only through `web` |
| `worker` | Scheduled jobs and notification sending, every 30 seconds | No |
| `migrate` | Applies database migrations, then exits; `api` and `worker` wait for it | No |
| `postgres` | PostgreSQL 16 with PostGIS; WAL archived to the `backups` volume | No |
| `storage` | SeaweedFS, S3-compatible photo storage | No |
| `backup` | Nightly dump, weekly base backup, retention | No |

## 2. First deployment

1. A Linux server with Docker Engine and the Compose plugin, at least 2 vCPU, 4 GB RAM and 40 GB disk. Point the domain's DNS A record at it and open ports 80 and 443.
2. Clone the repository and create the settings with fresh secrets:

   ```sh
   node scripts/generate-secrets.mjs --domain setorsampah.example.id
   ```

   This writes `.env.prod` and `infra/compose/seaweedfs/s3.prod.local.json`. Neither is committed. The storage settings file has to be readable by the storage container's own user, so keep the checkout in a folder only the deploying account can open (`chmod 700`). **Back up `.env.prod` somewhere safe**: without `DEV_ENCRYPTION_KEY` (or the KMS key, section 4) payout account numbers and pickup codes can't be read again.
3. Fill in the provider settings (section 4), or set `NOTIFY_PROVIDER=sink` with `NOTIFY_BASE_URL` pointing at a notify-sink for a dry run.
4. Build and start:

   ```sh
   docker compose --env-file .env.prod -f infra/compose/docker-compose.prod.yml up -d --build
   docker compose --env-file .env.prod -f infra/compose/docker-compose.prod.yml ps
   ```

   Every service should be `healthy` within a few minutes. Caddy gets the certificate on the first request to the domain.
5. Load the waste categories and create the first platform admin, then set up the bank sampah in the web admin (`docs/PILOT_CHECKLIST.md`, part A):

   ```sh
   docker compose --env-file .env.prod -f infra/compose/docker-compose.prod.yml run --rm api \
     node_modules/.bin/tsx apps/api/src/db/pilot-cli.ts categories
   docker compose --env-file .env.prod -f infra/compose/docker-compose.prod.yml run --rm api \
     node_modules/.bin/tsx apps/api/src/db/pilot-cli.ts admin --email <email> --name "<name>"
   ```

   The admin's password and authenticator secret are printed once.

The API and the worker refuse to start in production with a development secret or with `COOKIE_SECURE` off.

## 3. Updates

```sh
git pull
docker compose --env-file .env.prod -f infra/compose/docker-compose.prod.yml up -d --build
```

`migrate` runs first; `api` and `worker` restart after it. Migrations must stay backward-compatible with the previous version, because collectors can run an old copy of the PWA for hours while offline (DESIGN 3.4). The PWA shows "Versi baru tersedia", and a collector's update waits until the sync queue is empty.

To go back a version: check out the previous tag and run the same command. A migration is never rolled back; fix forward.

## 4. Providers (stage 7.5)

| Need | Setting | Notes |
|---|---|---|
| WhatsApp | `NOTIFY_PROVIDER=live`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Meta WhatsApp Cloud API. A system-user token with `whatsapp_business_messaging` |
| SMS fallback | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | `TWILIO_FROM` is a sender number or a Messaging Service SID (`MG…`) |
| Encryption keys | `KMS_PROVIDER=gcp`, `GCP_KMS_KEY`, `ENCRYPTION_KEY_WRAPPED` | Envelope encryption: see below |
| Map tiles | `VITE_TILE_URL`, `VITE_TILE_ATTRIBUTION` | Read at build time. OpenStreetMap's own tiles are not for production traffic |

**WhatsApp templates.** Every template must be approved before launch (DESIGN 9), in Indonesian (`id`), named `setorsampah_<template>`:

- `setorsampah_otp`: an **Authentication** template; its variable is the code, with a copy-code button.
- Every other template, as a **Utility** template with the body `SetorSampah: {{1}} {{2}}`, where `{{1}}` is the message and `{{2}}` the link: `pickup_arrived`, `pickup_awaiting_confirmation`, `pickup_confirm_needed`, `confirmation_reminder`, `pickup_cancelled`, `pickup_expired`, `price_drop`, `booking_blocked`, `payout_paid`, `payout_paid_guardian`, `pin_reset_requested`, `guardian_consent`, `phone_changed`.

The texts themselves are in `apps/api/src/notify/templates.ts` and `notify/messages.ts`. While a template is pending, its messages fail over to SMS.

**Cloud KMS (envelope encryption).** The data key never sits in the settings file in plain form:

```sh
gcloud kms keyrings create setorsampah --location asia-southeast2
gcloud kms keys create data --keyring setorsampah --location asia-southeast2 --purpose encryption
openssl rand 32 > dek.bin
gcloud kms encrypt --location asia-southeast2 --keyring setorsampah --key data \
  --plaintext-file dek.bin --ciphertext-file - | base64 -w0     # → ENCRYPTION_KEY_WRAPPED
shred -u dek.bin
```

Set `GCP_KMS_KEY=projects/<project>/locations/asia-southeast2/keyRings/setorsampah/cryptoKeys/data`. On a Google Cloud VM the service account needs `roles/cloudkms.cryptoKeyDecrypter`; elsewhere, set `GCP_ACCESS_TOKEN`. **Moving an existing installation from `local` to `gcp` needs the existing key**: wrap the current `DEV_ENCRYPTION_KEY` (base64-decoded) instead of a new random one, or the data already encrypted can't be read.

## 5. Backups and restore (PRD 9)

**What is kept**, in the `backups` volume:

| What | When | Kept |
|---|---|---|
| `dump/setorsampah-<time>.dump` (logical, `pg_dump -Fc`) | Daily at `BACKUP_HOUR_UTC` (18:00 UTC = 01:00 WIB) and when the service starts | 7 days |
| `base/<time>/` (physical, `pg_basebackup`) | Sundays, and when there is none | 14 days |
| `wal/` (archived WAL, every 5 minutes at most) | Continuously | 14 days |

**Copy the volume off the server** every day (object storage in another region, for example with `rclone`); a backup on the same disk doesn't survive the disk. Photos (`storage` volume) need the same, kept 12 months (PRD 6.5).

**Restore test.** Run monthly, and after any change to the database setup:

```sh
powershell -ExecutionPolicy Bypass -File scripts\restore-test.ps1 -ComposeFile infra/compose/docker-compose.prod.yml -EnvFile .env.prod
```

It restores a fresh dump into a scratch database, compares every table's row count and checks every balance against its ledger entries. `verify.ps1` runs it against the development stack in stage 7.

**Restore the latest dump** (loses changes since the dump):

```sh
docker compose ... stop api worker
docker compose ... exec postgres sh -c 'dropdb -U setorsampah setorsampah && createdb -U setorsampah setorsampah'
docker compose ... exec backup sh -c 'pg_restore -d setorsampah --no-owner /backups/dump/<file>.dump'
docker compose ... start api worker
```

**Point-in-time recovery** (to a moment before a mistake):

1. Stop `api`, `worker` and `postgres`; move the `pgdata` volume aside, keeping it.
2. Extract the latest base backup before the target time into a new `pgdata` volume (`base.tar.gz`, and `pg_wal.tar.gz` if present).
3. Create `recovery.signal` in the data folder and set in `postgresql.auto.conf`: `restore_command = 'cp /backups/wal/%f %p'` and `recovery_target_time = '2026-12-01 09:59:00+07'`.
4. Start `postgres`, check the data, then `SELECT pg_wal_replay_resume();` and start `api` and `worker`.
5. The ledger reconciliation job (daily) confirms every balance; run `restore-test.ps1` too.

## 6. Watching it

- `docker compose ... ps` and `docker compose ... logs -f api worker`: JSON logs, personal data redacted (DESIGN 8.3).
- `https://<domain>/healthz`: database, storage and photo bucket.
- Problems the app raises itself: `system_alerts` (ledger mismatch, payouts unpaid after 7 days) and the admin's fraud flags. Check both daily during the pilot.
- `scripts/check-bundle-size.mjs` keeps the first load under 300 KB, and `apps/web/e2e/perf.spec.ts` times it on a throttled phone profile (stage 7.1).

## 7. Testing on a phone over HTTPS

Push notifications, the camera and installing the PWA need HTTPS on a phone. With the stack on a server with a domain, open `https://<domain>`. On a laptop without a domain, a tunnel such as `cloudflared tunnel --url https://localhost:8443 --no-tls-verify` gives a temporary HTTPS address to open on the phone, against `scripts/prod-check.ps1`'s stack or a long-running copy of it.

## 8. If something goes wrong

| Situation | Do |
|---|---|
| A secret leaked | Generate a new value. `AUTH_SECRET`: everyone signs in again. `PIN_PEPPER`: **every PIN and staff password stops working**; plan resets first. VAPID keys: browsers subscribe again on their next visit |
| The certificate fails | Check DNS and that ports 80 and 443 reach the server; `docker compose ... logs web` |
| Messages don't arrive | `notifications_outbox` rows with `state = 'failed'` and `last_error`; template approval status at Meta |
| Ledger mismatch alert | Don't correct by hand. Look at the account's entries and the audit log; adjust with a reason through an admin (BAL-5) |
| Disk full | `backups` and `storage` volumes first; retention is in `infra/compose/backup.sh` |

## 9. Still open before launch

- **Map tiles:** a tile provider whose terms allow the traffic, set in `VITE_TILE_URL` and `VITE_TILE_ATTRIBUTION`.
- **WhatsApp templates** approved by Meta (section 4), and the Twilio sender registered for Indonesia.
- **Content-Security-Policy:** not set yet. SvelteKit's inline start-up script needs a hash per build (`kit.csp` in `svelte.config.js`); add it with a test that the app still starts.
- **Off-site copies** of the `backups` and `storage` volumes (section 5).
