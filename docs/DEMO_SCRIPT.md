# SetorSampah: Demo Script

| | |
|---|---|
| **Status** | v0.1, stage 7.6 |
| **Length** | About 15 minutes |
| **Runs on** | The development stack with the demo seed (`scripts/verify.ps1` loads it) |

One pickup from booking to payout, seen by all four roles. Everything runs on one laptop: three browser windows sized like phones, plus the web admin. On real phones the same steps work over HTTPS (`docs/RUNBOOK.md` section 7).

## Before the demo

1. Start the stack: `powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Stage 7 -SkipInstall` (or `docker compose ... up -d` and `npm run seed`).
2. Open four windows, each in its own browser profile or private window so the sign-ins don't mix:

   | Window | Who | Address | Sign in with |
   |---|---|---|---|
   | 1 | Sari, depositor | http://localhost:5173 | 0812 0000 0003, code from notify-sink, then a new PIN the first time |
   | 2 | Budi, collector | http://localhost:5173 | 0812 0000 0002, code, new PIN the first time |
   | 3 | Sri, operator | http://localhost:5173/admin/masuk | operator@setorsampah.test / `operator-demo-2026!` |
   | 4 | Platform admin | http://localhost:5173/admin/masuk | admin@setorsampah.test / `admin-demo-2026!`, code from an authenticator app with the secret `JBSWY3DPEHPK3PXP` |

3. Keep **notify-sink** open at http://localhost:8025: it shows every WhatsApp and SMS message the app sends, including the sign-in codes.
   - **Admin code without a phone:** `docker compose --env-file .env -f infra/compose/docker-compose.yml exec api node scripts/totp.mjs` prints the admin's current 6-digit code and a new one every 30 seconds (Ctrl+C stops it). An authenticator app works too: add an account by setup key, `JBSWY3DPEHPK3PXP`, time-based.
   - **PINs:** after the browser tests or the recorded demo have run, Sari and Budi already have the PIN `418273`. On a fresh database they set one on first sign-in.
   - **Forgotten PIN:** the depositor taps **Lupa PIN?** on the PIN screen. With no balance she sets a new one straight away; with a balance the request waits for the operator under **Permintaan reset PIN** (`/operator/reset-pin`), which stays empty until someone asks.
4. In windows 1 and 2, open the browser's device toolbar and choose a 360 px wide phone.
5. Have a small photo on the laptop to use as the scale photo.

## The story

### 1. Sari books a pickup (window 1, 2 minutes)

- Home shows the bank sampah's prices and the pickup fee.
- **Setor Sampah** → add 4,5 kg of PET bottles and 1 kg of cardboard. The estimate updates, labelled as an estimate, with the Rp 2.000 fee taken off.
- Pick today or tomorrow and an open window → **Pesan**.
- Point out the 4-digit **pickup code**: only Sari ever sees it; the collector's phone never receives it.

### 2. Sri assigns it (window 3, 1 minute)

- **Penjemputan** lists the new pickup as unassigned.
- Assign it to Budi. Window 1 now shows who is coming; notify-sink shows the message.

### 3. Budi collects it offline (window 2, 4 minutes)

- **Hari ini** shows the pickup with the address and landmark.
- Turn the connection off (device toolbar → Offline). The app still opens, says it's offline, and keeps the list.
- **Mulai** → **Tiba** → **Timbang**: enter 4,2 kg PET and 1,1 kg cardboard (Rp 13.975, minus the Rp 2.000 fee: Rp 11.975, enough for the Rp 10.000 payout in step 5), add the scale photo, submit. The total, fee and net are shown to show Sari.
- Sari reads out her code; Budi enters it. The pickup shows **Menunggu verifikasi**: nothing is credited yet.
- Try **Akun** → **Keluar**: it's blocked, with the number of actions waiting.
- Turn the connection back on. The queue syncs, the server checks the code, and the pickup becomes **Selesai**.

### 4. Sari sees the credit (window 1, 1 minute)

- The pickup shows the itemised weights, the prices at weighing, the fee and the net amount.
- **Saldo** shows the balance with this bank sampah, and the history shows the credit and the fee.

### 5. Sari asks to be paid, Sri pays (windows 1 and 3, 3 minutes)

- Sari: **Saldo** → **Minta Pencairan** → cash at the hub, Rp 10.000, PIN. The amount is reserved.
- Sri: **Pencairan** → the request → check the name "in person" → photo of the signed slip → **Tandai dibayar**.
- Sari: the request shows Paid → **Diterima**.

### 6. Handover at the hub (windows 2 and 3, 2 minutes)

- Budi: **Serah terima** lists today's collected kg per category.
- Sri: record slightly less cardboard than expected. The variance appears per category; above 5% a note is required, and it goes into the variance report. No balance changes.

### 7. The platform view (window 4, 2 minutes)

- **Laporan platform**: the PRD 2.2 metrics, computed from events only.
- **Log audit**: Sri's actions with before and after values.
- **Pengawasan pencairan**: outstanding balances per bank sampah.
- **Tanda kecurangan**: flags such as a collector's number also used by a depositor.

## Questions that usually come up

| Question | Short answer |
|---|---|
| Does the app hold the money? | No. The bank sampah pays in cash or by its own transfer; the app records the request, the payment and the receipt (PRD 1.2). |
| What if the collector's phone is offline at the door? | The code is saved on the phone and checked by the server on sync; nothing is credited until it passes (WEIGH-6, WEIGH-7). |
| Can the operator confirm for a depositor? | No route exists for it, and the security tests check every staff endpoint (PRD 8.4). |
| What if a phone number is recycled? | The new owner gets the code but not the PIN; a reset with money on the account needs the operator in person (AUTH-5). |
| What does it cost to run? | One small server, WhatsApp messages per template sent, SMS as fallback, and map tiles; see `docs/RUNBOOK.md`. |
