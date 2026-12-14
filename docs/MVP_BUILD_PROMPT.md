# Build prompt: Lendly MVP (peer-to-peer equipment rental for Pakistan)

You are building the complete MVP of **Lendly**, a marketplace where people in Pakistan lend their equipment to others for a fee, the way Airbnb works for homes. Owners list cameras, tools, machinery, kitchen and event equipment. Renters find it, book it, and pay **Lendly**. Lendly holds the money, takes a commission, and pays the owner after the rental ends safely. Owners can choose to protect their equipment with **Lendly Protect**, the insurance-style protection plan described in section 6.

Work in the existing repository at `c:\Users\user\Desktop\Lendly`. Read this whole prompt before you change anything. Section 14 lists the questions you must put to the user before you start.

---

## 1. Where the project is today

Study these files first. Keep what works and replace what section 9 says to replace.

| Path | What it is now |
| --- | --- |
| `Lendly/dist/index.html`, `styles.css` | One-page UI: hero search, category chips, listing cards, compare tray, details and rent dialogs, owner "list equipment" form, sign-in and sign-up. |
| `Lendly/dist/marketplace.mjs` | Pure functions shared by browser and server: Karachi areas, categories, PKR formatting, Asia/Karachi time parsing, request validation, keyword relevance matching, price quotes. 10 hard-coded seed listings. |
| `Lendly/dist/app.mjs` | All browser logic. Accounts and sessions live in `localStorage` and `sessionStorage` (PBKDF2 hash in the browser). The server never authenticates anyone. |
| `Lendly/serve.mjs` | Node HTTP server: static files plus `/api/*`. |
| `Lendly/server/api.mjs` | `GET /api/health`, `GET/POST /api/listings` (multipart, one photo), `POST /api/rentals`. Trusts the `ownerEmail` and `userEmail` the browser sends. |
| `Lendly/server/db.mjs`, `storage.mjs`, `env.mjs` | `pg` pool on the pooled `DATABASE_URL`; Files SDK `neon` adapter on the private `uploads` bucket; `parseEnv(neon.ts)`. |
| `Lendly/migrations/001_init.sql` | `listings` and `rentals` tables; a `btree_gist` exclusion constraint that rejects overlapping rentals. Applied by `npm run migrate` over `DATABASE_URL_UNPOOLED`. |
| `Lendly/scripts/` | `build.mjs` (syntax check only), `migrate.mjs`, `smoke.mjs` (`npm run test:e2e`, end-to-end against a running server, cleans up after itself). |
| `Lendly/neon.ts`, `.neon` | Linked to Neon project `plain-star-59635081`, branch `production`, org `org-red-term-70493400`, region `aws-ap-southeast-1`. `auth: false`, bucket `uploads` (private). Env vars live in `Lendly/.env.local` (git-ignored). |
| `.github/workflows/deploy-pages.yml` | Publishes `Lendly/dist` to GitHub Pages. **Pages cannot run the API**, so the deployed site is broken for anything that touches data. |

Known gaps that the MVP must close: no real multi-user identity, no ownership checks on the server, a single photo per listing, no owner approval, no payment, no commission, no payouts, no protection plan, no reviews, no messaging, no admin, no hosting for the API, and Karachi only.

Neon CLI tooling: `neon` v9 is installed and signed in (profile `DEFAULT`). The Neon agent skills are installed: `neon`, `neon-postgres`, `neon-auth`, `neon-object-storage`, `neon-functions`. **Load the matching skill before you touch auth, storage, functions or schema.**

---

## 2. The business

- **Marketplace model.** Any signed-up user can be a renter, an owner, or both. One account, two modes ("Renting" and "Lending"), like Airbnb's guest and host.
- **Money flow.** The renter pays Lendly the full amount: rental, renter service fee, refundable security deposit, and the protection fee if the plan is passed on to the renter. Lendly holds it. After the item is returned in good condition, Lendly releases the owner's payout (rental minus owner commission, minus the protection premium if the owner pays it) and refunds the deposit to the renter.
- **Revenue.** Lendly earns:
  1. an **owner commission** (default 10% of the rental subtotal);
  2. a **renter service fee** (default 5% of the rental subtotal);
  3. the **protection premium margin**.

  All rates live in a `platform_settings` table that admins can edit. Never hard-code them. A booking stores a snapshot of the rates it was priced with.
- **Tax.** Provincial sales tax on services may apply to Lendly's fees. Model a configurable `tax_rate_on_fees` (default 0, off) and show it as a line item when it isn't zero. Flag it in the README as something for the user's accountant to confirm; do not decide the rate yourself.
- **Currency and locale.** PKR only. Store money as `bigint` **paisa** (1 PKR = 100 paisa) and display whole rupees with `en-PK` grouping, for example "PKR 12,500". All times are stored as `timestamptz` and shown in Asia/Karachi (PKT, UTC+5, no DST). The UI is in English; keep copy short and plain so it can be translated to Urdu later (put strings in one module).
- **Market fit (Pakistan).**
  - **Cities:** Karachi, Lahore, Islamabad, Rawalpindi, Faisalabad, Multan, Peshawar, Hyderabad, each with a short list of areas (keep Karachi's existing areas).
  - **Phone numbers:** `+92 3XX XXXXXXX` format, stored as E.164.
  - **CNIC:** `12345-1234567-1` format.
  - **Payment methods:** a card gateway, and bank transfer (IBAN or Raast) to Lendly.
  - **Payout destinations:** bank IBAN, JazzCash or Easypaisa account.
  - **Handover:** pickup or owner delivery, with an optional delivery fee per listing.

---

## 3. Roles and permissions

| Role | Can do |
| --- | --- |
| Visitor | Browse and search listings, view listing pages and public reviews. Must sign up to book or list. |
| User (renter mode) | Book, pay, message the owner of a booking, confirm pickup and return, review the owner and item, open a dispute. |
| User (owner mode) | Create, edit, pause and delete own listings; manage availability; accept or decline requests; message renters; confirm handover and return; file a protection claim; set payout details; see earnings. |
| Admin | Everything in the admin console (section 5.9). Admin is a flag on the user, granted only through a seed or CLI script, never through the UI. |

**Every authorization decision is made on the server from the session**, never from an email or id the browser sends. Delete the current `ownerEmail` and `userEmail` trust. Write a helper (`requireUser`, `requireAdmin`, `requireListingOwner`, `requireBookingParty`) and use it in every route.

---

## 4. Identity and verification

- **Authentication: Neon Auth (Managed Better Auth).** Load the `neon-auth` skill and follow its managed setup. Set `auth: true` in `neon.ts`, run `neon deploy`, and use the `@neon/auth` client in the browser. Email and password sign-up with email verification (OTP code works on Neon's shared SMTP), sign-in, sign-out, password reset, and session restore after reload. The server verifies the session (JWT against the JWKS, as the skill describes) on every `/api/*` call that needs a user.
- **Remove the `localStorage` accounts** (`lendly.auth.*`) and the in-browser PBKDF2 code entirely.
- **Profile table `profiles`** (keyed by the auth user id): full name, phone (E.164), city, avatar key, bio, `is_admin`, `verification_status` (`unverified | pending | verified | rejected`), payout method fields, created and updated timestamps.
- **Phone.** Validate the format. SMS OTP needs an SMS provider and a webhook (the Managed Phone Number plugin has constraints, see the skill). For the MVP, store the number and mark it unverified. Leave a clearly named hook for SMS OTP later.
- **CNIC verification (trust badge).**
  - The user uploads the CNIC front, the CNIC back, and a selfie to a **separate private bucket `kyc`**, which needs its own entry in `neon.ts`.
  - Store only the bucket keys and the **last 4 digits** of the CNIC, never the full number in plain text.
  - An admin reviews and approves or rejects the submission, giving a reason when rejecting. KYC images are readable only by admins, through short-lived presigned URLs.
- **Gating.** A user must be email-verified to book. They must be **CNIC-verified to publish a listing** and to receive payouts. Show a clear "Get verified" call to action where it blocks them.

---

## 5. Features and acceptance criteria

### 5.1 Listings (owner)
- Create and edit a listing with these fields:
  - title, category, subcategory, description, brand and model, condition (`new | like_new | good | fair`), what's included (a list);
  - city and area (no exact address until a booking is paid);
  - **pricing:** hourly and/or daily and/or weekly rate (at least one), minimum and maximum rental duration, refundable **security deposit**;
  - **replacement value** (needed for protection);
  - pickup and/or delivery, with a delivery fee and radius note;
  - instant-book toggle (default off: owner approval needed);
  - cancellation policy (`flexible | moderate | strict`);
  - rules and notes.
- **Photos:** 1–8 per listing, uploaded to the `uploads` bucket under `listings/<listingId>/<uuid>.webp`. Compress in the browser (reuse the existing canvas WebP code). Allow reordering, with the first photo as the cover. Validate type and size on the server.
- **Availability:**
  - the owner sets an overall availability window plus blocked date ranges;
  - confirmed bookings block time automatically;
  - keep the exclusion constraint approach for overlaps, extended so that blocked ranges and active bookings cannot overlap.
- **Status:** `draft | pending_review | active | paused | rejected | archived`. New listings from verified owners go live immediately. Admins can pause or reject a listing with a reason.
- **Lendly Protect** opt-in per listing (section 6).

### 5.2 Discovery (renter)
- **Home page:** hero search (what, city, dates, duration), category tiles, featured listings, and how-it-works sections for renters and owners.
- **Search:**
  - keep the existing keyword relevance logic in `marketplace.mjs`, moved into a server-side query (Postgres full-text search on title, description and tags is fine);
  - filters: city, area, category, price range, date availability, delivery available, protected only, verified owner only;
  - sorting: best match, price low or high, newest, rating;
  - paginated (20 per page);
  - select only the columns the card needs.
- **Listing page:** photo gallery, details, what's included, owner card (name, verified badge, rating, response rate, member since), availability calendar, reviews, protection badge, and a price calculator that shows the full breakdown before booking.
- Keep the existing compare tray (up to 3 listings).

### 5.3 Booking lifecycle
Implement as a server-side state machine with a `booking_events` audit table. Each transition is one transaction. The allowed transitions are:

```
requested ──owner accepts──▶ accepted ──renter pays──▶ payment_pending ──payment verified──▶ confirmed
   │  └─owner declines / 24h no answer──▶ declined | expired
   └─renter cancels──▶ cancelled
(instant book: requested → accepted automatically)
accepted ──48h unpaid──▶ expired
confirmed ──both confirm pickup (checklist + photos)──▶ active
active ──both confirm return (checklist + photos)──▶ returned
returned ──48h with no claim/dispute──▶ completed ──▶ payout released, deposit refunded
returned ──owner files claim or either party opens dispute──▶ in_dispute ──admin resolves──▶ completed | refunded
confirmed/accepted ──cancel per policy──▶ cancelled (refund computed by policy)
```

- **The server computes every price** (`quoteBooking(listing, start, end, options)` in one shared module). The browser displays the quote but never sends amounts. Store this breakdown on the booking: subtotal, renter service fee, owner commission, protection premium (and who pays it), deposit, delivery fee, tax, renter total, owner payout.
- **Hold.** Time is held while the booking is `accepted` or `payment_pending`. It is released on decline, expire or cancel.
- **Expiry jobs** run as a periodic job: a small interval in the server process for the MVP, or a Neon Function Trigger on a cron if you move the API to Neon Functions.
- **Exact pickup location and owner phone** are revealed to the renter only once the booking is `confirmed`.
- **Handover and return** each record a checklist, photos (`bookings/<bookingId>/handover|return/...`), timestamps, and confirmation from both parties.

### 5.4 Payments to Lendly
Build a `PaymentProvider` interface with two implementations, and a `payments` table:

| Field | Values |
| --- | --- |
| `method` | `card \| bank_transfer` |
| `status` | `initiated \| pending_verification \| succeeded \| failed \| refunded` |

Each payment also stores its amount, provider reference, raw provider payload (JSON), and timestamps.

- **Card.** Integrate a Pakistani card gateway through its **hosted checkout or redirect page**, so no card numbers ever touch Lendly's server.
  - Ask the user which gateway they have or will open a merchant account with. Safepay, PayFast and the bank gateways are common choices; JazzCash and Easypaisa also take cards and wallets.
  - Build against that gateway's **sandbox**, with credentials from env vars.
  - Verify the result **server-side**: a webhook with signature check plus a status lookup. Never trust the browser redirect alone.
  - Webhooks must be **idempotent** (unique provider reference).
  - If the user has no gateway yet, ship a `mock` card provider that is **only enabled when `PAYMENTS_MODE=sandbox`** and is visibly labeled "Test payment" in the UI.
- **Bank transfer.** Show Lendly's account title, bank, IBAN and Raast ID from settings, plus a unique **payment reference** (for example `LND-7F3K2Q`) the renter must put in the transfer note.
  - The renter uploads the transfer receipt (to the private `uploads` bucket) and enters the sender name and transaction ID.
  - The status becomes `pending_verification`. An admin verifies or rejects it in the admin console.
  - If unverified for 24h, the booking expires and the renter is told.
- **Receipts.** Generate a receipt page for every succeeded payment, showing the full breakdown and the reference.

### 5.5 Ledger, commission and payouts
- Use a **double-entry `ledger_entries` table** (account, booking_id, amount in paisa, direction, memo, created_at). The accounts are:
  - `renter_payments`
  - `escrow`
  - `owner_payable`
  - `lendly_revenue_commission`
  - `lendly_revenue_service_fee`
  - `protection_pool`
  - `deposits_held`
  - `refunds`
  - `tax_payable`

  Every money movement writes balanced entries in the same transaction as the state change. Add a check (a script or SQL test) that every booking's entries balance to zero.
- **Payouts.** When a booking completes, create a `payouts` row (owner, amount, destination snapshot, status `pending | paid | failed`). The MVP pays out manually: the admin sees a payout queue, transfers the money outside the app, enters the bank or wallet reference, and marks it paid. The owner sees earnings: pending, available and paid.
- **Refunds.** Cancellation refunds follow the listing's policy (define the three policies precisely in code and show them in the UI). The deposit is refunded in full unless a claim deducts from it. Refunds are recorded in the ledger and processed manually by the admin for bank transfers, or through the gateway's refund API for cards where it is supported.

### 5.6 Lendly Protect (insurance option)
- **Owner opt-in.** In the listing form the owner turns on "Protect this equipment with Lendly Protect", enters the replacement value, and picks a plan:

  | Plan | Premium (of rental subtotal) | Covers up to | Owner deductible |
  | --- | --- | --- | --- |
  | Basic | 5% | 50% of replacement value | 15% |
  | Standard | 8% | 80% of replacement value | 10% |
  | Premium | 12% | 100% of replacement value | 5% |

  These are defaults; keep them in `platform_settings`, editable by admins.
- **Who pays the premium:** the owner chooses "I pay (deducted from my payout)" or "Renter pays (added to their total)". This is shown in the price breakdown.
- **What it covers:** accidental damage and theft during an active booking, with exclusions (wear and tear, misuse against the listing rules, loss outside the booking period). The terms page lists all of these.
- **Claims:**
  - the owner files within 48h of the return: description, photos, repair estimate or invoice, amount claimed;
  - this puts the booking `in_dispute` and freezes the payout and deposit;
  - the renter can respond with their own statement and photos;
  - an admin decides: approve (full or partial), reject, or deduct from the deposit first. The ledger is updated, a claim payout is added to the owner's payouts, and both parties are notified.
- **Unprotected listings.** Damage is settled from the security deposit only, through the same dispute flow.
- **Regulatory note, required in the README and in the app's terms text.** Selling insurance in Pakistan is regulated by SECP. Until Lendly partners with a licensed insurer or takaful operator, label the product a "protection plan" run by Lendly, not an "insurance policy", and keep the copy free of guarantees. Store a `provider` field on plans so a licensed partner can be swapped in later.

### 5.7 Reviews and reputation
- Two-way reviews after `completed`: the renter reviews the listing and owner, and the owner reviews the renter. Each review has 1–5 stars and text.
- Neither side sees the other's review until both have submitted or 14 days have passed.
- Show average ratings and counts on listings and profiles.

### 5.8 Messaging and notifications
- Each booking has a message thread (text plus optional image) between its two parties, stored in Postgres. Polling every 10–15s while a thread is open is fine for the MVP.
- **Never put phone numbers or addresses in messages before `confirmed`.** Mask obvious phone-number patterns before confirmation and show a hint explaining why.
- In-app notifications (`notifications` table, bell icon with unread count) for every state change, new message, payment verification, payout and claim decision.
- Email for auth uses Neon Auth's email. Transactional email and WhatsApp are out of scope; leave a `notify()` function that can fan out later.

### 5.9 Admin console (`/#admin`, admins only)
- **Dashboard:** GMV, Lendly revenue (commission, service fees, protection), bookings by status, active listings, new users, all for a chosen date range.
- **Queues**, each with approve or reject actions and a required reason on reject:
  - KYC verifications
  - bank-transfer payments to verify
  - payouts to send
  - protection claims and disputes
  - reported listings and users
- Users, listings and bookings: search, view details, pause or suspend.
- Platform settings: fee rates, protection plans, Lendly bank details, cities and areas, categories.
- Write every admin action to an `audit_log` table (who, what, when, before and after).

### 5.10 Account pages
- My bookings (renting), each with its status timeline.
- Lending dashboard: listings, requests inbox, calendar and earnings.
- Profile and verification.
- Payout method.
- Notifications.

---

## 6. Data model (minimum)

Write it as numbered SQL migrations in `Lendly/migrations/` (start at `002_…`; do not edit `001_init.sql`). Migrate the existing `listings` and `rentals` data, or drop those tables in a migration if the user agrees (ask). Tables:

- **Identity:** `profiles`, `kyc_submissions`
- **Catalog:** `cities`, `areas`, `categories`, `listings`, `listing_photos`, `listing_blocked_ranges`
- **Protection:** `protection_plans`, `listing_protection`
- **Bookings:** `bookings`, `booking_events`, `booking_checklists`, `booking_photos`
- **Money:** `payments`, `ledger_entries`, `payouts`, `refunds`
- **Claims and reviews:** `claims`, `claim_evidence`, `reviews`
- **Communication:** `message_threads`, `messages`, `notifications`
- **Admin:** `reports`, `platform_settings`, `audit_log`

Requirements:
- Use foreign keys, `CHECK` constraints on enums and amounts, `NOT NULL` wherever it makes sense, and indexes for every search filter and foreign key.
- Use the exclusion constraint for booking and blocked-range overlaps.
- Use the **direct** connection for migrations and the **pooled** one for the app, as now.

---

## 7. Sample data: 20 products

Write an idempotent seed script `npm run seed`. It must:
- create **5 demo owners** in different cities (verified, with payout details), **2 demo renters**, and **1 admin**;
- insert the 20 listings below with their photos uploaded to the `uploads` bucket;
- add a few completed bookings with reviews so ratings show;
- add one booking at each lifecycle stage, so the admin queues are not empty.

**Seed only the Neon development branch**: create it with `neon checkout dev --create`, which `neon.ts` gives a 7-day TTL. Never seed `production` unless the user explicitly says so.

**Demo passwords** go in the README under "Development only".

**Prices** are realistic PKR for 2026 Pakistan. Adjust if your research shows these are off.

| # | Title | Category | City / area | Rate | Deposit | Replacement value | Protect |
|---|---|---|---|---|---|---|---|
| 1 | Canon EOS R6 Mark II + 24-105mm | Cameras & photo | Karachi / DHA | 9,000 / day | 60,000 | 750,000 | Standard |
| 2 | Sony FX3 Cinema Camera Kit | Cameras & photo | Lahore / Gulberg | 14,000 / day | 100,000 | 1,300,000 | Premium |
| 3 | DJI Mavic 3 Pro Drone | Drones | Islamabad / F-7 | 8,500 / day | 70,000 | 650,000 | Premium |
| 4 | Godox 3-Light Studio Kit | Lighting | Karachi / Clifton | 3,500 / day | 15,000 | 120,000 | Basic |
| 5 | DJI RS 3 Pro Gimbal | Cameras & photo | Lahore / DHA | 3,000 / day | 20,000 | 180,000 | Basic |
| 6 | Sigma 150-600mm Telephoto Lens | Cameras & photo | Rawalpindi / Bahria Town | 4,000 / day | 30,000 | 330,000 | Standard |
| 7 | Honda 5.5 kVA Petrol Generator | Power & generators | Karachi / Gulshan-e-Iqbal | 4,500 / day | 25,000 | 280,000 | Standard |
| 8 | Bosch Rotary Hammer Drill GBH 2-26 | Tools & workshop | Lahore / Johar Town | 600 / hour · 2,500 / day | 8,000 | 55,000 | — |
| 9 | Makita Cordless Combo Kit (6 tools) | Tools & workshop | Karachi / North Nazimabad | 3,000 / day | 15,000 | 140,000 | Basic |
| 10 | Mini Excavator 1.8 ton (with operator) | Construction machinery | Faisalabad / Madina Town | 25,000 / day | 150,000 | 6,500,000 | Premium |
| 11 | Concrete Mixer 1-bag Diesel | Construction machinery | Multan / Cantt | 5,000 / day | 30,000 | 450,000 | Standard |
| 12 | Aluminium Scaffolding Tower 6m | Construction machinery | Islamabad / G-11 | 2,500 / day | 15,000 | 220,000 | — |
| 13 | Karcher Pressure Washer K5 | Cleaning | Karachi / PECHS | 1,800 / day | 8,000 | 85,000 | — |
| 14 | Commercial Convection Oven (4-tray) | Kitchen & catering | Karachi / Gulshan-e-Iqbal | 950 / hour | 20,000 | 260,000 | Basic |
| 15 | Industrial Stand Mixer 20L | Kitchen & catering | Lahore / Model Town | 3,500 / day | 20,000 | 210,000 | Basic |
| 16 | Heat Press Machine 38×38 cm | Printing | Karachi / Saddar | 2,500 / day | 10,000 | 95,000 | — |
| 17 | JBL PA Sound System 2×1000W | Events & audio | Lahore / Gulberg | 6,000 / day | 30,000 | 420,000 | Standard |
| 18 | Projector Epson 4K + 120" Screen | Events & audio | Islamabad / Blue Area | 4,000 / day | 25,000 | 300,000 | Standard |
| 19 | Camping Kit for 4 (tent, stove, chairs) | Outdoor & camping | Peshawar / Hayatabad | 3,000 / day | 10,000 | 90,000 | — |
| 20 | Inverter AC 1.5 Ton Portable | Power & generators | Hyderabad / Latifabad | 3,500 / day | 20,000 | 230,000 | Basic |

**Images.** Reuse the 8 existing assets in `Lendly/dist/assets/` where they fit (camera, light, drill, mixer, oven, deck, press, and hero). Generate images only for products that have no fitting asset. Follow the rules in section 11.

---

## 8. Non-functional requirements

**Security**
- Every `/api/*` route uses server-derived identity and authorization helpers.
- Validate all input on the server (reuse the `marketplace.mjs` validators).
- Use parameterized SQL only.
- Rate-limit sign-up, booking, messaging and upload routes.
- Set a strict CSP; send `X-Content-Type-Options`, `Referrer-Policy` and `frame-ancestors 'none'`.
- Escape all user text in the UI (the existing `escapeText` pattern) and never set `innerHTML` from untrusted data.
- Signed URLs for private objects expire after ≤1h.
- No secrets in git or in browser code.
- Log errors without personal data.

**Money correctness**
- Use integer paisa everywhere, with no floating point. Rounding is half-up at each fee line, and the totals are checked to be consistent.
- Every state transition and its ledger entries happen in one database transaction.

**Performance and egress** (follow the `neon-postgres` skill's egress guidance)
- No `SELECT *`.
- Paginate every list.
- Cache settings, categories and cities in memory for 60s.

**Usability**
- Mobile-first: the majority of Pakistani users are on Android phones.
- Accessible: labels, focus order, keyboard use, and contrast (keep the current a11y quality).
- Clear empty, loading and error states.
- All times shown as PKT.

**Reliability**
- `/api/health` checks Postgres and storage.
- The local DNS on the developer's machine is flaky (the first lookup of a new host sometimes fails with `ENOTFOUND`). Use retries with backoff in scripts, and don't misdiagnose this as a code bug.

---

## 9. Technical decisions

- **Frontend.** Move from hand-served `dist/` to a **Vite** project (`Lendly/src` → build to `Lendly/dist`), because `@neon/auth` is an npm package and the app is outgrowing one 800-line file.
  - Keep vanilla JS modules (no framework needed) unless you judge a light framework clearly reduces risk; if you add one, explain why in the README.
  - Use hash routing or the History API with a server fallback to `index.html`.
  - Keep the existing visual design and CSS as the base.
  - `npm run build` must become a real build.
- **API.** Keep the Node server (`serve.mjs` plus `server/`), `pg` on the pooled URL, and the Files SDK on Neon buckets. Split routes into modules: auth, listings, bookings, payments, protection, reviews, messages, admin. Use `pg` directly or Drizzle, but not both; if you introduce Drizzle, it owns the schema and migrations from then on (see the skill).
- **Hosting.** GitHub Pages cannot run the API. Recommend one option to the user and set it up only after they agree: the whole Node server on a single host (Render, Railway, Fly.io or a VPS), or the API as a Neon Function (load `neon-functions` and check availability for this project) with the static site on a CDN. Update or remove `deploy-pages.yml` accordingly.
- **Env.** Document every variable in `Lendly/.env.example` with placeholder values only: Neon's, the payment gateway's, `PAYMENTS_MODE`, and `HIGGSFIELD_API_KEY`.

---

## 10. Testing and definition of done

- Unit tests (`node --test`) for:
  - pricing and fees for every rate unit, with and without protection and with each payer;
  - cancellation refunds for each policy;
  - ledger balance;
  - booking state transitions, including illegal transitions being rejected;
  - phone and CNIC validation.
- Extend `scripts/smoke.mjs` into an end-to-end script that runs against the **dev branch** with a running server and covers:
  1. sign up the owner and the renter;
  2. admin verifies the owner's KYC;
  3. the owner creates a protected listing with 3 photos;
  4. the renter searches and finds it;
  5. the renter requests a booking and the owner accepts;
  6. the renter pays by bank transfer and the admin verifies; then a second booking is paid with a sandbox card;
  7. pickup and return are confirmed;
  8. a claim is filed and partially approved;
  9. the booking completes, the payout is created and marked paid;
  10. both parties leave reviews;
  11. the ledger balances.

  Also check that the server returns **401/403** when a user touches someone else's listing, booking, KYC file or the admin routes.
- Manually check the main flows in a real browser at a phone width and at desktop width. Report anything you couldn't check.
- **Done when:**
  - `npm run build`, `npm test` and `npm run test:e2e` all pass on the dev branch;
  - the seed shows 20 listings with photos;
  - the README explains setup, env, migration, seed, demo accounts, fee settings, the protection-plan caveat, hosting, and which payment parts are sandbox or mock.

---

## 11. Rules for generating images with Higgsfield

- An API key is stored in a local file the owner provided (outside the repo; ask for its path).
  - Read it only at the moment you generate images, and pass it to the script through the `HIGGSFIELD_API_KEY` env var.
  - **Never print it, log it, commit it, copy it into the repo or `.env.example`, or send it anywhere except Higgsfield's API.**
- Generate only what is necessary: products in the 20-item seed that have no suitable existing asset.
- Look up Higgsfield's current image models and pricing and use the **cheapest image model** that gives a clean product photo. Generate one image per product, at the lowest resolution that looks sharp on a listing card (about 1024px on the long side). Don't do retries for style.
- **Before generating, tell the user how many images you'll make, which model, and the estimated cost, and wait for a yes.**
- Use a consistent prompt style: "Product photo of <item>, on a plain light-grey background, soft studio lighting, no people, no text, no logos".
- Convert the images to WebP and upload them to the `uploads` bucket through the seed script. Don't commit large binaries unless they are small (under 150 KB) WebP files in `dist/assets`.
- **Brand logos.** Avoid prompting for brand logos. Brand names may appear in listing titles because owners list real products, but the generated images must not show trademarked logos.

---

## 12. Working method

1. **Ask the section 14 questions first.** Then make a short plan and confirm it with the user.
2. **Work on the Neon `dev` branch** (`neon checkout dev --create` writes its env into `.env.local`). Run migrations and the seed there. Touch `production` only when the user approves, and run the migrations there through `npm run migrate`.
3. **Build in vertical slices**, each ending with passing tests:
   1. auth and profiles
   2. listings with multi-photo
   3. search
   4. booking lifecycle
   5. payments: bank transfer, then card
   6. ledger and payouts
   7. Lendly Protect and claims
   8. reviews
   9. messaging and notifications
   10. admin
   11. seed and images
   12. hosting
4. **Commit after each slice** on a feature branch (not `main`), with clear messages. Do not push or open a pull request unless the user asks.
5. **Report honestly at the end:**
   - what's built;
   - the exact test output;
   - what is sandbox or mock;
   - what you couldn't verify;
   - what the user must do before real launch (merchant account, SECP-compliant insurer partner, custom SMTP, tax confirmation, terms and privacy policy reviewed by a lawyer, production hosting).

---

## 13. Out of scope for the MVP

- Native mobile apps.
- Real-time chat over WebSockets.
- Automated bank payouts through an API.
- SMS or WhatsApp delivery.
- Multi-currency.
- Dynamic pricing.
- Delivery logistics integration.
- Urdu translation (prepare for it, don't do it).
- Loyalty or referral programs.

---

## 14. Questions to ask the user before starting

1. **Card gateway:** which one do you have or plan to use (Safepay, PayFast, JazzCash, Easypaisa, a bank gateway)? Can you provide sandbox credentials? Otherwise the build ships with a clearly labeled mock card provider.
2. **Lendly's bank details** to show for transfers (account title, bank, IBAN, Raast ID). Placeholders are fine for now.
3. **Fees:** confirm the defaults (10% owner commission, 5% renter service fee) and the protection plan rates, or give your own.
4. **Old data:** may the existing `listings` and `rentals` tables and their data be dropped and replaced, or must they be migrated?
5. **Hosting:** one Node host (Render, Railway, Fly.io or a VPS) or Neon Functions? Do you have a domain?
6. **Cities:** launch in all 8 listed cities, or Karachi only, with the others "coming soon"?
7. **Images:** approve the image-generation count and cost estimate when shown (section 11).
