# SetorSampah: Pilot Checklist and User Acceptance Tests

| | |
|---|---|
| **Status** | v0.1, stage 7.6 |
| **Use** | Setting up a pilot bank sampah, then accepting the release against PRD section 8 |

Part A gets a deployment ready. Part B is the acceptance test: every PRD section 8 criterion with the automated test that checks it and a short check by hand on real phones. Part C is the sign-off.

## Part A: Setting up the pilot

Do these on the production stack (`docs/RUNBOOK.md` sections 2 and 4). Never load the demo seed there.

| # | Step | Who | Done |
|---|---|---|---|
| A1 | Stack up, every service healthy, HTTPS working on the domain | Technical lead | ☐ |
| A2 | Provider accounts switched on: WhatsApp templates approved, SMS sender registered, map tile provider set | Technical lead | ☐ |
| A3 | Waste categories loaded: `docker compose ... run --rm api node_modules/.bin/tsx apps/api/src/db/pilot-cli.ts categories` | Technical lead | ☐ |
| A4 | First platform admin: `... pilot-cli.ts admin --email <email> --name "<name>"`. Save the password and the authenticator secret printed once | Technical lead with the admin | ☐ |
| A5 | Admin signs in at `/admin/masuk`, creates the bank sampah, draws its service area and sets its hub | Platform admin | ☐ |
| A6 | Admin creates the bank sampah's first operator (email and password for the web; phone for the PWA) | Platform admin | ☐ |
| A7 | Operator sets the pickup fee, minimum weight, accepted categories and prices, payout methods and note, and the weekly timetable with capacities (`/operator/pengaturan`, `/operator/jadwal`) | Operator | ☐ |
| A8 | Operator creates each collector with a photo; each collector signs in on their own Android phone, sets a PIN and installs the app to the home screen | Operator, collectors | ☐ |
| A9 | A test depositor inside the area books, is collected, confirms and is paid out once, end to end; then the test data is cancelled or adjusted with a reason | Whole team | ☐ |
| A10 | Off-site backup copies running and one restore tested (`scripts/restore-test.ps1`) | Technical lead | ☐ |
| A11 | Support channel agreed and written into the privacy notice and terms (PRD 10.2, question 5) | Product owner | ☐ |

## Part B: Acceptance tests (PRD section 8)

**Automated** names the test that checks the criterion on every verification run (`scripts/verify.ps1`). API tests are under `apps/api/src`, browser tests under `apps/web/e2e`. **By hand** is the same behaviour checked once on real phones during the pilot set-up; the demo data and `docs/DEMO_SCRIPT.md` make most of these quick.

Write Pass or Fail and the date in the last column.

### 8.1 Registration, login and PIN

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.1.1 | New number, correct OTP, valid PIN, terms accepted: account created, address setup next | `identity/8.1-registration-login-pin.test.ts` › creates an account…; `e2e/flows.spec.ts` (registration in the app) | Register a new number on a phone | |
| U-8.1.2 | Under 18 without a guardian: registration can't finish | 8.1 › refuses to register someone under 18… | Try a 2012 birth date | |
| U-8.1.3 | PIN 123456 rejected | 8.1 › rejects the PIN 123456 | Try 123456 at PIN setup | |
| U-8.1.4 | New device, correct OTP, no PIN: refused | 8.1 › refuses access on a new device… | Sign in on a second phone, stop at the PIN | |
| U-8.1.5 | 5 wrong PINs: locked 30 minutes | 8.1 › locks PIN entry for 30 minutes… | Enter 5 wrong PINs | |
| U-8.1.6 | PIN reset with a balance needs the operator's approval | 8.1 › completes a PIN reset with a balance… | "Lupa PIN" with a balance; operator approves in Reset PIN | |
| U-8.1.7 | Admin without a second factor: refused | 8.1 › refuses an admin… | Sign in at `/admin/masuk` without the code | |

### 8.2 Booking and windows

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.2.1 | Booking created as Requested with a 4-digit code, the fee stored, the window counted | `booking/8.2-booking.test.ts` › creates a Requested booking…; `e2e/flows.spec.ts` (booking in the app) | Book 3 kg or more; see the code | |
| U-8.2.2 | Full window can't be selected | 8.2 › shows a full window… | Fill a window of capacity 1, view it from another account | |
| U-8.2.3 | Cancel in Requested or Assigned frees the place | 8.2 › cancels a Requested or Assigned pickup… | Cancel a booking | |
| U-8.2.4 | En route: no cancel option | 8.2 › offers no cancel option… | Open a started pickup as the depositor | |
| U-8.2.5 | Operator closes tomorrow: bookings cancelled, depositors told | 8.2 › cancels every booking for tomorrow… | Close a date in Jadwal | |
| U-8.2.6 | Price fall Rp 3.000 → Rp 2.500: depositor told | 8.2 › tells the depositor… | Lower a booked category's price by more than 10% | |
| U-8.2.7 | Collector's device never gets the pickup code or hash | 8.2 › never sends the pickup code…; `security/security.test.ts` (every staff response) | — | |

### 8.3 Assignment

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.3.1 | Assign from a phone: Assigned, in the collector's list, depositor sees the collector | `collection/8.3-assignment.test.ts` › assigns from a phone… | Assign on the operator's phone | |
| U-8.3.2 | Reassign A → B: moves lists, both told | 8.3 › moves a reassigned pickup… | Reassign to a second collector | |
| U-8.3.3 | Unassigned at window end: cancelled, depositor told | 8.3 › cancels a pickup still unassigned… | Leave one unassigned past its window | |

### 8.4 Collection, fee and confirmation

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.4.1 | No scale photo: weighing blocked | `collection/8.4-collection.test.ts` › blocks a weighing… | Try to submit without a photo | |
| U-8.4.2 | 2,5 kg × 3.000 + 1,3 kg × 1.250, fee 2.000: 7.500 + 1.625 = 9.125 gross, 7.125 net | 8.4 › computes 7.500 + 1.625… | Weigh those amounts with those prices | |
| U-8.4.3 | Gross 1.500, fee 2.000: Rp 0 warnings, balance unchanged | 8.4 › shows Rp 0 net… | Weigh 0,5 kg PET | |
| U-8.4.4 | Depositor confirms on own device: Completed, net credited | 8.4 › completes on the depositor confirming… | Confirm on the depositor's phone | |
| U-8.4.5 | Correct code online: Completed; 3 wrong codes: locked | 8.4 › completes at once on a correct code… | Enter the code; on another pickup, 3 wrong codes | |
| U-8.4.6 | Offline code: Awaiting verification, no credit, no second code; on sync, Completed | 8.4 › credits nothing for an offline code… | Collector in flight mode enters the code, then reconnects | |
| U-8.4.7 | Offline code rejected: back to Awaiting confirmation, depositor asked, operator sees a problem | 8.4 › returns to Awaiting confirmation… | Wrong code in flight mode, then reconnect | |
| U-8.4.8 | Operator can't confirm a weighing by any route | 8.4 › gives an operator no way…; `security/security.test.ts` (every staff route) | Look for any confirm action in operator mode | |
| U-8.4.9 | 7 days in Awaiting confirmation: Expired, no credit | `collection/confirmation.test.ts` (expiry job) | — (needs 7 days) | |
| U-8.4.10 | First rejection: resubmit shows new figures; second rejection: Cancelled, no ledger entry | `collection/confirmation.test.ts` (reject and resubmit) | Reject twice | |

### 8.5 Balance and payouts

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.5.1 | Every balance equals the sum of its ledger entries | `payouts/8.5-payouts.test.ts` › shows each balance…; `ledger/ledger.property.test.ts`; `scripts/restore-test.ps1` after restore | Compare Saldo with Riwayat | |
| U-8.5.2 | Rp 60.000 against Rp 50.000: refused | 8.5 › refuses a request for Rp 60.000… | Ask for more than the balance | |
| U-8.5.3 | Request with PIN: reserved, available falls, operator told | 8.5 › reserves a request… | Request a payout | |
| U-8.5.4 | Depositor cancels Requested: full amount back | 8.5 › releases the full amount… | Cancel it | |
| U-8.5.5 | Cash paid without a slip photo: refused | 8.5 › refuses to mark a cash payout paid… | Try without the photo | |
| U-8.5.6 | Transfer paid without a reference: refused | 8.5 › refuses to mark a transfer payout paid… | Try without the reference | |
| U-8.5.7 | Not received: dispute opened, amount stays debited | 8.5 › opens a dispute on Not received… | Tap "Tidak diterima" | |
| U-8.5.8 | Paid with no response for 7 days: Received | 8.5 › becomes Received 7 days after Paid… | — (needs 7 days) | |
| U-8.5.9 | Unpaid 3 days: operator alerted; 7 days: admin alerted | 8.5 › alerts the operator after 3 days… | — (needs 3 and 7 days) | |
| U-8.5.10 | Under 18: only cash offered | 8.5 › offers only cash… | Payout as a minor (after guardian consent) | |

### 8.6 Handover

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.6.1 | 20,0 kg expected, 18,5 kg received: −1,5 kg (−7,5%), note required, in the variance report | `handover/8.6-handover.test.ts` › shows −1,5 kg… | Record a short handover | |
| U-8.6.2 | Variance never changes a balance | 8.6 › never changes a depositor balance… | Compare a depositor's Saldo before and after | |
| U-8.6.3 | No handover by the end of the next operating day: operator alerted | 8.6 › alerts the operator… | — (needs a day) | |

### 8.7 Operator and admin

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.7.1 | Operator of A can't open B's data | `oversight/8.7-operator-admin.test.ts` › denies an operator…; `security/security.test.ts` (every staff route, as operator and collector) | Open a B pickup link as A's operator | |
| U-8.7.2 | Price scheduled for 08:00 applies to a 09:00 weighing | 8.7 › applies a price scheduled… | Schedule a price for tomorrow | |
| U-8.7.3 | Every OPS-1 task at 360 px without sideways scrolling | `e2e/screens.spec.ts` (every operator screen at 360 px) | Do a day's operator work on a small phone | |
| U-8.7.4 | Adjustment needs a reason and reference, posts an entry, audited | 8.7 › requires a reason and reference… | Post an adjustment, find it in Log audit | |
| U-8.7.5 | Collector's number also a depositor at the same bank sampah: fraud flag | 8.7 › flags a collector… | Register a collector's number as a depositor | |
| U-8.7.6 | Upheld dispute: both sides told the decision and reason | 8.7 › tells both sides… | Uphold a test dispute | |

### 8.8 Notifications, PWA and analytics

| ID | Criterion | Automated | By hand | Result |
|---|---|---|---|---|
| U-8.8.1 | With push permission: a push within 1 minute of a status change | `notify/8.8-notifications.test.ts` › sends a push…; `notify/webpush.test.ts` | **Must be checked on real phones over HTTPS** (Android Chrome; iPhone after installing) | |
| U-8.8.2 | Without push: WhatsApp when the collector arrives | 8.8 › sends a WhatsApp message… | Arrive at a depositor without push | |
| U-8.8.3 | "Add to home screen" opens full-screen from the icon | `e2e/pwa.spec.ts` › Chrome can install the app… | Install on Android Chrome and iOS Safari; open from the icon | |
| U-8.8.4 | No connection: the collector's loaded pickups with an offline indicator | `e2e/pwa.spec.ts` › shows today's loaded pickups offline… | Flight mode on the collector's phone, open the app | |
| U-8.8.5 | Unsynced actions: logout blocked with the count | `e2e/pwa.spec.ts` (same test) | Tap Mulai in flight mode, then Keluar | |
| U-8.8.6 | Every PRD 2.2 metric from recorded events alone | 8.8 › computes every PRD 2.2 metric… | Open Laporan platform after the demo day | |

### Non-functional checks (PRD 9)

| ID | Requirement | Automated | By hand | Result |
|---|---|---|---|---|
| U-9.1 | First load under 3 s, later under 1.5 s on 4G | `e2e/perf.spec.ts` (Lighthouse's slower mobile profile) | Time a first visit on a mid-range Android | |
| U-9.2 | Initial download under 300 KB compressed | `scripts/check-bundle-size.mjs` (first-load routes) | — | |
| U-9.3 | Body text 16 px, targets 44 px, WCAG AA contrast, labelled icons | `e2e/screens.spec.ts` and `e2e/flows.spec.ts` (axe-core and size checks on every screen) | Use the app with large system text | |
| U-9.4 | Rate limits on OTP, PIN, login and payouts | `security/security.test.ts` | — | |
| U-9.5 | Daily backups with point-in-time recovery for 7 days | `scripts/prod-check.ps1`, `scripts/restore-test.ps1` | Restore drill (RUNBOOK 5) | |
| U-9.6 | Ledger reconciliation daily, alert on any difference | `ledger/reconcile.test.ts` | Check `system_alerts` after the demo day | |

## Part C: Sign-off

| Role | Name | Date | Signature |
|---|---|---|---|
| Product owner | | | |
| Bank sampah operator | | | |
| Technical lead | | | |

Open issues found during acceptance:

| # | Found in | Description | Severity | Decision |
|---|---|---|---|---|
| | | | | |
