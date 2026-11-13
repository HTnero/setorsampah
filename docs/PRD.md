# SetorSampah: Product Requirements Document

| | |
|---|---|
| **Status** | Draft v0.2, revised after product review |
| **Date** | 13 November 2026 |
| **Release covered** | First release (MVP) |
| **Platforms** | Mobile web app (PWA) with depositor, collector and operator modes; web admin for setup, reports and platform admins |

## 1. Overview

### 1.1 Problem

Households that sort recyclables have no convenient way to hand them over for a fair, transparent price. Taking waste to a bank sampah (waste bank) costs time and transport, informal collectors pay inconsistent prices, and paper passbooks make balances hard to trust. Bank sampah, many of them run by RT/RW or PKK volunteers, struggle to secure steady supply and to keep accurate records of weights, balances and payouts.

### 1.2 Product summary

SetorSampah lets a household request a pickup of sorted recyclable waste. A collector from a nearby bank sampah arrives in the chosen time window, weighs each category in front of the depositor, and the value, minus the bank sampah's pickup fee, is recorded in the depositor's balance with that bank sampah. When the depositor asks to be paid, the bank sampah pays them in cash or by transfer outside the app and records the payment in SetorSampah.

SetorSampah is a **ledger and operations tool**. It never holds or moves money.

### 1.3 Decisions

| Topic | Decision |
|---|---|
| Service model | Pickup on request only |
| Roles | Depositor, collector, bank sampah operator, platform admin |
| Reward | Rupiah balance with each bank sampah, paid out by that bank sampah |
| Money custody | The bank sampah holds and pays out the money outside the app; the app records requests and payments |
| Pickup economics | A flat pickup fee per pickup, set by each bank sampah, deducted from the pickup's value |
| Price applied | The price in effect at weighing; the booking shows an estimate |
| Offline confirmation | The pickup code is checked by the server, never on the collector's phone; credit only after it passes |
| Operator confirm-on-behalf | Not allowed |
| Operator device | Phone first: daily operator work happens in the PWA; setup and reports may use a desktop |
| Account safety | 6-digit PIN plus an in-person name check by the operator at payout; minors allowed with a guardian recorded |
| Platforms | One PWA plus a web admin |

Items marked **[Assumption]** are proposed defaults that were not confirmed. They are collected in section 10.

## 2. Goals and non-goals

### 2.1 Goals

1. A depositor can book a pickup in under two minutes, without installing anything from an app store.
2. Every deposit is weighed, priced and confirmed transparently, so that both sides agree on the amount before it is credited.
3. Depositors can see what their bank sampah owes them and get paid, with a clear status at every step.
4. Collectors can complete their day's pickups from a low-end Android phone on a patchy connection.
5. Operators can run assignment, handover and payouts for their bank sampah from a phone, without paper or spreadsheets.
6. Platform admins have a complete, auditable record of every weight, credit and payout.

### 2.2 Success metrics

Targets are proposals to validate during the pilot. **[Assumption]**

| Metric | Target at 3 months after launch |
|---|---|
| Pickup completion rate (completed ÷ booked) | ≥ 85% |
| Collector arrives within the booked window (Arrived tapped inside the window) | ≥ 90% |
| Depositors with a second pickup within 30 days | ≥ 40% |
| Payout requests marked paid within 3 days | ≥ 90% |
| Payouts confirmed received by the depositor | ≥ 98% of those marked paid |
| Weight variance between pickups and hub intake | ≤ 5% per collector per day |
| Disputed pickups | ≤ 2% of completed pickups |

Each metric must be computable from the events in ANL-1.

### 2.3 Non-goals for the first release

- Holding, transferring or disbursing money. No e-wallet or bank integration, no payout provider.
- Drop-off deposits at a bank sampah counter.
- Business, office or housing-estate (B2B) contracts and invoicing.
- Points, vouchers, gamification, referral rewards.
- Native Android or iOS apps.
- Organic, residual, hazardous, medical or electronic waste.
- Downstream sales from bank sampah to recyclers or pengepul.
- Automated route optimisation. Collectors see an ordered list and open their own maps app.
- In-app chat or calling. Contact happens through a WhatsApp or phone link.
- Rescheduling a booking. Depositors cancel and rebook.
- Identity document (KTP) verification.
- Financial settlement between the platform and bank sampah.

## 3. Users and roles

### 3.1 Role descriptions

| Role | Who they are | Primary device | What they need |
|---|---|---|---|
| **Depositor** | Household member who sorts recyclables; may be a student under 18 | Own or shared smartphone, PWA | Book a pickup, see a fair price, get paid |
| **Collector** | Field staff or volunteer of one bank sampah, on motorbike or cart | Low-end Android, PWA | Know where to go, record weights fast, work offline |
| **Operator** | Person who runs one bank sampah, often a community volunteer | Smartphone (PWA operator mode); occasionally a laptop | Assign pickups, receive loads, pay out depositors, set prices |
| **Platform admin** | SetorSampah central team | Laptop, web admin | Onboard bank sampah, resolve disputes, monitor payouts, audit |

### 3.2 Permissions

| Capability | Depositor | Collector | Operator | Admin |
|---|:-:|:-:|:-:|:-:|
| Book, view, cancel own pickups | ✓ | | | |
| View own balances, request payout | ✓ | | | |
| Confirm a payout was received | ✓ | | | |
| View and act on assigned pickups | | ✓ | | |
| Record weights | | ✓ | | |
| Assign or reassign pickups | | | ✓ own bank | ✓ |
| Cancel a pickup | | | ✓ own bank | ✓ |
| Set prices, pickup fee, slots, service area | | | ✓ own bank | ✓ |
| Manage collectors | | | ✓ own bank | ✓ |
| Record hub handover | | | ✓ own bank | |
| Mark payout requests paid or cancelled | | | ✓ own bank | |
| Reset a depositor's PIN after an in-person check | | | ✓ own bank | ✓ |
| Create and suspend bank sampah | | | | ✓ |
| Manage waste category catalogue | | | | ✓ |
| Resolve disputes, adjust balances | | | | ✓ |
| View audit log | | | | ✓ |

Rules:

- An operator and a collector each belong to exactly one bank sampah. Nobody can confirm a weighing on a depositor's behalf.
- A person may hold a depositor account and a staff account on the same phone number; the PWA asks which mode to enter after login.
- Operators see a depositor's payout account details only on payout requests addressed to their bank sampah.
- Collectors see a depositor's name, address, phone link and booking only while the pickup is assigned to them and for 24 hours afterwards.
- Depositors see the assigned collector's name, photo and bank sampah.

## 4. User flows

### 4.1 Depositor: first visit and registration

1. Opens the SetorSampah link and sees the service explanation, prices and pickup fee for their area.
2. Enters phone number, receives a 6-digit OTP, verifies.
3. Enters name and date of birth, accepts the terms and privacy notice.
   - Under 18: must also enter a guardian's name and phone number. **[Assumption]** The guardian is informed by WhatsApp.
4. Sets a 6-digit PIN.
5. Adds the pickup address: map pin, written address, landmark note.
6. System checks the pin against service areas.
   - Covered: goes to home screen.
   - Not covered: sees a "not yet in your area" message and can register interest.
7. Prompted to add the app to the home screen and allow notifications.

### 4.2 Depositor: book a pickup

1. Taps **Setor Sampah**.
2. Selects waste categories and enters an estimated weight for each. Sees today's price per kg, the pickup fee, and an estimated net amount, labelled as an estimate.
3. Picks a date (today up to 7 days ahead) and an available time window.
4. Optionally adds up to 3 photos and a note for the collector.
5. Reviews and confirms. Sees the booking with status **Requested** and a 4-digit pickup code.
6. Is notified when a collector is assigned (with name and photo), on the way, and arrived.

### 4.3 Collector: fulfil a pickup

1. Logs in, sees today's pickups ordered by time window.
2. Opens a pickup, taps **Start**, opens navigation in a maps app.
3. Taps **Arrived** at the address.
4. Weighs each category, enters actual weights, photographs the scale reading. Any disagreement about weights is settled on the spot by re-weighing before submitting.
5. Shows the depositor the itemised total, pickup fee and net amount, and taps **Submit**.
6. The collector takes the waste once the weighing is submitted.
7. Confirmation happens in one of two ways:
   - **Depositor's device, online:** the depositor taps Confirm. The pickup becomes **Completed** and the net amount is credited immediately.
   - **Pickup code:** the depositor tells the collector the code, the collector enters it. If the collector is online, the server checks it straight away. If offline, the code is saved and checked by the server on sync; the pickup shows **Awaiting verification** until then and nothing is credited.

### 4.4 Depositor: confirm or reject the weighing

1. Receives the itemised result: category, weight, price per kg, subtotal, gross total, pickup fee, net amount.
2. Taps **Confirm** to complete, or **Reject** with a reason.
3. On reject, the collector may re-weigh and resubmit once. A second rejection cancels the pickup, nothing is credited, and the collector returns the waste.
4. If the depositor does nothing, the pickup waits in **Awaiting confirmation**. Reminders go out after 24 hours and after 6 days. After 7 days the pickup **Expires** with no credit.

### 4.5 Depositor: request a payout

1. Opens **Saldo**, sees a balance for each bank sampah they have deposited with, and transaction history.
2. Taps **Minta Pencairan** on a balance, picks a payout method the bank sampah offers: cash at the hub, or transfer to an e-wallet or bank account (the depositor enters the account details and holder name).
3. Enters an amount, reads the bank sampah's payout note (for example, its transfer fee policy), and confirms with the PIN.
4. The amount is reserved from the balance and the request shows **Requested**.
5. The bank sampah pays (see 4.7). The request shows **Paid** with the method and date.
6. The depositor taps **Received**, or **Not received**, which opens a dispute.

### 4.6 Collector and operator: end-of-shift handover

1. Collector returns to the hub and taps **Handover**. The app lists the completed and awaiting-verification pickups since the last handover, with totals per category.
2. Operator weighs the load per category and enters the received weights in operator mode on their phone.
3. System shows variance per category. Both sides confirm.
4. Variance above threshold requires an operator note and is reported.

### 4.7 Operator: daily operations (phone)

1. Reviews the pickup list: unassigned, assigned, in progress, awaiting confirmation or verification, problem.
2. Assigns or reassigns pickups to collectors.
3. Records handovers.
4. Works the payout queue:
   - **Cash:** the depositor comes to the hub and shows their payout request; the operator checks the depositor's name in person, hands over the cash, photographs the signed payout slip, and marks the request paid.
   - **Transfer:** the operator makes the transfer from their own banking or e-wallet app, checks that the recipient name shown by that app matches the holder name on the request, and marks it paid with the transfer reference.
5. Occasionally, on phone or desktop: updates prices, fee, time windows and capacity, and reviews reports.

### 4.8 Platform admin: onboarding and oversight

1. Creates a bank sampah, draws its service area, creates its first operator.
2. Maintains the waste category catalogue.
3. Monitors overdue payout requests and each bank sampah's outstanding balances.
4. Resolves disputes and posts balance adjustments with a reason.
5. Reviews fraud flags.

## 5. Functional requirements

Priority: **P0** is required for launch, **P1** should follow soon after.

### 5.1 Authentication and accounts

| ID | Requirement | Priority |
|---|---|---|
| AUTH-1 | Depositors and collectors register and log in with phone number and a 6-digit OTP delivered by WhatsApp, with SMS fallback. Logging in on a new device also requires the PIN. | P0 |
| AUTH-2 | An OTP expires after 5 minutes, allows 5 attempts, and can be resent after 60 seconds, at most 5 times per hour per number. | P0 |
| AUTH-3 | Every depositor sets a 6-digit PIN at registration. The PIN is required to log in on a new device and to request a payout. Sequences such as 123456 and 111111 are rejected. | P0 |
| AUTH-4 | 5 wrong PIN entries lock PIN use for 30 minutes; 10 within 24 hours lock it until reset. | P0 |
| AUTH-5 | **PIN reset.** If the depositor's total balance is zero, reset needs only an OTP. If it is above zero, reset needs an OTP plus an operator of a bank sampah holding that balance checking the depositor's name in person and approving the reset in operator mode. This protects balances when a carrier recycles a phone number. | P0 |
| AUTH-6 | A logged-in depositor can change their phone number by entering the PIN and verifying the new number with an OTP. | P0 |
| AUTH-7 | Operators and admins can log in to the web admin with email and password; operators can also log in to the PWA with phone, OTP and PIN. Admins must also pass a second factor (authenticator app). | P0 |
| AUTH-8 | PWA sessions last 30 days of inactivity; web admin sessions last 12 hours. | P0 |
| AUTH-9 | Collector accounts are created only by an operator or admin, and require a profile photo. Depositors self-register. | P0 |
| AUTH-10 | Registration records date of birth and acceptance of the terms and privacy notice. Depositors under 18 must record a guardian's name and phone number. | P0 |
| AUTH-11 | A depositor can edit their name and pickup address and request account deletion. | P0 |
| AUTH-12 | Suspended users cannot log in and see a message directing them to support. | P0 |
| AUTH-13 | One depositor account per phone number. Households that share a phone share an account. | P0 |

### 5.2 Service area and addresses

| ID | Requirement | Priority |
|---|---|---|
| AREA-1 | Each bank sampah has one service area defined as a polygon on a map. | P0 |
| AREA-2 | A depositor has one pickup address: a map pin plus free-text address and landmark note. The pin decides coverage. Up to 5 saved addresses is P1. | P0 |
| AREA-3 | If areas overlap, the pickup is routed to the bank sampah whose hub is nearest to the pin. If that bank sampah has no open window on the chosen date, windows from the next-nearest covering bank sampah are offered. | P0 |
| AREA-4 | Changing the address does not affect open bookings, which keep their address snapshot and bank sampah. | P0 |
| AREA-5 | Users outside every area can register interest; admins can export that list by kelurahan. | P1 |

### 5.3 Waste catalogue, pricing and pickup fee

| ID | Requirement | Priority |
|---|---|---|
| PRICE-1 | Admins maintain a global catalogue of categories (for example PET bottles, cardboard, mixed paper, aluminium cans, glass, HDPE) with name, icon, sorting guidance and unit (kg). | P0 |
| PRICE-2 | Each operator sets a buy price per kg for each category their bank sampah accepts, and can disable a category. | P0 |
| PRICE-3 | A price change takes effect at a chosen date and time, never retroactively. Price history is kept. | P0 |
| PRICE-4 | The price applied to a pickup is the price in effect when the collector submits the weighing. It is stored on each pickup item. Prices shown at booking are labelled as estimates. | P0 |
| PRICE-5 | Depositors see the current price list for their address before and during booking. | P0 |
| PRICE-6 | If the price of a category on an open booking falls by more than 10% before the pickup **[Assumption]**, the depositor is notified with the new price and can cancel. | P0 |
| PRICE-7 | Each bank sampah sets a flat pickup fee in rupiah (Rp 0 allowed). The fee in effect when the booking is created is stored on the booking, so the fee the depositor agreed to never changes. | P0 |
| PRICE-8 | Net credit = gross total − pickup fee, floored at Rp 0. A balance is never reduced by a pickup. | P0 |
| PRICE-9 | If the gross total is below the pickup fee, the collector's submit screen and the depositor's confirmation screen both show a warning that the net credit will be Rp 0. The depositor may reject instead. | P0 |
| PRICE-10 | Admins may set a minimum and maximum allowed price per category and a maximum pickup fee; values outside these limits are rejected. | P1 |

### 5.4 Time windows

| ID | Requirement | Priority |
|---|---|---|
| SLOT-1 | Each bank sampah sets a weekly template: the days it operates, its 2-hour windows, and the capacity of each window. | P0 |
| SLOT-2 | Windows are generated from the template 7 days ahead. | P0 |
| SLOT-3 | Operators can close a date or a single window (holiday, rain, no collectors). Bookings in a closed window are cancelled and depositors are notified and invited to rebook. | P0 |
| SLOT-4 | Operators can change capacity for a single window. Reducing it below current bookings does not cancel existing bookings. | P0 |

### 5.5 Pickup booking

| ID | Requirement | Priority |
|---|---|---|
| BOOK-1 | A booking contains address, at least one category with estimated weight, date, time window, optional photos (up to 3) and note (up to 200 characters). | P0 |
| BOOK-2 | Total estimated weight must be at least the bank sampah's minimum, default 3 kg, configurable. **[Assumption]** | P0 |
| BOOK-3 | Full windows are shown as unavailable. Same-day windows close for booking 2 hours before they start. | P0 |
| BOOK-4 | A depositor may have at most 2 open pickups at once. | P0 |
| BOOK-5 | The depositor can cancel a booking until the collector taps **Start**. After that, only the operator can cancel. There is no rescheduling; the depositor cancels and rebooks. | P0 |
| BOOK-6 | Each booking has a 4-digit pickup code, visible only to the depositor and available offline once loaded. The code is stored on the server as a hash and is never sent to a collector's device. | P0 |
| BOOK-7 | Once assigned, the booking shows the collector's name, photo and bank sampah. | P0 |
| BOOK-8 | The depositor can view pickup history with status, itemised weights, prices, fee, net amount and receipt. | P0 |
| BOOK-9 | The depositor can rebook a previous pickup with one tap. | P1 |

### 5.6 Assignment

| ID | Requirement | Priority |
|---|---|---|
| ASSIGN-1 | New pickups appear as unassigned in the operator's pickup list. | P0 |
| ASSIGN-2 | Operators assign and reassign pickups to active collectors of their bank sampah, singly or in bulk, from a phone. | P0 |
| ASSIGN-3 | A pickup still unassigned 2 hours before its window raises an alert to the operator. | P0 |
| ASSIGN-4 | A pickup still unassigned when its window ends is cancelled by the system; the depositor is notified and invited to rebook. | P0 |
| ASSIGN-5 | If auto-assignment is switched on for a bank sampah, the system assigns each new pickup to the on-shift collector with the fewest pickups in that window. | P1 |

### 5.7 Collector app

| ID | Requirement | Priority |
|---|---|---|
| COLL-1 | The collector sees assigned pickups for today and tomorrow, ordered by window, with address, landmark, categories and estimated weights. | P0 |
| COLL-2 | The collector advances status with **Start**, **Arrived** and **Submit weighing**. Each change is timestamped with location. | P0 |
| COLL-3 | The pickup screen has links to open the pin in a maps app and to call or WhatsApp the depositor. | P0 |
| COLL-4 | The collector can mark a pickup as failed with a reason: depositor not present, address not found, waste not sorted, waste not accepted, other (note required). A photo is required for "not present" and "not found", and "not present" can be chosen only 10 minutes after Arrived. | P0 |
| COLL-5 | Today's pickups are available offline after they have loaded once. Status changes, weighings, photos and entered codes made offline are queued and sent in order when the connection returns. | P0 |
| COLL-6 | The app asks the browser for persistent storage, shows how many actions are waiting to sync, and blocks logout while any are unsynced. | P0 |
| COLL-7 | The collector sees a daily summary: pickups done, kg by category, pickups awaiting verification, and handover status. | P0 |

### 5.8 Weighing and confirmation

| ID | Requirement | Priority |
|---|---|---|
| WEIGH-1 | The collector enters actual weight per category in kg to one decimal place. Categories can be added or removed on site, limited to those the bank sampah accepts. | P0 |
| WEIGH-2 | At least one photo of the scale reading is required per pickup. | P0 |
| WEIGH-3 | Each subtotal is weight × price at submission, rounded down to the whole rupiah. The gross total is the sum of subtotals; the net credit follows PRICE-8. | P0 |
| WEIGH-4 | The collector takes the waste once the weighing is submitted, whatever the confirmation state. | P0 |
| WEIGH-5 | A pickup completes only when (a) the depositor confirms on their own device while online, or (b) the server verifies the pickup code the collector entered. No other path completes a pickup. | P0 |
| WEIGH-6 | A code entered online is checked immediately; 3 wrong codes lock code entry for that pickup. A code entered offline is stored once and checked on sync; a second code cannot be entered until the first has been checked. | P0 |
| WEIGH-7 | A pickup with an offline code shows **Awaiting verification** to everyone and credits nothing until the code passes. | P0 |
| WEIGH-8 | If the server rejects a code, the pickup returns to **Awaiting confirmation**, the depositor is asked to confirm on their phone, and the operator sees it in the problem list. | P0 |
| WEIGH-9 | The depositor can reject with a reason. The collector may resubmit once. A second rejection cancels the pickup with no credit, and the collector must return the waste. | P0 |
| WEIGH-10 | A pickup still in Awaiting confirmation 7 days after submission becomes **Expired** with no credit. The depositor is reminded after 24 hours and after 6 days. | P0 |
| WEIGH-11 | On completion the system credits the net amount to the depositor's balance with that bank sampah, issues a receipt, and notifies the depositor. | P0 |
| WEIGH-12 | A total weight more than 3 times the estimate, or above 100 kg, completes normally but is flagged for operator review. | P1 |

### 5.9 Balance and ledger

| ID | Requirement | Priority |
|---|---|---|
| BAL-1 | A depositor has a separate rupiah balance with each bank sampah they have deposited with. Each balance is what that bank sampah owes the depositor. | P0 |
| BAL-2 | Balances are derived from an append-only ledger. Entry types: pickup credit, pickup fee, payout reservation, payout release, admin adjustment. | P0 |
| BAL-3 | The available balance never goes below zero. | P0 |
| BAL-4 | The depositor sees a transaction history per bank sampah with date, type, amount and running balance. | P0 |
| BAL-5 | Admin adjustments require a reason and a reference (pickup, payout or dispute) and appear in the depositor's history. | P0 |
| BAL-6 | A balance remains payable by its bank sampah even after the depositor moves out of its service area. | P0 |

### 5.10 Payouts

| ID | Requirement | Priority |
|---|---|---|
| PAY-1 | Each bank sampah chooses which payout methods it offers: cash at the hub, e-wallet transfer, bank transfer (at least one). It can add a short payout note shown to depositors, for example its transfer fee policy or hub hours. | P0 |
| PAY-2 | For a transfer, the depositor enters the provider or bank, account number and account holder name. One saved payout account per depositor. | P0 |
| PAY-3 | Minimum payout is Rp 10.000 by default, configurable per bank sampah **[Assumption]**; the maximum is the available balance. | P0 |
| PAY-4 | A payout request requires the PIN. | P0 |
| PAY-5 | The requested amount is reserved from the balance when the request is created. | P0 |
| PAY-6 | Statuses: **Requested**, **Paid**, **Received**, **Cancelled**. Cancelled releases the full amount back to the balance. | P0 |
| PAY-7 | The depositor can cancel a request while it is Requested. The operator can cancel with a reason. | P0 |
| PAY-8 | For cash, the operator marks a request paid only after checking the depositor's name in person; a photo of the signed payout slip is required. | P0 |
| PAY-9 | For a transfer, the operator marks a request paid with the transfer date and reference, after checking that the recipient name shown by their banking or e-wallet app matches the holder name on the request. | P0 |
| PAY-10 | Once Paid, the depositor taps **Received** or **Not received**. Not received opens a dispute. With no response after 7 days, the request becomes Received automatically. | P0 |
| PAY-11 | A request not marked paid within 3 days alerts the operator; after 7 days it alerts the platform admin. | P0 |
| PAY-12 | Only one open payout request per depositor per bank sampah. | P0 |
| PAY-13 | Payout requests are blocked while the depositor owes an amount from an upheld dispute (see section 7.3). | P0 |
| PAY-14 | For a depositor under 18, payouts are cash only, and the guardian is informed by WhatsApp when a payout is marked paid. **[Assumption]** | P0 |

### 5.11 Hub handover

| ID | Requirement | Priority |
|---|---|---|
| HAND-1 | A handover groups all of a collector's completed and awaiting-verification pickups since their previous handover. | P0 |
| HAND-2 | The operator records the received weight per category, in operator mode on a phone. | P0 |
| HAND-3 | The system shows variance per category in kg and percent. | P0 |
| HAND-4 | Variance above 5% in any category requires an operator note and is listed in a variance report. | P0 |
| HAND-5 | Handover variance never changes a depositor's balance. | P0 |
| HAND-6 | A collector who has collected waste but has no handover by the end of the next operating day triggers an operator alert. | P0 |

### 5.12 Operator tools

| ID | Requirement | Priority |
|---|---|---|
| OPS-1 | **Operator mode in the PWA** covers all daily work on a phone from 360 px wide: pickup list, assignment, cancellation, handover, payout queue, PIN reset approval, alerts. | P0 |
| OPS-2 | Pickup list filterable by date, status, collector and window. A map view is P1. | P0 |
| OPS-3 | Collector management: create, deactivate, reset access, set on-shift days. A collector can move to another bank sampah only with no open pickups and no pending handover. | P0 |
| OPS-4 | Settings: operating template, closures, window capacity, minimum weight, pickup fee, accepted categories, prices, payout methods and note. Available on phone and on the web admin. | P0 |
| OPS-5 | The operator can cancel a pickup with a reason at any status before Completed. Operators cannot confirm a weighing. Cancelling a pickup whose weighing has been submitted requires the collector to return the waste, and the cancellation is listed in the operator report. | P0 |
| OPS-6 | Reports on the web admin: pickups by status, kg and rupiah by category, collector performance, variance, outstanding depositor balances, payouts by method. Export to CSV. | P0 |

### 5.13 Platform admin

| ID | Requirement | Priority |
|---|---|---|
| ADM-1 | Create, edit, suspend bank sampah; draw service areas; create operators. | P0 |
| ADM-2 | Search and view any user, pickup, ledger and payout request. Suspend and reinstate users. | P0 |
| ADM-3 | Payout oversight: overdue payout requests, and outstanding balances owed by each bank sampah. | P0 |
| ADM-4 | Dispute queue per section 5.14. | P0 |
| ADM-5 | Audit log of every staff action that changes prices, fees, balances, payouts, users or settings: who, what, when, before and after values. | P0 |
| ADM-6 | Fraud flags: a collector whose phone number or device has also been used by a depositor account at the same bank sampah; a depositor confirming from the same device as the collector; codes rejected on sync for the same collector more than twice in 30 days. | P0 |
| ADM-7 | Platform dashboard: active depositors, pickups, kg collected, payouts, completion rate. | P1 |

### 5.14 Disputes

| ID | Requirement | Priority |
|---|---|---|
| DISP-1 | A depositor can open a dispute on a completed pickup within 48 hours of completion, or on a payout marked Paid via **Not received**. | P0 |
| DISP-2 | A dispute records a reason, optional photos, and links to the pickup or payout with all its timestamps, locations and photos. | P0 |
| DISP-3 | The operator of the bank sampah is notified and can add a response within 2 days. | P0 |
| DISP-4 | A platform admin decides: **upheld** (with a ledger adjustment where money is involved) or **rejected**, with a written reason. Both sides are notified. | P0 |
| DISP-5 | Target resolution within 5 working days of opening. **[Assumption]** | P0 |

### 5.15 Notifications

| ID | Requirement | Priority |
|---|---|---|
| NOTIF-1 | Depositors are notified when a pickup is assigned, started, arrived, awaiting confirmation, completed, cancelled, failed or expired; of qualifying price drops (PRICE-6); and of each payout status change. | P0 |
| NOTIF-2 | Web push is used where the user has granted permission; otherwise a WhatsApp message is sent for arrived, awaiting confirmation, cancelled, expired, and payout marked paid. | P0 |
| NOTIF-3 | Collectors are notified of new assignments, reassignments and cancellations. | P0 |
| NOTIF-4 | Operators are notified of new payout requests, unassigned and overdue alerts, failed code verifications, and PIN reset requests. | P0 |
| NOTIF-5 | An in-app notification list holds the last 30 days. | P1 |

### 5.16 PWA, language and analytics

| ID | Requirement | Priority |
|---|---|---|
| PWA-1 | The app is installable to the home screen on Android Chrome and iOS Safari. | P0 |
| PWA-2 | The app shell loads offline and shows cached data with a clear "offline" indicator. | P0 |
| PWA-3 | All interface text is in Bahasa Indonesia, with strings held separately so other languages can be added. | P0 |
| ANL-1 | The system records events for registration, booking created and cancelled, every pickup status change, handover, payout status change and dispute, each with time, bank sampah and actor role, so every metric in section 2.2 can be computed. Events contain no names, phone numbers or account details. | P0 |

## 6. Data and integrations

### 6.1 Core entities

| Entity | Key fields | Notes |
|---|---|---|
| User | id, phone, email, name, date of birth, roles, status, PIN hash, PIN lock state | One record per person |
| Guardian | depositor, name, phone | Depositors under 18 only |
| Address | depositor, pin (lat, lng), text, landmark | One per depositor in release 1 |
| BankSampah | name, hub location, service area polygon, minimum weight, pickup fee, payout methods, payout note, status | |
| CollectorProfile | user, bank sampah, photo, shift days, active | |
| WasteCategory | name, icon, guidance, active | Global catalogue |
| Price | bank sampah, category, price per kg, effective from | History kept |
| SlotTemplate | bank sampah, weekday, start, end, capacity | |
| Closure | bank sampah, date, window (optional), reason | |
| TimeWindow | bank sampah, date, start, end, capacity, booked | Generated from template |
| Pickup | depositor, address snapshot, bank sampah, collector, window, status, pickup code hash, fee snapshot, gross, net, timestamps | |
| PickupItem | pickup, category, estimated kg, actual kg, price at submission, subtotal | |
| PickupEvent | pickup, status, actor, device, time, location | Full timeline |
| CodeAttempt | pickup, entered by, entered at, synced at, result | Offline codes kept until checked |
| LedgerEntry | depositor, bank sampah, type, amount, reference, balance after, time | Append-only |
| PayoutAccount | depositor, type, provider or bank, account number (encrypted), holder name | One per depositor |
| PayoutRequest | depositor, bank sampah, amount, method, account snapshot, status, paid by, paid at, reference, slip photo | |
| Handover | collector, operator, time, per-category expected and received kg, note | |
| Dispute | pickup or payout, opened by, reason, evidence, operator response, decision, reason | |
| AuditLog | actor, action, target, before, after, time | Staff actions |

### 6.2 Pickup status model

```
Requested → Assigned → En route → Arrived → Awaiting confirmation ──────────────→ Completed
                                                   │      ▲                          ▲
                                       code offline│      │code rejected             │code passes
                                                   ▼      │                          │
                                            Awaiting verification ───────────────────┘

Any non-final status → Cancelled or Failed
Awaiting confirmation for 7 days → Expired
```

- **Cancelled**: by the depositor (before En route), by an operator, by the system (never assigned, window closed), or after a second rejection.
- **Failed**: the collector could not complete the pickup (not present, not found, not sorted, not accepted).
- **Expired**: weighed and collected but never confirmed within 7 days.
- Completed, Cancelled, Failed and Expired are final. Corrections after completion go through a dispute and ledger adjustment, never by editing the pickup.

### 6.3 Payout status model

```
Requested → Paid → Received
    │         └──→ (Not received) → dispute
    └──→ Cancelled (amount released)
```

### 6.4 Integrations

| Need | Integration | Notes |
|---|---|---|
| OTP and transactional messages | WhatsApp Business API provider, with SMS fallback | Message templates need approval before launch; per-message cost to budget |
| Maps | Map tiles, geocoding, pin selection, polygon drawing | Navigation hands off to the user's maps app |
| Push | Web Push | On iOS, available only after the app is added to the home screen |
| File storage | Object storage for photos | Photos compressed on device to about 300 KB |
| Monitoring | Error tracking and product analytics | No personal data in analytics events |

No payment or disbursement integration is in scope.

### 6.5 Data rules

- Money is stored as whole rupiah; weight to one decimal place in kg.
- Times are stored in UTC and shown in the bank sampah's local time zone (WIB, WITA or WIT).
- PINs and pickup codes are stored only as salted hashes on the server. Pickup codes are never sent to collector devices.
- Payout account numbers are encrypted at rest and masked everywhere except to the owner and to operators handling a request for that account.
- Personal data handling must comply with Indonesia's Personal Data Protection Law (UU No. 27/2022): consent at registration, a privacy notice, access and deletion requests, and guardian details for minors.
- On account deletion, personal details are removed or anonymised; ledger, pickup and payout records are kept for the required retention period.
- Scale, slip and failure photos are retained for 12 months. **[Assumption]**

## 7. Edge cases and error states

### 7.1 Booking and coverage

| Situation | Expected behaviour |
|---|---|
| Pin outside every service area | Booking blocked; offer to register interest. |
| Pin and written address clearly disagree | Pin wins; collector can report "address not found". |
| Depositor moves the pin after booking, even into another bank sampah's area | Open bookings keep their original address and bank sampah. The depositor must cancel and rebook to use the new address. |
| Last slot taken while the depositor reviews | Confirmation fails with "window just filled"; other windows are shown; entered data is kept. |
| Estimated weight below minimum | Inline message stating the minimum; confirm button disabled. |
| Depositor double-taps confirm | One booking is created. |
| Operator closes a date with bookings | Those bookings are cancelled with notification and a rebook prompt. |
| Bank sampah suspended with open bookings | Open bookings are cancelled with notification. Balances and payout requests stay open (see 7.3). |
| Price falls between booking and pickup | The price at weighing applies. A fall of more than 10% triggers a notification and lets the depositor cancel. |
| Price rises between booking and pickup | The higher price applies; no notification needed. |
| Operator disables a category with open bookings | The depositor is notified; on site, that category cannot be weighed. |
| Pickup fee changes after booking | The booking keeps the fee in effect when it was created. |

### 7.2 At the pickup

| Situation | Expected behaviour |
|---|---|
| Depositor not present | Collector waits 10 minutes after Arrived, tries contact, then marks failed with a photo. Three such failures in 30 days block the depositor from booking for 14 days, with notice. **[Assumption]** |
| Collector running late | Pickup stays active after the window ends; the operator sees it as late; the depositor sees "running late". |
| Collector never starts | Flagged to the operator at window end; the operator reassigns or cancels. |
| Waste unsorted or contains items not accepted | Collector removes those categories, or marks failed with the reason. |
| Actual weight is zero for every category | Submission blocked; the collector must mark failed. |
| Gross value below the pickup fee | Both sides see the Rp 0 net warning before confirming; the depositor may reject. |
| Depositor's phone has no signal | Depositor reads out the pickup code; the collector enters it; the server checks it when the collector is online. |
| Both phones offline | Code saved on the collector's phone; pickup shows Awaiting verification on sync; credit only after the code passes. |
| Offline code turns out wrong | Pickup returns to Awaiting confirmation; the depositor is asked to confirm on their phone; the operator sees it as a problem; a fraud flag is counted against the collector. |
| Depositor neither confirms nor rejects | Reminders after 24 hours and 6 days; Expired after 7 days with no credit. The operator can cancel but cannot confirm. |
| Operator cancels while the collector is on site | The collector's app shows the cancellation on its next sync. If the weighing was already submitted, the collector returns the waste. |
| Collector reassigned while offline | On sync, the collector's queued actions for that pickup are rejected and they are told it was reassigned. |
| Same action sent twice after reconnect | Processed once. |
| Browser clears the collector's offline storage before sync | Unsynced actions are lost. Mitigated by COLL-6. The collector must report it to the operator, who cancels the affected pickups. The depositor can still confirm on their own phone. |
| Collector's phone lost or account deactivated mid-shift | Sessions revoked; the operator reassigns open pickups. |

### 7.3 Accounts, balances and payouts

| Situation | Expected behaviour |
|---|---|
| Phone number recycled to a new owner | The new owner can receive an OTP but cannot log in without the PIN. A PIN reset with a balance above zero needs an operator's in-person check (AUTH-5). |
| Depositor forgets the PIN | Reset per AUTH-5. |
| Amount above available balance or below minimum | Inline error; no request is created. |
| Second request while one is open | Refused per PAY-12. |
| Operator marks a request paid by mistake | Only an admin can reverse it, via an adjustment with a reason; audit log records it. |
| Depositor reports Not received | Dispute opened; the amount stays debited until the dispute is decided. |
| Bank sampah does not pay | Overdue alerts per PAY-11; the admin follows up with the bank sampah outside the app. |
| Dispute upheld against the depositor after they have been paid | The adjustment takes the available balance to zero; any remainder is recorded as owed and blocks payouts (PAY-13) until an admin clears it. |
| Bank sampah suspended with outstanding balances | Depositors can still request payouts and the operator can still mark them paid; the admin sees the outstanding total. |
| Depositor suspended with a balance | They cannot log in; an admin can create a cash payout request on their behalf after an in-person check by the operator. |
| Depositor requests deletion with a balance | They are asked to request payouts first; deletion proceeds once all balances are zero or they explicitly forfeit them. |
| Several household members share one phone | One account; the balance is shared. Anyone who knows the PIN can request a payout. |

### 7.4 General error states

| Situation | Expected behaviour |
|---|---|
| OTP not received | Resend after 60 seconds; switch to SMS; lockout message after the hourly limit. |
| Location permission denied | The depositor places the pin manually; the collector can still work, with location recorded as unavailable. |
| Camera permission denied | The collector cannot submit a weighing, and the operator cannot mark a cash payout paid; a message explains how to enable the camera. |
| Photo upload fails | Retried in the background; the pickup can complete, with the photo marked pending. |
| Session expired mid-action | The user logs in again and returns to the same screen with input kept. |
| Server error | Plain-language message with a retry option; no raw error codes. |
| Outdated app version | The user is prompted to refresh; queued offline actions are sent first. |

## 8. Acceptance criteria

### 8.1 Registration, login and PIN

- Given a new phone number, when the user enters the correct OTP, sets a valid PIN and accepts the terms, then an account is created and they reach address setup.
- Given a date of birth under 18, when no guardian name and phone are entered, then registration cannot be completed.
- Given a PIN of 123456, then it is rejected.
- Given an existing account, when the user logs in on a new device with a correct OTP but no PIN, then access is refused.
- Given 5 wrong PINs, then PIN entry is locked for 30 minutes.
- Given a depositor with a balance above zero, when they request a PIN reset, then the reset completes only after an operator of a bank sampah holding that balance approves it in operator mode.
- Given an admin with a correct password, when no second factor is supplied, then access is refused.

### 8.2 Booking and windows

- Given an address inside a service area, when the depositor selects categories totalling at least the minimum weight and an open window, then the booking is created as Requested with a 4-digit code, the fee in effect is stored on it, and the window's booked count rises by one.
- Given a full window, when the depositor views the date, then that window cannot be selected.
- Given a pickup in Requested or Assigned, when the depositor cancels, then it becomes Cancelled and the window's capacity is released.
- Given a pickup in En route, when the depositor opens it, then no cancel option is shown.
- Given an operator closes tomorrow, then every booking for tomorrow at that bank sampah is cancelled and each depositor is notified.
- Given a booked category whose price falls from Rp 3.000 to Rp 2.500 per kg, then the depositor is notified.
- Given the collector's device, when the API response for an assigned pickup is inspected, then it contains no pickup code or code hash.

### 8.3 Assignment

- Given an unassigned pickup, when the operator assigns a collector from a phone, then it becomes Assigned, appears in that collector's list, and the depositor sees the collector's name and photo.
- Given a pickup assigned to collector A, when the operator reassigns it to B, then it leaves A's list, appears in B's, and both are notified.
- Given a pickup unassigned at the end of its window, then the system cancels it and notifies the depositor.

### 8.4 Collection, fee and confirmation

- Given an Arrived pickup, when the collector submits weights without a scale photo, then submission is blocked.
- Given weights of 2.5 kg at Rp 3.000/kg and 1.3 kg at Rp 1.250/kg at submission, and a pickup fee of Rp 2.000, then subtotals are Rp 7.500 and Rp 1.625, gross is Rp 9.125, and net credit is Rp 7.125.
- Given a gross of Rp 1.500 and a fee of Rp 2.000, then both screens warn that the net credit is Rp 0, and on confirmation the balance does not change.
- Given a pickup Awaiting confirmation, when the depositor confirms on their own device, then it becomes Completed and a credit equal to the net amount is added to their balance with that bank sampah.
- Given an online collector, when they enter the correct code, then the pickup becomes Completed immediately; given 3 wrong codes, then code entry is locked.
- Given an offline collector, when they enter a code, then the pickup shows Awaiting verification, no credit is posted, and a second code cannot be entered; when the connection returns and the code is correct, then the pickup becomes Completed and the credit is posted.
- Given an offline code that the server rejects, then the pickup returns to Awaiting confirmation, the depositor is asked to confirm, and the operator sees it as a problem.
- Given an operator account, when it tries to confirm a weighing by any route, then the action does not exist.
- Given a pickup in Awaiting confirmation for 7 days, then it becomes Expired and no credit is posted.
- Given a first rejection, when the collector resubmits, then the depositor sees the new figures; given a second rejection, then the pickup is Cancelled with no ledger entry.

### 8.5 Balance and payouts

- Given any sequence of transactions, then each displayed balance equals the sum of the depositor's ledger entries for that bank sampah.
- Given a balance of Rp 50.000, when the depositor requests Rp 60.000, then the request is refused.
- Given a valid request confirmed with the PIN, then the amount is reserved, the available balance falls by that amount, and the operator is notified.
- Given a Requested payout, when the depositor cancels it, then the full amount is released back to the balance.
- Given a cash payout, when the operator tries to mark it paid without a slip photo, then it is refused.
- Given a transfer payout, when the operator marks it paid without a transfer reference, then it is refused.
- Given a payout marked Paid, when the depositor taps Not received, then a dispute is opened and the amount stays debited.
- Given a payout marked Paid with no response for 7 days, then it becomes Received.
- Given a request not marked paid after 3 days, then the operator is alerted; after 7 days, then the platform admin is alerted.
- Given a depositor under 18, then only cash is offered as a payout method.

### 8.6 Handover

- Given a collector with completed pickups totalling 20.0 kg of cardboard, when the operator records 18.5 kg received, then variance shows −1.5 kg (−7.5%), a note is required, and the handover appears in the variance report.
- Given any handover variance, then no depositor balance changes.
- Given a collector with collected pickups and no handover by the end of the next operating day, then the operator is alerted.

### 8.7 Operator and admin

- Given an operator of bank sampah A, when they try to open data belonging to bank sampah B, then access is denied.
- Given a price change scheduled for tomorrow 08:00, when a weighing is submitted tomorrow at 09:00, then the new price is used.
- Given a 360 px wide phone, then every task in OPS-1 can be completed without horizontal scrolling.
- Given an admin posts a balance adjustment, then a reason and reference are mandatory, a ledger entry is created, and the audit log records the admin, time and amount.
- Given a collector's phone number also registered as a depositor at the same bank sampah, then a fraud flag appears for the admin.
- Given an upheld dispute, then both sides are notified with the decision and reason.

### 8.8 Notifications, PWA and analytics

- Given a depositor with push permission, when their pickup changes status, then a push arrives within 1 minute.
- Given a depositor without push permission, when the collector arrives, then a WhatsApp message is sent.
- Given a supported phone, when the user chooses "add to home screen", then the app opens full-screen from its icon.
- Given no connection, when the collector opens the app, then today's loaded pickups are shown with an offline indicator.
- Given unsynced actions on the collector's phone, when they try to log out, then logout is blocked with a count of pending actions.
- Given one month of pilot data, then every metric in section 2.2 can be computed from recorded events alone.

## 9. Non-functional requirements

| Area | Requirement |
|---|---|
| Performance | First load under 3 seconds on a mid-range Android phone on 4G; later loads under 1.5 seconds. Initial download under 300 KB compressed. |
| Device support | Android Chrome (last 2 years of versions), iOS Safari 16.4 and later, screens from 360 px wide. Web admin on current Chrome, Edge, Safari, Firefox. |
| Availability | 99.5% monthly for booking, collection and balance features. |
| Security | All traffic encrypted; role checks enforced on the server for every request; rate limits on OTP, PIN, login and payout requests; staff passwords of at least 12 characters; pickup codes and PINs never leave the server except in the owner's own view. |
| Ledger integrity | The ledger is append-only. A daily job checks that every balance equals the sum of its ledger entries and that reserved amounts match open payout requests, and alerts on any difference. |
| Accessibility | Body text at least 16 px, touch targets at least 44 px, contrast meeting WCAG AA, icons paired with text labels. |
| Backups | Daily backups with point-in-time recovery for 7 days. |

## 10. Assumptions and open questions

### 10.1 Assumptions to confirm

1. Default minimum pickup of 3 kg, configurable per bank sampah (BOOK-2).
2. Default minimum payout of Rp 10.000, configurable per bank sampah (PAY-3).
3. A price fall of more than 10% on a booked category triggers a notification (PRICE-6).
4. Pickups unconfirmed for 7 days expire with no credit, even though the waste was collected (WEIGH-10).
5. Three "not present" failures in 30 days block booking for 14 days.
6. For depositors under 18: payouts are cash only and the guardian is informed (PAY-14).
7. Collectors are paid by their bank sampah outside the product.
8. Interface language is Bahasa Indonesia only.
9. Dispute resolution target of 5 working days.
10. Success metric targets in section 2.2.
11. Photo retention of 12 months.

### 10.2 Open questions

1. **Legal check on the ledger model.** The platform holds no money, but it does record balances that bank sampah owe depositors. Legal review should confirm this is not treated as issuing e-money, and what the terms must say about who is liable when a bank sampah does not pay.
2. **Platform revenue.** Subscription for bank sampah, a share of the pickup fee, or free during the pilot?
3. **Launch area.** Which city and how many bank sampah in the pilot? This sizes capacity defaults and time zone handling.
4. **Scale trust.** Are collectors' scales provided or checked by the bank sampah, and should the app record a scale ID?
5. **Support channel.** Where do depositors go for help: a WhatsApp number, an in-app form, or both? Per bank sampah or central?
6. **Collectors' own safety.** Is anything needed beyond identity shown to the depositor, for example a panic contact or sharing the collector's live route with the operator?

## 11. Revision log

### v0.2, 13 November 2026, after product review

| Change | Sections |
|---|---|
| Money custody moved to bank sampah; app is a ledger only; disbursement integration removed; withdrawals replaced by payout requests marked paid by operators and confirmed by depositors | 1.3, 2.3, 4.5, 4.7, 5.9, 5.10, 6.3 |
| Balances held per bank sampah | 5.9 |
| Flat pickup fee per bank sampah, deducted from value, floored at zero | 5.3, 8.4 |
| Price applied at weighing, with a notice on large falls | 5.3, 7.1 |
| Pickup code never stored on collector devices; offline codes checked by the server on sync; new Awaiting verification and Expired statuses | 5.5, 5.8, 6.2 |
| Operator confirm-on-behalf removed | 3.2, 5.12 |
| Phone-first operator mode | 3.1, 4.6, 4.7, 5.12 |
| PIN, in-person PIN reset with a balance, phone number change, minors with guardian | 4.1, 5.1, 7.3 |
| Rescheduling cut | 2.3, 5.5 |
| Added: time-window templates and closures, collector identity, dispute lifecycle, missed-handover alert, fraud flags, persistent offline storage, analytics events, terms acceptance | 5.4, 5.5, 5.7, 5.11, 5.13, 5.14, 5.16 |
| Kept after review: reject-and-resubmit loop, per-category handover variance, single address only (multiple addresses moved to P1) | 5.2, 5.8, 5.11 |
