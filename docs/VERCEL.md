# SetorSampah: Public Demo on Vercel

| | |
|---|---|
| **Purpose** | A link anyone can open, at no cost and with no card: `https://<project>.vercel.app` |
| **Runs on** | Vercel (Hobby, free) for the app and the API; Neon (free) for the database, added through Vercel |
| **Built by** | `npm run build:vercel` (`scripts/vercel-build.mjs`) |

The same app as the Docker stack, packed for Vercel:

| Part | Docker stack | On Vercel |
|---|---|---|
| The PWA | Caddy serves `apps/web/build` | Static files |
| The API | `server.ts`, always running | One Vercel Function, `apps/api/src/serverless.ts`, started on demand |
| Background work (jobs, notifications) | `worker.ts`, every 30 seconds | After a request, at most once a minute, plus one cron request a day (the free plan's limit) |
| Database | PostgreSQL + PostGIS | Neon (PostgreSQL + PostGIS) |
| Photos | SeaweedFS (S3) | In the database (`PHOTO_STORE=db`) |
| WhatsApp and SMS | Providers, or notify-sink | The demo message page, `/pesan` (`NOTIFY_PROVIDER=demo`) |

**Demo data only.** Anyone who opens `/pesan` can read every sign-in code, and the demo accounts' passwords are in this repository. Never put real people's data on it.

## 1. Check it on the laptop

With the development stack running (after `scripts\verify.ps1`):

```powershell
docker compose --env-file .env -f infra/compose/docker-compose.yml run --rm tools sh -c "npm run build:vercel && node scripts/vercel-check.mjs"
```

It builds `.vercel/output` and runs the built function against the development database. The last line must be `vercel check passed`.

## 2. Generate the secrets

```powershell
docker compose --env-file .env -f infra/compose/docker-compose.yml run --rm tools node scripts/vercel-secrets.mjs
```

This writes `.env.vercel` in the project folder. It is never committed; keep it, because a new set would change the deployed secrets.

## 3. Copy the repository to your own GitHub account

Vercel's free plan deploys repositories from a personal account. On github.com: **New repository**, name it `setorsampah`, **Private** is fine, and create it **empty** (no README, no .gitignore). Then, in PowerShell in the project folder (`<username>` is your GitHub username):

```powershell
git remote add pribadi https://github.com/<username>/setorsampah.git
git push pribadi main
```

If Git asks you to sign in, a browser window opens; sign in to GitHub there.

## 4. Create the Vercel project

1. Sign up at https://vercel.com with **Continue with GitHub** (the Hobby plan is free and asks for no card).
2. **Add New → Project**, and **Import** the `setorsampah` repository. If it isn't listed, choose **Adjust GitHub App Permissions** and allow it.
3. **Framework Preset:** Other. Leave the build and output settings as they are: `vercel.json` sets them.
4. Open **Environment Variables**, and paste the whole contents of `.env.vercel` into the first **Key** field. Vercel splits it into the eight variables.
5. Press **Deploy**. This first deploy stops with "No database connected"; that's expected.

## 5. Add the database

1. In the project: **Storage → Create Database → Neon** (Serverless Postgres) → **Continue**.
2. Plan **Free**, region **Singapore (aws-ap-southeast-1)**, any name, then **Create**.
3. **Connect** it to the project for all environments. Keep the environment variable prefix empty, so the variables are named `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and so on.

## 6. Deploy again

**Deployments →** the failed deployment **→ ⋯ → Redeploy**. The build applies the migrations, loads the demo data and builds the app (about 3 minutes). When it's **Ready**, open the address shown under **Domains**, for example `https://setorsampah.vercel.app`.

The first request after a quiet spell takes a few seconds longer, while the function and the database wake up.

## 7. Updating it later

Commit as usual, then:

```powershell
git push pribadi main
```

Vercel builds and deploys every push. The demo data is loaded again on each deploy (it only adds or updates the demo accounts and settings). To skip that, add the variable `SEED_DEMO=false`.

## 8. For the people trying it (Bahasa Indonesia)

> **SetorSampah (demo):** `https://<project>.vercel.app`
> **Halaman pesan** (pengganti WhatsApp, tempat kode masuk muncul): `https://<project>.vercel.app/pesan`
>
> - **Penyetor (Sari):** masuk dengan nomor `0812 0000 0003`, ambil kode 6 angka dari halaman pesan, lalu buat PIN 6 angka saat pertama kali masuk.
> - **Petugas (Budi):** nomor `0812 0000 0002`, dengan cara yang sama.
> - **Operator bank sampah:** buka `/admin/masuk`, email `operator@setorsampah.test`, kata sandi `operator-demo-2026!`.
> - **Admin platform:** email `admin@setorsampah.test`, kata sandi `admin-demo-2026!`, dan kode dari aplikasi autentikator (tambahkan akun dengan kunci `JBSWY3DPEHPK3PXP`).
>
> Bank sampah demo melayani wilayah Grogol sekitar Untar dan Trisakti; alamat penjemputan harus berada di wilayah itu. Semua data adalah data uji coba.

## If something goes wrong

| What you see | Where to look |
|---|---|
| The build fails | **Deployments →** the deployment **→ Build Logs**. "No database connected": step 5. "APP_DB_PASSWORD is not set": step 4.4 |
| The app opens but signing in fails | **Logs** (the project's runtime logs), filtered to errors |
| `/healthz` | Shows whether the API reaches the database and the photo table |
