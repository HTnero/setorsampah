# SetorSampah: Design Document

| | |
|---|---|
| **Status** | Draft v0.1 |
| **Date** | 13 November 2026 |
| **Based on** | PRD Draft v0.2 (13 November 2026) |
| **Covers** | Technical design (architecture, data, logic, offline sync, API, security) and UX design (navigation, screens, visual system, copy) |

## 1. Purpose and how to read this

This document describes how to build the first release defined in `docs/PRD.md` v0.2. Requirement IDs (for example `WEIGH-5`) refer to that PRD.

Where the PRD is unclear or contradicts itself, this document picks an answer so that building can start. Each such choice is tagged **D-n** and collected in section 13 as a proposed change for PRD v0.3. Technology choices are proposals: they fit the PRD's constraints (300 KB first download, low-end Android, no money movement, small team), but none of them is required by the PRD.

## 2. Design principles

1. **The server decides money and status.** No client ever decides that a pickup is complete or that a balance changes. Clients send actions; the server accepts or rejects them.
2. **The ledger is append-only.** Balances are derived from entries and cached, never edited.
3. **Offline is designed for collectors.** Collectors get a full offline mode with an action queue. Depositors and operators work online, with cached read-only views and a clear offline indicator.
4. **Small and cheap to run.** One codebase, one database, no extra infrastructure until it's needed.
5. **Each bank sampah is a tenant.** Every staff request is scoped to one bank sampah on the server, in one place.
6. **Plain Bahasa Indonesia and visible status.** Every screen tells the user where things stand and what happens next.

## 3. Architecture

### 3.1 Overview

```mermaid
flowchart LR
  subgraph Devices
    D[Depositor PWA]
    C[Collector PWA<br/>offline queue]
    O[Operator PWA mode]
    W[Web admin<br/>operators + platform admins]
  end
  subgraph Cloud["Cloud, Jakarta region"]
    API[API service<br/>modular monolith]
    JOB[Job workers]
    DB[(PostgreSQL + PostGIS)]
    S3[(Object storage<br/>photos)]
    KMS[KMS<br/>encryption keys]
  end
  WA[WhatsApp BSP / SMS gateway]
  PUSH[Web Push services]
  D & C & O & W -->|HTTPS JSON| API
  D & C -->|presigned upload| S3
  API --> DB
  JOB --> DB
  API --> KMS
  JOB --> WA
  JOB --> PUSH
```

The PWA (depositor, collector and operator modes) and the web admin are one front-end codebase with separate route bundles. The back end is one deployable API service split into modules, plus job workers that run from the same codebase against the same database.

### 3.2 Technology choices

| Layer | Choice | Why |
|---|---|---|
| Front end | SvelteKit in single-page mode, TypeScript | Small runtime, which matters for the 300 KB first-load budget |
| Offline storage | IndexedDB through the `idb` wrapper (about 1 KB) | Durable, structured storage for the collector's queue and caches |
| Service worker | Hand-written, with precache of the app shell | Full control over update and queue behaviour (7.4 "outdated app version") |
| Maps | Leaflet, lazy-loaded only on screens that show a map; Leaflet-Geoman for polygon drawing in the web admin | About 40 KB compressed, works on low-end phones. Tile provider is still open (section 14) |
| API | Node.js 22 with Fastify, TypeScript; request and response schemas in `zod`, shared with the front end | One language end to end; shared validation |
| Database | PostgreSQL 16 with PostGIS | Transactions for the ledger, polygons and distance for service areas |
| Jobs | `pg-boss`, a job queue stored in Postgres | Scheduled and retried jobs without running Redis |
| Photos | S3-compatible object storage, presigned uploads | Photos go directly from the phone to storage |
| Secrets | Cloud KMS, envelope encryption | Payout account numbers and pickup codes encrypted at rest |
| Messaging | WhatsApp Business API through a BSP, SMS fallback; Web Push with VAPID | As PRD 6.4 |
| Hosting | Managed containers and managed Postgres in a Jakarta cloud region, 2+ API instances behind a load balancer | Latency for Indonesian users; data location to confirm in legal review |
| Monitoring | Error tracking (Sentry or similar) with personal data scrubbed; product metrics from the app's own event table | ANL-1 forbids personal data in analytics |

### 3.3 Modules

| Module | Owns | Main requirements |
|---|---|---|
| Identity | Users, devices, sessions, OTP, PIN, guardians, consents, staff memberships | AUTH-1 to AUTH-13 |
| Areas | Bank sampah, service areas, addresses, interest list | AREA-1 to AREA-5 |
| Catalog | Waste categories, accepted categories, prices, pickup fee | PRICE-1 to PRICE-10 |
| Scheduling | Slot templates, closures, time windows, capacity | SLOT-1 to SLOT-4 |
| Pickups | Bookings, assignment, the status machine, weighing, codes, photos | BOOK, ASSIGN, COLL, WEIGH |
| Sync | The collector action queue endpoint, idempotency, ordering | COLL-5, COLL-6 |
| Ledger | Accounts, entries, reconciliation | BAL-1 to BAL-6 |
| Payouts | Payout accounts, requests, status machine | PAY-1 to PAY-14 |
| Handover | Handovers and variance | HAND-1 to HAND-6 |
| Disputes | Disputes and decisions | DISP-1 to DISP-5 |
| Notify | Notification outbox, channels, templates | NOTIF-1 to NOTIF-5 |
| Oversight | Audit log, fraud flags, reports, exports | ADM-1 to ADM-7, OPS-6 |
| Analytics | Event log | ANL-1 |

Modules call each other only through their service interfaces, never through each other's tables. The Ledger module is the only code allowed to write ledger tables.

### 3.4 Environments and releases

- Three environments: local, staging (with WhatsApp sandbox numbers), production.
- Database migrations run before each deploy and must be backward-compatible with the previous app version, because collectors may run an old PWA for hours while offline.
- Each front-end build has a build ID. When the service worker finds a new build, the app shows "Versi baru tersedia". For collectors, the update waits until the action queue is empty (PRD 7.4).
- P1 features ship behind per-bank-sampah feature flags.

## 4. Data model

### 4.1 Conventions

- IDs are UUIDv7 (sortable by time).
- Money is `bigint` whole rupiah.
- Weight is stored as an `integer` count of 0.1 kg units, in a column named `weight_hg` (hectograms, that is, tenths of a kilogram). 2.5 kg is stored as `25`. This keeps arithmetic exact.
- Times are `timestamptz` in UTC. Each bank sampah has an IANA time zone (`Asia/Jakarta`, `Asia/Makassar` or `Asia/Jayapura`) used for display, window generation and "end of operating day".
- Financial and status records are never deleted or updated in place, except for the cached balance and the current-status columns, which are always written in the same transaction as the entry or event that justifies them.

### 4.2 Tables

**Identity**

| Table | Key columns |
|---|---|
| `users` | id, phone (unique), email (staff only), name, date_of_birth, status (`active`, `pending_guardian_consent`, `suspended`, `deleted`), pin_hash, pin_failed_count, pin_locked_until, pin_reset_required |
| `staff_memberships` | user, bank_sampah, role (`collector`, `operator`), active. One active membership per user (PRD 3.2) |
| `platform_admins` | user, totp_secret (encrypted), active |
| `devices` | id, user, first_seen, last_seen, trusted_at (set after the PIN is entered on this device), user_agent_hash |
| `sessions` | token_hash, user, device, mode (`depositor`, `collector`, `operator`, `admin`), expires_at, last_active_at |
| `otp_challenges` | phone, code_hash, purpose, expires_at, attempts, channel, sent_count_hour |
| `guardians` | depositor, name, phone, consent_status, consent_at, consent_evidence (**D-2**) |
| `consents` | user, kind (`terms`, `privacy_processing`, `guardian`), version, given_at, withdrawn_at (**D-2**) |

**Areas and catalog**

| Table | Key columns |
|---|---|
| `bank_sampah` | id, name, hub (geography point), service_area (geography polygon), tz, min_weight_hg (default 30), pickup_fee, min_payout (default 10000), payout_methods (set of `cash`, `ewallet`, `bank`), payout_note, auto_assign, status |
| `addresses` | depositor (unique in release 1), pin (geography point), text, landmark |
| `interest_registrations` | phone, pin, kelurahan, created_at |
| `waste_categories` | id, name, icon, guidance, unit, active, min_price, max_price |
| `bank_categories` | bank_sampah, category, accepted |
| `prices` | bank_sampah, category, price_per_kg, effective_from, created_by. Never updated; a new row is a new price |

**Scheduling**

| Table | Key columns |
|---|---|
| `slot_templates` | bank_sampah, weekday, start_time, end_time, capacity |
| `closures` | bank_sampah, date, window (optional), reason, created_by |
| `time_windows` | id, bank_sampah, date, start_at, end_at, capacity, booked, closed. Unique on (bank_sampah, start_at) |

**Pickups**

| Table | Key columns |
|---|---|
| `pickups` | id, depositor, bank_sampah, window, collector (nullable), status, attempt (1 or 2), version, address_snapshot (json), fee_snapshot, estimate_gross, gross, net, code_ciphertext, code_attempts, code_locked, submitted_at, submitted_at_source (`device`, `server`), completed_at, failure_reason, cancel_reason, flags |
| `pickup_items` | pickup, attempt, category, estimated_hg, actual_hg, price_per_kg, subtotal |
| `pickup_events` | pickup, from_status, to_status, actor, actor_role, device, client_time, server_time, location (nullable), action_id |
| `pickup_photos` | pickup, kind (`booking`, `scale`, `failure`), object_key, client_id, upload_state (`pending`, `stored`) |
| `code_attempts` | pickup, entered_by, mode (`online`, `offline`), entered_at (device), synced_at, result (`valid`, `invalid`, `locked`, `ignored`) |

**Ledger and payouts**

| Table | Key columns |
|---|---|
| `ledger_accounts` | id, depositor, bank_sampah, available, reserved, owed, version. Unique on (depositor, bank_sampah). Check constraints: all three ≥ 0 |
| `ledger_entries` | id, account, txn_id, type, bucket (`available`, `reserved`, `owed`), amount (signed), bucket_balance_after, reference_type, reference_id, reason, created_by, created_at |
| `payout_accounts` | depositor (unique), type, provider_or_bank, account_number_ciphertext, account_last4, holder_name |
| `payout_requests` | id, account, amount, method, account_snapshot (encrypted json), status, paid_by, paid_at, transfer_reference, slip_photo, received_source (`depositor`, `auto`), cancel_reason. Partial unique index on (account) where status = `requested` (PAY-12) |

**Operations and oversight**

| Table | Key columns |
|---|---|
| `handovers` | id, collector, operator, bank_sampah, created_at, note, needs_note |
| `handover_lines` | handover, category, expected_hg, received_hg, variance_hg, variance_pct |
| `handover_pickups` | handover, pickup (unique: a pickup belongs to one handover) |
| `disputes` | id, subject_type (`pickup`, `payout`), subject_id, opened_by, reason, evidence, operator_response, decision, decision_reason, decided_by, status |
| `audit_log` | actor, action, target_type, target_id, before (json), after (json), at. The app's database role has INSERT but no UPDATE or DELETE on this table |
| `fraud_flags` | kind, subject (collector or depositor), evidence, status |
| `notifications_outbox` | id, recipient, template, payload, channel, state, attempts, sent_at |
| `analytics_events` | id, name, at, bank_sampah, actor_role, properties (json, no personal data) |
| `idempotency_keys` | key, user, response_hash, created_at |

### 4.3 Constraints enforced in the database

- **Window capacity:** booking runs `UPDATE time_windows SET booked = booked + 1 WHERE id = $1 AND booked < capacity AND NOT closed RETURNING id`. No row back means "Jadwal ini baru saja penuh" (PRD 7.1).
- **Two open pickups per depositor (BOOK-4):** counted inside the booking transaction while holding a row lock on the depositor.
- **One open payout request (PAY-12):** partial unique index.
- **Balances never negative (BAL-3):** check constraints on `ledger_accounts`.
- **Double submit (PRD 7.1 double tap):** every state-changing request carries an `Idempotency-Key`; a repeat returns the stored response.

## 5. Core logic

### 5.1 Pickup status machine

The server's status machine adds one explicit path the PRD diagram lacks: the reject-and-reweigh loop (**D-6**).

```mermaid
stateDiagram-v2
  state "Requested" as Req
  state "Assigned" as Asg
  state "En route" as Enr
  state "Arrived" as Arr
  state "Awaiting confirmation" as AC
  state "Completed" as Done
  state "Cancelled" as Can
  state "Failed" as Fail
  state "Expired" as Exp
  [*] --> Req
  Req --> Asg: operator assigns
  Asg --> Asg: operator reassigns
  Asg --> Enr: collector Start
  Enr --> Arr: collector Arrived
  Arr --> AC: collector submits weighing
  AC --> Done: depositor confirms online
  AC --> Done: valid code reaches server
  AC --> Arr: first rejection (attempt 2)
  AC --> Can: second rejection
  AC --> Exp: 7 days unconfirmed
  Req --> Can: depositor, operator, system
  Asg --> Can: depositor, operator, system
  Enr --> Can: operator
  Arr --> Can: operator
  AC --> Can: operator
  Asg --> Fail: collector
  Enr --> Fail: collector
  Arr --> Fail: collector
  Done --> [*]
  Can --> [*]
  Fail --> [*]
  Exp --> [*]
```

**About "Awaiting verification" (D-17).** A code entered offline can't reach the server any sooner than the weighing it belongs to, because both sit in the same queue on the collector's phone. When the queue syncs, the server applies the weighing and then checks the code in the same batch. So on the server, "Awaiting verification" lasts only for the duration of that batch. It is a real, visible state on the collector's phone (and in the collector's daily summary, COLL-7) from the moment the code is entered until the sync result comes back. Depositors and operators see the server status, which before sync is still Arrived. The server records both times (code entered on the device, code checked on the server) in `code_attempts` so the timeline in disputes shows exactly what happened.

**Transition rules**

| From | Action | Who | Guard | To |
|---|---|---|---|---|
| Requested | assign | operator, or system if `auto_assign` | collector active, same bank sampah | Assigned |
| Assigned | reassign | operator | new collector active | Assigned; old collector's queued actions for this pickup are rejected on sync |
| Assigned | start | assigned collector | — | En route |
| En route | arrived | assigned collector | — | Arrived |
| Arrived | submit weighing | assigned collector | ≥ 1 item with weight > 0, ≥ 1 scale photo captured, categories accepted | Awaiting confirmation |
| Awaiting confirmation | confirm | depositor, on own session, online | figures shown match `version` | Completed |
| Awaiting confirmation | code valid | server | code not locked; prices check passes (5.2) | Completed |
| Awaiting confirmation | reject | depositor | attempt = 1 | Arrived, attempt = 2 |
| Awaiting confirmation | reject | depositor | attempt = 2 | Cancelled; collector told to return the waste |
| Awaiting confirmation | 7 days | system | — | Expired |
| Requested, Assigned | cancel | depositor | before Start (BOOK-5) | Cancelled; window capacity released |
| any non-final | cancel | operator | reason required; if weighing submitted, return-waste task created | Cancelled |
| Assigned, En route, Arrived | fail | assigned collector | reason; photo for "not present" and "not found"; "not present" ≥ 10 minutes after Arrived | Failed |
| Requested | window ended | system | still unassigned (ASSIGN-4) | Cancelled |

Every transition writes a `pickup_events` row and an `analytics_events` row in the same transaction, and bumps `pickups.version`. A client action that names an older version is checked against the current state, not blindly applied.

### 5.2 Amounts and prices

- **Fee:** `fee_snapshot` is copied from the bank sampah when the booking is created (PRICE-7).
- **Subtotal:** `floor(actual_hg × price_per_kg / 10)`. For the PRD 8.4 example: 25 × 3.000 / 10 = Rp 7.500 and 13 × 1.250 / 10 = Rp 1.625. Gross Rp 9.125, fee Rp 2.000, net Rp 7.125.
- **Net:** `max(gross − fee_snapshot, 0)` (PRICE-8).
- **Which price applies (PRICE-4) when the weighing is submitted offline (D-14).** The submission time is the device's recorded time, provided it is not later than the server's receive time and not more than 48 hours earlier. Otherwise the server's receive time is used, and `submitted_at_source` records which one was used. The price used is the one whose `effective_from` is at or before that time.
- **Keeping the collector's screen honest.** The collector's phone caches the price list, including future prices that are already scheduled (PRICE-3), so it usually computes the same figures as the server. Each weighing action carries the prices the phone used. The server recomputes the figures and compares:
  - If they match, or the server's figures give the depositor more, the server's figures stand and the code still counts as the depositor's agreement.
  - If the server's figures give the depositor less, a code can't complete the pickup, because the depositor agreed to higher figures. The pickup stays in Awaiting confirmation, the depositor is shown the corrected figures on their own phone, and the code attempt is recorded as `ignored`.
- **Price drop notice (PRICE-6):** when a new price row is created, a job finds open bookings at that bank sampah with that category where the new price is more than 10% below the price in effect at booking time, and notifies those depositors.

### 5.3 Pickup code (D-1)

The PRD asks for two things that can't both hold: the code is stored only as a hash, and the depositor can see it whenever they open the booking. This design keeps the code **encrypted**, not hashed.

- At booking, the server generates a random 4-digit code, encrypts it with a KMS-wrapped data key, and stores `code_ciphertext`.
- Only the depositor's own session, through the booking endpoint, receives the code in plain form. The depositor's PWA keeps it in IndexedDB so it can be shown offline (BOOK-6).
- No collector or operator response ever includes the code or its ciphertext. A contract test asserts this for every collector and operator endpoint (PRD 8.2).
- Security comes from limited attempts, not from the storage format. A 4-digit code has 10,000 possibilities, so a hash can be reversed by trying them all; encryption with a key the database doesn't hold is the stronger choice.
- **Attempts (WEIGH-6, D-9):** each pickup allows 3 wrong codes in total, online and offline combined. A code entered offline counts as one attempt when it is checked. Only one offline code can be waiting at a time. After an offline code is rejected, the collector may enter a code online, with the attempts that remain, or ask the depositor to confirm on their phone.
- **Rejected offline code (WEIGH-8):** the pickup stays in Awaiting confirmation, the depositor is asked to confirm, the operator sees it in the problem list, and the rejection counts toward the collector's fraud flag (ADM-6).
- **A code that arrives too late (D-12):** if the pickup was cancelled before the code reached the server, whatever reached the server first wins. The code is recorded as `ignored`, the collector is told, and the operator sees the pickup in the problem list with the device time of the code, so that the operator and depositor can sort it out (including through a dispute if needed).

### 5.4 Ledger

Each depositor has one `ledger_account` per bank sampah, with three buckets:

- **available:** what the depositor can request now.
- **reserved:** held for an open payout request.
- **owed:** what the depositor owes after a dispute went against them (**D-4**). The PRD's "recorded as owed" in 7.3 lives here instead of as a negative balance, so BAL-3 still holds.

**Entry types**

| Type | available | reserved | owed | Posted when |
|---|---|---|---|---|
| `pickup_credit` | + gross | | | Pickup completes |
| `pickup_fee` | − min(fee, gross) | | | Same transaction as the credit (**D-3**) |
| `owed_offset` | − min(available, owed) | | − same | After any credit while owed > 0 (**D-4**) |
| `payout_reserve` | − amount | + amount | | Payout request created |
| `payout_release` | + amount | − amount | | Request cancelled |
| `payout_paid` | | − amount | | Operator marks it paid (**D-5**) |
| `payout_unpaid` | | + amount | | Admin reverses a mistaken Paid (**D-7**) |
| `adjustment` | ± value | | + remainder | Admin adjustment, with reason and reference (BAL-5) |

Capping the fee entry at the gross value means a pickup can only add to the balance or leave it unchanged (PRICE-8, PRICE-9), while the history still shows the fee as its own line. When a pickup's gross is below the fee, the history shows "+Rp 1.500 pickup value, −Rp 1.500 pickup fee" and a note that the fee was capped.

**Posting.** Every posting runs in one database transaction:

1. `SELECT … FROM ledger_accounts WHERE id = $1 FOR UPDATE` locks the account.
2. Insert the entries with a shared `txn_id`, computing each `bucket_balance_after`.
3. Update the cached `available`, `reserved` and `owed` columns. The check constraints reject anything that would go below zero.
4. Write the matching business record (pickup completion, payout status) and its event.

An adjustment against the depositor takes `available` down as far as zero and posts the rest to `owed`. While `owed` > 0, payout requests are refused (PAY-13), and every new credit is first used to reduce what is owed.

**Reconciliation (PRD 9).** A daily job checks, for every account, that each bucket equals the sum of its entries, and that `reserved` equals the sum of that account's payout requests in status Requested. Any difference raises an alert to the platform team and is never auto-corrected.

### 5.5 Payouts

```mermaid
stateDiagram-v2
  [*] --> Requested: depositor with PIN, or admin on behalf (D-8)
  Requested --> Paid: operator marks paid
  Requested --> Cancelled: depositor or operator
  Paid --> Received: depositor taps Diterima, or 7 days pass
  Paid --> Requested: admin reverses a mistaken Paid (D-7)
  Paid --> Disputed: depositor taps Tidak diterima
  Disputed --> Received: dispute rejected
  Disputed --> Requested: dispute upheld (D-7)
  Received --> [*]
  Cancelled --> [*]
```

- **Creation:** checks minimum, available balance, no open request, owed = 0, PIN verified within the request, and for depositors under 18, method = cash (PAY-14). Posts `payout_reserve`.
- **Paid, cash (PAY-8):** requires a slip photo and a ticked "Nama sudah dicek langsung" confirmation. Posts `payout_paid`.
- **Paid, transfer (PAY-9):** requires transfer date, reference and a ticked "Nama penerima sesuai" confirmation. Posts `payout_paid`.
- **Disputed** is shown as a label on a Paid request while its dispute is open; it is not a separate ledger state. The amount stays out of the balance.
- **Reversal (D-7):** an admin can return a Paid request to Requested, with a reason; this posts `payout_unpaid` and writes the audit log. The same path is used when a "not received" dispute is upheld, so the bank sampah pays again.
- **On behalf (D-8):** for a suspended depositor, an admin may create a cash request after the operator confirms an in-person check. This needs a permission the PRD table in 3.2 doesn't list yet.
- **Received source (D-10):** `received_source` records whether the depositor tapped Diterima or the 7-day timer did, so the "confirmed received" metric counts only real confirmations.
- **Alerts (PAY-11):** jobs alert the operator at 3 days and the platform admin at 7 days.

### 5.6 Routing a booking to a bank sampah (AREA-3)

```sql
SELECT id FROM bank_sampah
WHERE status = 'active' AND ST_Covers(service_area, :pin)
ORDER BY ST_Distance(hub, :pin)
```

The first bank sampah with an open window on the chosen date takes the booking. If the nearest has none, the windows offered come from the next one on the list. The chosen bank sampah and the address are copied onto the booking (AREA-4).

### 5.7 Handover

- The **Serah terima** button on the collector's phone is disabled until the action queue is empty (**D-15**). This ensures the server knows about every pickup the collector is carrying.
- Expected weight per category is the sum of `actual_hg` for the collector's pickups that are Completed, or that are Awaiting confirmation with a submitted weighing, and that aren't yet in a handover.
- The operator enters received weight per category. Variance is `received − expected` in kg and as a percentage of expected. Any category above 5% requires a note and appears in the variance report (HAND-4). Handover never posts to the ledger (HAND-5).
- Pickups cancelled after the weighing was submitted (OPS-5) appear in the handover as "returned to depositor" lines with zero expected weight, so the operator can see they were returned.

### 5.8 Scheduled jobs

| Job | Frequency | Requirement |
|---|---|---|
| Generate time windows from templates | Daily, 00:30 in each bank sampah's time zone | SLOT-2 |
| Unassigned alert 2 hours before window | Every 5 minutes | ASSIGN-3 |
| Cancel unassigned pickups at window end | Every 5 minutes | ASSIGN-4 |
| Collector never started: flag at window end | Every 5 minutes | PRD 7.2 |
| Confirmation reminders (24 hours, 6 days) and expiry (7 days) | Hourly | WEIGH-10 |
| Payout overdue alerts (3 and 7 days) and auto-Received (7 days) | Hourly | PAY-10, PAY-11 |
| Missing handover alert | Daily, at each bank sampah's end of day | HAND-6 |
| Ledger reconciliation | Daily | PRD 9 |
| Fraud flag scans | Hourly | ADM-6, D-13 |
| "Not present" booking block (3 in 30 days) | On each failure | PRD 7.2 |
| Photo retention purge (12 months) | Daily | PRD 6.5 |
| Unconsented minor accounts cleanup | Daily | D-2 |
| Notification dispatch and retries | Continuous | NOTIF |

## 6. Offline design

### 6.1 Collector

**What is cached.** When the collector opens the app online, it downloads today's and tomorrow's assigned pickups (COLL-1), the bank sampah's accepted categories and price list (including scheduled future prices), and the collector's last handover. These are stored in IndexedDB and refreshed every time the app is online and in the foreground, and at least every 15 minutes.

**The action queue.** Every change the collector makes is written first to an `outbox` store in IndexedDB, then sent:

| Field | Purpose |
|---|---|
| `action_id` | UUID created on the phone; the server's idempotency key |
| `seq` | Increasing number per device, so the server applies actions in order |
| `type` | `start`, `arrived`, `submit_weighing`, `enter_code`, `fail`, `photo_ref` |
| `pickup_id`, `base_version` | Which pickup and which version the collector saw |
| `client_time` | Device time of the action |
| `location` | Coordinates, or "unavailable" |
| `payload` | For example weights, prices used, photo client IDs, or the code |

The queue is sent to `POST /v1/sync` in batches of up to 50 actions, whenever the browser reports it is online, when the app comes to the foreground, and through the Background Sync API where available (Android Chrome). The server returns a result per action:

| Result | Meaning | What the phone does |
|---|---|---|
| `applied` | Done | Remove from queue, update cached pickup |
| `duplicate` | Already applied earlier | Remove from queue |
| `rejected: reassigned` | Pickup belongs to another collector now | Remove pickup from the list, tell the collector (PRD 7.2) |
| `rejected: cancelled` | Pickup was cancelled | Show cancellation; if waste was taken, show "Kembalikan sampah" |
| `rejected: invalid` | Failed a guard, for example a category no longer accepted | Show the problem on that pickup for the collector to fix |
| `code_invalid` / `code_locked` | Code check result | Show on the pickup, per 5.3 |

An action is removed from the queue only after the server's answer is received. A plain-text code waiting in the queue is deleted from the phone as soon as it has been checked.

**Photos.** The phone compresses each photo to about 300 KB (resize to 1280 px on the long side, JPEG quality reduced in steps until under the limit), stores it in IndexedDB, and uploads it separately through a presigned URL. A weighing only needs the photo to be captured on the phone; it can complete while the upload is still pending (PRD 7.4), and the server marks the photo as pending until it arrives.

**Keeping the queue safe (COLL-6).**
- On first login the app calls `navigator.storage.persist()` and shows a one-time explanation if the browser refuses.
- A sync pill is always visible at the top of the collector screens: "Tersinkron" (green), "3 menunggu sinkron" (amber), or "Offline · 3 menunggu" (grey).
- Logout and app updates are blocked while the queue isn't empty.

### 6.2 Depositor and operator

- The app shell loads offline (PWA-2). Depositors see their cached bookings, pickup codes and balances with "Offline · data terakhir 14.20"; booking, confirming and payout requests need a connection, and the buttons say so.
- The pickup code screen works fully offline once loaded.
- Operator mode caches the last pickup list and payout queue for reading only; every operator action needs a connection, because operators act on money and assignments.

## 7. API

### 7.1 Conventions

- Base path `/v1`, JSON, HTTPS only.
- Sessions: opaque random token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; the database stores only its hash. A custom `X-Requested-With` header is required on every write as CSRF protection.
- Every write takes an `Idempotency-Key` header.
- Errors: `{ "error": { "code": "WINDOW_FULL", "message_key": "booking.window_full", "details": {} } }`. The client maps `message_key` to Bahasa Indonesia text; raw codes are never shown (PRD 7.4).
- Every staff endpoint passes through one policy function, `authorize(actor, action, resource)`, that checks role and bank sampah. An automated test runs every staff endpoint as an operator of another bank sampah and expects a refusal (PRD 8.7).

### 7.2 Endpoints (main ones)

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/otp`, `POST /auth/otp/verify`, `POST /auth/pin/verify`, `POST /auth/pin`, `POST /auth/pin-reset`, `POST /auth/phone-change`, `POST /auth/logout`, `POST /auth/mode` |
| Depositor | `GET/PUT /me`, `GET/PUT /me/address`, `GET /coverage?lat&lng`, `GET /prices?bank`, `GET /windows?bank&date`, `POST /pickups`, `GET /pickups`, `GET /pickups/:id`, `POST /pickups/:id/cancel`, `POST /pickups/:id/confirm`, `POST /pickups/:id/reject`, `GET /balances`, `GET /balances/:bank/entries`, `PUT /payout-account`, `POST /payouts`, `POST /payouts/:id/cancel`, `POST /payouts/:id/received`, `POST /payouts/:id/not-received`, `POST /disputes`, `POST /interest` |
| Collector | `GET /collector/pickups`, `POST /sync`, `POST /photos/upload-url`, `GET /collector/summary`, `POST /handovers/start` |
| Operator | `GET /ops/pickups`, `POST /ops/pickups/assign` (bulk), `POST /ops/pickups/:id/cancel`, `POST /ops/handovers/:id/receive`, `GET /ops/payouts`, `POST /ops/payouts/:id/paid`, `POST /ops/payouts/:id/cancel`, `GET /ops/pin-resets`, `POST /ops/pin-resets/:id/approve`, `GET/POST /ops/collectors`, `GET/PUT /ops/settings`, `POST /ops/prices`, `POST /ops/closures`, `GET /ops/alerts`, `GET /ops/reports/*` (CSV export) |
| Admin | `/admin/bank-sampah`, `/admin/categories`, `/admin/users`, `/admin/disputes`, `/admin/adjustments`, `/admin/payouts/overdue`, `/admin/payouts/:id/reverse`, `/admin/payouts/on-behalf`, `/admin/fraud-flags`, `/admin/audit-log`, `/admin/interest/export` |

### 7.3 What each role receives

- **Collector pickup response:** pickup ID, status, version, window, address text, landmark, pin, categories with estimates, booking photos, note, depositor first name and a phone link. Never the code, its ciphertext or the depositor's balance. The depositor's details are returned only while the pickup is assigned to this collector and for 24 hours after it closes (PRD 3.2); after that the response holds only the pickup ID, status and weights.
- **Operator payout response:** full account number only on requests addressed to that operator's bank sampah, and only on the detail view; masked as `•••• 4821` in lists (PRD 6.5).
- **Depositor collector view:** collector's name, photo and bank sampah (BOOK-7).

## 8. Security and privacy

### 8.1 Login, PIN and devices

- **OTP (AUTH-1, AUTH-2):** 6 digits, stored hashed, 5-minute expiry, 5 attempts, resend after 60 seconds, at most 5 per hour per number; WhatsApp first, SMS on failure or on request.
- **PIN (AUTH-3, AUTH-4):** stored with Argon2id plus a server-side secret ("pepper") held outside the database, so a stolen database alone can't be brute-forced. Weak PINs (repeated digits, ascending and descending runs, and a short list of common PINs) are refused. Lockouts as in AUTH-4.
- **Collectors and operators in the PWA also set a PIN** at their first login (**D-11**), and it's required on new devices, as for depositors.
- **New devices:** each browser gets a device ID on first login. A device becomes trusted only after the PIN is entered on it. An untrusted device with a valid OTP gets no access (PRD 8.1).
- **PIN reset (AUTH-5):** with a zero total balance, OTP only. Otherwise the request appears in the operator mode of every bank sampah that holds a balance for the depositor; any one of those operators checks the depositor's name in person and approves it. The request expires after 7 days.
- **Phone change (AUTH-6):** needs the PIN and an OTP to the new number; the old number receives a WhatsApp notice.
- **Admins (AUTH-7):** email and password (at least 12 characters), plus TOTP. Web admin sessions last 12 hours; PWA sessions 30 days of inactivity (AUTH-8).
- **Suspension (AUTH-12):** revokes all sessions immediately.

### 8.2 Minors and consent (D-2)

The PRD only informs the guardian. Indonesia's Personal Data Protection Law (UU 27/2022, Article 25) requires that processing a child's personal data has the consent of the child's parent or guardian, and the implementing regulation reportedly treats consent that is bundled with acceptance of the terms as ambiguous. This design builds for verified, separate consent and leaves the final rules to the legal review in PRD open question 1.

- Registration shows two separate checkboxes: one for the terms of use, one for consent to processing personal data under the privacy notice. Each is recorded in `consents` with the document version.
- For a depositor under 18, the account is created as `pending_guardian_consent`. The guardian receives a WhatsApp message with a link, verifies their own number with an OTP, and gives consent; the time and number are kept as evidence.
- Until the guardian consents, the depositor can see prices and their own profile but can't book. If no consent arrives within 7 days, the account and its data are deleted.
- Guardians are informed by WhatsApp of payouts marked paid (PAY-14), and can withdraw consent through support.

### 8.3 Data protection

- **Encrypted at rest with KMS-wrapped keys:** payout account numbers, payout account snapshots, pickup codes, admin TOTP secrets.
- **Masked in lists and logs:** phone numbers (`0812••••4821`) and account numbers.
- **Analytics events and error reports** never contain names, phone numbers, addresses or account details. Error tracking scrubs request bodies.
- **Audit log (ADM-5):** every staff action that changes prices, fees, balances, payouts, users or settings writes `before` and `after` values; the app's database role can't update or delete audit rows.
- **Account deletion (AUTH-11):** refused while any bucket is non-zero, unless the depositor explicitly forfeits the balance (PRD 7.3). On deletion, name, phone, address, guardian and payout account details are replaced with placeholders; ledger, pickup and payout records stay for the retention period.
- **Rate limits** on OTP, PIN, login, payout requests and code entry, kept per phone number, per device and per IP address.

### 8.4 Fraud flags (ADM-6, D-13)

| Flag | Rule |
|---|---|
| Shared identity | A collector's phone number or device ID also used by a depositor account at the same bank sampah |
| Self-confirmation | Depositor confirmed from a device ID that has also been used by the collector of that pickup |
| Rejected offline codes | More than 2 rejected offline codes for one collector in 30 days |
| Expired after collection (new, D-13) | One collector with 3 or more Expired pickups in 30 days, since expired pickups mean waste was taken without credit |
| Price mismatch (new) | Repeated weighings where the collector's phone used prices higher than the server's (5.2) |

## 9. Notifications

- Every notification is written to `notifications_outbox` in the same transaction as the event that caused it, then sent by a worker. Sending never blocks the user's action.
- **Channel rule (NOTIF-2):** Web Push if the user has a push subscription; WhatsApp when there's no subscription and the event is one of: arrived, awaiting confirmation, cancelled, expired, payout marked paid. Security messages (OTP, PIN reset, phone change) always go by WhatsApp or SMS.
- **Target:** a push is sent within 1 minute of the status change (PRD 8.8). The worker polls the outbox every few seconds, and a failed send is retried with backoff up to 1 hour.
- **WhatsApp templates to get approved before launch:** OTP; collector arrived; weighing ready to confirm; confirmation reminder; pickup cancelled; pickup expired; price drop on your booking; payout marked paid; payout marked paid (guardian); guardian consent request; PIN reset requested; phone number changed.
- On iOS, push works only after the app is added to the home screen, so the iOS install prompt explains this.

## 10. UX design

### 10.1 Principles

1. **One main action per screen**, as a full-width button at the bottom within thumb reach.
2. **Always show status and what happens next**, in words, for example "Petugas dalam perjalanan. Siapkan sampah yang sudah dipilah."
3. **Money is always itemised**: weight × price = subtotal, then gross, fee and net, the same layout on the collector's and the depositor's screen.
4. **Works on a 360 px wide screen** at the default font size, with no horizontal scrolling (PRD 8.7).
5. **Never color alone**: every status chip has an icon and a label.
6. **Forgiving input**: weights accept both "2,5" and "2.5"; phone numbers accept 08…, 62… and +62….

### 10.2 Modes and navigation

After login, a person with both a depositor and a staff account picks a mode on a simple screen ("Masuk sebagai: Penyetor / Petugas"). The mode can be changed later from the account tab.

| Mode | Bottom tabs | Notes |
|---|---|---|
| Depositor | Beranda · Setor · Saldo · Riwayat · Akun | "Setor" opens the booking flow |
| Collector | Hari ini · Ringkasan · Serah terima · Akun | Sync pill fixed at the top |
| Operator | Penjemputan · Serah terima · Pencairan · Peringatan · Lainnya | Badge counts on Penjemputan (unassigned), Pencairan (open requests) and Peringatan |
| Web admin | Left sidebar: Dashboard, Penjemputan, Pencairan, Laporan, Pengaturan (operators); plus Bank Sampah, Kategori, Pengguna, Sengketa, Fraud, Audit (platform admins) | Desktop layout from 1024 px; usable on a tablet |

### 10.3 Visual system

- **Typography:** the device's system font (no web font download), body 16 px, small text 14 px minimum, headings 20 and 24 px, line height 1.5. Rupiah amounts and pickup codes use tabular figures.
- **Spacing:** 4 px grid; 16 px page padding; touch targets at least 44 × 44 px, main buttons 52 px tall.
- **Color tokens** (all text and background pairs meet WCAG AA):

| Token | Use |
|---|---|
| `brand` (deep green) | Main buttons, active tab, links |
| `surface` / `surface-muted` | Page and card backgrounds |
| `text` / `text-muted` | Body and secondary text |
| `info` (blue) | In-progress statuses |
| `warning` (amber) | Waiting on someone, pending sync, Rp 0 net warning |
| `danger` (red) | Failed, cancelled, rejected, destructive buttons |
| `success` (green) | Completed, paid, received |

- **Icons:** one small inline SVG set, every icon paired with a text label.
- **Components:** status chip, money breakdown table, step header ("Langkah 2 dari 3"), bottom action bar, banner (offline, warning, error), list card, numeric keypad sheet for weights, photo capture tile, confirmation sheet with PIN pad.
- **Dark mode** is out of scope for release 1.

### 10.4 Status vocabulary

The same Bahasa label is used for a status everywhere it appears.

| Pickup status | Label | Chip | Depositor sees |
|---|---|---|---|
| Requested | Diminta | info | "Menunggu petugas ditugaskan" |
| Assigned | Petugas ditugaskan | info | Collector's name, photo and bank sampah |
| En route | Dalam perjalanan | info | "Petugas menuju lokasi Anda" |
| Arrived | Petugas tiba | info | "Petugas sudah tiba" |
| Awaiting confirmation | Menunggu konfirmasi | warning | Itemised result with Konfirmasi / Tolak |
| Awaiting verification (collector's phone only) | Menunggu verifikasi | warning | — |
| Completed | Selesai | success | Receipt with the credit amount |
| Cancelled | Dibatalkan | danger | Reason and a "Pesan lagi" button |
| Failed | Gagal | danger | Reason |
| Expired | Kedaluwarsa | danger | "Tidak dikonfirmasi dalam 7 hari" |
| Running late (shown while still active) | Terlambat | warning | "Petugas sedikit terlambat" |

| Payout status | Label |
|---|---|
| Requested | Diajukan |
| Paid | Dibayar |
| Paid with an open dispute | Dalam sengketa |
| Received | Diterima |
| Cancelled | Dibatalkan |

### 10.5 Key screens

**Depositor home**

```
┌──────────────────────────────┐
│ Halo, Sari                   │
│ ┌──────────────────────────┐ │
│ │ Saldo  Rp 47.250         │ │
│ │ Bank Sampah Melati RW 05 │ │
│ └──────────────────────────┘ │
│ Penjemputan berikutnya       │
│ ┌──────────────────────────┐ │
│ │ ● Petugas ditugaskan     │ │
│ │ Sab, 14 Nov · 08.00–10.00│ │
│ │ Budi · Melati RW 05      │ │
│ │ Kode: 4 8 2 1            │ │
│ └──────────────────────────┘ │
│ Harga hari ini        Lihat ›│
│ PET  Rp 3.000/kg · Kardus …  │
│ [      Setor Sampah       ]  │
├──────────────────────────────┤
│ Beranda Setor Saldo Riwayat Akun │
└──────────────────────────────┘
```

**Booking: three steps.** (1) *Sampah:* tap category tiles, then enter an estimated weight for each with a +/− stepper of 0,5 kg. A sticky footer shows the estimated gross, the pickup fee, and "Perkiraan diterima Rp …", labelled "Perkiraan, harga final saat ditimbang". The Lanjut button stays disabled below the minimum weight, with the minimum shown above it. (2) *Jadwal:* a row of 8 day chips (today plus 7 days), then window cards showing "Penuh" or "Tutup" when unavailable. (3) *Tinjau:* summary, up to 3 photos, a note (200 characters), and the Pesan button.

**Pickup code card.** The 4 digits are very large, with the text "Sebutkan kode ini ke petugas hanya setelah Anda setuju dengan hasil timbangan". This works offline.

**Depositor confirmation**

```
┌──────────────────────────────┐
│ Hasil timbangan              │
│ PET      2,5 kg × 3.000  7.500│
│ Kardus   1,3 kg × 1.250  1.625│
│ ──────────────────────────── │
│ Total                  9.125 │
│ Biaya jemput          −2.000 │
│ Diterima          Rp 7.125   │
│ [foto timbangan ▸]           │
│ [ Tolak ]   [  Konfirmasi  ] │
└──────────────────────────────┘
```

If the net is Rp 0, an amber banner above the buttons says "Nilai sampah lebih kecil dari biaya jemput. Saldo Anda tidak bertambah." (PRICE-9). Tolak opens a sheet with reason choices and a text field.

**Saldo and payout.** Saldo shows one card per bank sampah with available, reserved ("Sedang diproses") and, if any, owed amounts, then the transaction history with running balance. "Minta Pencairan" opens: method (only the methods that bank sampah offers; only cash for depositors under 18), payout account (prefilled if saved), amount with a "Semua" shortcut, the bank sampah's payout note, then the PIN pad.

**Collector: today**

```
┌──────────────────────────────┐
│ ◐ 3 menunggu sinkron         │
│ Hari ini · 6 penjemputan     │
│ 08.00–10.00                  │
│ ┌──────────────────────────┐ │
│ │ ● Petugas tiba           │ │
│ │ Jl. Mawar 12 · dekat masjid│
│ │ PET, Kardus · ±6 kg      │ │
│ └──────────────────────────┘ │
│ ┌──────────────────────────┐ │
│ │ ● Petugas ditugaskan     │ │
│ │ Gg. Kenanga 3            │ │
│ └──────────────────────────┘ │
├──────────────────────────────┤
│ Hari ini Ringkasan Serah terima Akun │
└──────────────────────────────┘
```

**Collector: pickup detail.** Address, landmark, buttons "Buka peta" and "WhatsApp" (COLL-3), then one large action button that changes with the status: Mulai → Tiba → Timbang. "Laporkan gagal" is a secondary text button; "Tidak ada di tempat" shows a 10-minute countdown after Arrived.

**Collector: weighing.** One row per category with a large weight field that opens a numeric keypad sheet (digits, comma, delete). "+ Kategori" adds an accepted category. A photo tile is required: "Foto angka timbangan". The sticky footer repeats the money breakdown exactly as the depositor will see it, with the Rp 0 banner when needed. "Kirim hasil timbangan" submits. The next screen offers two paths: "Penyetor konfirmasi di HP-nya" (waits and updates live when online) or "Masukkan kode penyetor" (4-digit keypad).

**Operator: pickup list.** Filter chips for status with counts (Belum ditugaskan, Ditugaskan, Berjalan, Menunggu, Masalah), date and window selectors, and a multi-select mode for bulk assignment ("Tugaskan 5 ke…"). Late pickups show a "Terlambat" chip.

**Operator: cash payout**

```
┌──────────────────────────────┐
│ Pencairan tunai              │
│ Sari Wulandari     Rp 45.000 │
│ Diajukan Kam, 12 Nov 19.04   │
│ ☐ Nama sudah dicek langsung  │
│ [ 📷 Foto slip bertanda tangan ]│
│ [       Tandai dibayar      ] │
└──────────────────────────────┘
```

The button stays disabled until the box is ticked and the photo is taken (PAY-8). Transfers show the masked account, a "Salin nomor rekening" button, and fields for date and reference, plus a "Nama penerima sesuai" box (PAY-9).

**Operator: handover.** Per-category rows of expected and received kg; the variance appears as each value is typed, turning amber above 5% and requiring a note before "Simpan".

**Web admin.** Data tables with filters and CSV export, a map editor for service areas, and detail pages for users, pickups (full timeline with locations and photos), payout requests and disputes. Destructive or money-changing actions (adjustment, payout reversal, suspension) use a confirmation dialog that requires a reason.

### 10.6 Copy and formatting

- Rupiah: "Rp 7.125" (dot as thousands separator, no decimals).
- Weight: "2,5 kg" (comma as decimal separator).
- Dates and times: "Sab, 14 Nov · 08.00–10.00 WIB"; the time zone label is shown only when the bank sampah is outside WIB or the user's device is in a different zone.
- Error messages say what happened and what to do: "Jadwal ini baru saja penuh. Pilih jadwal lain — isian Anda tidak hilang."
- All strings live in one message catalogue keyed by ID (PWA-3).

### 10.7 Empty, offline and error states

| State | Treatment |
|---|---|
| Outside every service area | Illustration, "Belum tersedia di wilayah Anda", button "Kabari saya" (AREA-5) |
| No bookings yet | Short how-it-works with 3 steps and the "Setor Sampah" button |
| Offline | Grey banner "Offline · data terakhir 14.20"; actions that need a connection are disabled with a reason |
| Camera denied | Full-screen explanation with steps to allow the camera in Chrome (PRD 7.4) |
| Session expired | Log in again and return to the same screen with input kept |
| Server error | "Terjadi kendala. Coba lagi." with a retry button |

### 10.8 Performance on low-end phones

- First-load budget: under 300 KB compressed for the depositor landing and login routes, including the app shell. Maps, the camera module, the web admin and the operator mode are separate chunks loaded on demand.
- No web fonts, inline SVG icons only, images lazy-loaded.
- Lists are paginated at 20 items; the collector's list is local and instant.

## 11. Analytics and metrics

Every event in ANL-1 is written to `analytics_events` in the same transaction as the change it describes. Metrics in PRD 2.2 are computed from those events alone:

| Metric | Computation |
|---|---|
| Pickup completion rate | `pickup.completed` ÷ `pickup.booked`, by booking month |
| Arrived within window | `pickup.arrived` events whose time is within the window's start and end ÷ all `pickup.arrived` |
| Second pickup within 30 days | Depositors whose second `pickup.completed` is within 30 days of their first |
| Paid within 3 days | `payout.paid` within 72 hours of `payout.requested` ÷ `payout.paid` |
| Confirmed received | `payout.received` with `source = depositor` ÷ `payout.paid` (**D-10**) |
| Handover variance | per collector per day: sum of abs(variance) ÷ sum of expected, from `handover.recorded` |
| Disputed pickups | `dispute.opened` on pickups ÷ `pickup.completed` |

## 12. Testing

- **Acceptance criteria as tests.** Every Given/When/Then in PRD section 8 becomes an automated API test, named by section (for example `8.4-offline-code-rejected`).
- **Ledger property tests.** Random sequences of credits, reservations, releases, payouts, reversals and adjustments, checking after each step that buckets equal the sum of entries and never go below zero.
- **Sync tests.** Replays of collector queues with duplicates, out-of-order delivery, reassignment, cancellation and clock skew.
- **Tenant isolation tests.** Every staff endpoint called as an operator of a different bank sampah.
- **Response contract tests.** Collector and operator responses never contain `code` or `code_ciphertext`.
- **Device tests.** A low-end Android phone (2 GB RAM) on throttled 3G and 4G, Chrome and an installed PWA; an iPhone on iOS 16.4.

## 13. Decisions that change or clarify the PRD

These are proposed for PRD v0.3.

| ID | Decision | PRD sections affected | Why |
|---|---|---|---|
| D-1 | Pickup codes are encrypted at rest, not hashed; only the depositor's own session receives them | BOOK-6, 6.5, 9 | A hash can't be shown back to the depositor; a 4-digit hash gives little protection anyway |
| D-2 | Guardian gives verified consent before a minor can book; terms and data-processing consent are separate; pending legal review | 4.1, AUTH-10, 6.5 | UU PDP Article 25 requires guardian consent; bundled consent may count as ambiguous |
| D-3 | The pickup fee ledger entry is capped at the gross value | BAL-2, PRICE-8 | Keeps "a pickup never reduces a balance" true |
| D-4 | A separate "owed" bucket holds what a depositor owes after a dispute; new credits reduce it first | BAL-2, BAL-3, PAY-13, 7.3 | Avoids negative balances; clears debt without manual work |
| D-5 | New ledger entry type `payout_paid` | BAL-2 | Needed so reserved amounts match open requests (PRD 9) |
| D-6 | First rejection returns the pickup to Arrived with attempt 2 | 6.2, WEIGH-9 | The PRD diagram has no state for re-weighing |
| D-7 | An admin can return a Paid request to Requested; also used when a "not received" dispute is upheld | 6.3, 7.3 | The status model had no path for this |
| D-8 | New admin permission: create a cash payout request on behalf of a suspended depositor | 3.2, 7.3 | Described in 7.3 but missing from the permissions table |
| D-9 | 3 wrong codes per pickup in total, online and offline combined; online entry allowed after a rejected offline code | WEIGH-6, WEIGH-8 | The PRD doesn't say what happens next |
| D-10 | Record whether Received came from the depositor or the 7-day timer; the metric uses depositor confirmations only | ANL-1, 2.2 | Auto-Received would inflate the metric |
| D-11 | Collectors and operators set a PIN at first PWA login | AUTH-1, AUTH-3, AUTH-9 | The PRD doesn't say whether collectors have a PIN |
| D-12 | If an operator cancel and an offline code race, whichever reaches the server first wins; a late code is recorded and flagged to the operator | OPS-5, WEIGH-7 | Undefined race |
| D-13 | New fraud flag for collectors with repeated Expired pickups | ADM-6 | Expired pickups leave collected waste uncredited |
| D-14 | Price at offline submission uses the device time within limits; if the server's figures are lower than what the depositor saw, the code can't complete the pickup | PRICE-4, WEIGH-5 | The collector's cached prices can be out of date |
| D-15 | Handover is allowed only with an empty sync queue | HAND-1, 4.6 | The server must know every pickup in the load |
| D-16 | Add "guardian informed or consenting by WhatsApp at registration" to the assumptions list | 10.1 | Marked [Assumption] in 4.1 but not listed |
| D-17 | "Awaiting verification" is shown on the collector's phone between offline code entry and sync; the server checks the code in the same sync batch | WEIGH-7, 6.2 | The server can't know about an offline code before it syncs |

## 14. Open items

From PRD 10.2, still open and affecting the design:

1. **Legal review:** ledger model versus e-money rules, liability terms, minors' consent (D-2), and whether data must be stored in Indonesia.
2. **Platform revenue:** taking a share of the pickup fee would need settlement between the platform and bank sampah, which the PRD currently excludes.
3. **Launch area:** sets time zones, default capacities and the map tile provider's coverage.
4. **Scale trust:** if scale IDs are recorded, add `scale_id` to `pickups` and a scales table per bank sampah.
5. **Support channel:** decides where "hubungi dukungan" links go on the suspension and error screens.
6. **Collectors' safety:** sharing a collector's live location with the operator would need a new consent and a location stream not designed here.

New in this design:

7. **WhatsApp BSP and SMS gateway choice**, including the cost per message for the budget.
8. **Map tiles and geocoding provider**, with Indonesian address coverage and a price that suits a pilot.
9. **Cloud provider** for the Jakarta region.
