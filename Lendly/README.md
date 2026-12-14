# Lendly

Lendly is a peer-to-peer equipment rental marketplace for Pakistan: "Airbnb for equipment". Owners list cameras, tools, generators, machinery and more; renters book and pay Lendly; Lendly holds the money and the security deposit, and pays the owner after a safe return.

This is an MVP. **Payments are simulated**: the card gateway is a test gateway and the bank details are placeholders. Do not take real money with this build.

## How it works

1. **Find and book.** Search by city, area, category, dates and price. The listing shows the full price before booking.
2. **Owner accepts** within 24 hours. Instant-book listings skip this step.
3. **Renter pays Lendly** within 48 hours.
   - Card payments go through the Lendly Test Gateway.
   - Bank transfers (IBFT or Raast) need a receipt upload, which an admin then verifies.
4. **Pickup.** Owner and renter each complete a handover checklist, with optional photos.
5. **Return.** Both complete a return checklist.
   - The owner has 48 hours to file a damage claim; the renter can report a problem.
   - If no claim is filed, the booking completes automatically.
6. **Payout.**
   - The deposit is refunded and the owner payout is created; an admin sends both and records the transfer reference.
   - If there is a claim, an admin decides it. It is paid from the deposit first, then by Lendly Protect.
7. **Reviews.** Both sides review each other. A review becomes visible once both have reviewed, or after 14 days.

### Fees

Admins can change these defaults in Admin → Settings. New rates apply only to new bookings.

| | Default |
|---|---|
| Owner commission | 10% of the rental, deducted from the payout |
| Renter service fee | 5% of the rental |
| Tax on Lendly fees | 0%. Set the correct rate with your accountant |

### Lendly Protect

Owners can add a protection plan to a listing and choose who pays the fee (owner or renter).

| Plan | Fee | Covers up to | Deductible |
|---|---|---|---|
| Basic | 5% | 50% of replacement value | 15% |
| Standard | 8% | 80% | 10% |
| Premium | 12% | 100% | 5% |

Lendly Protect is labelled a protection plan, **not insurance**. Selling insurance in Pakistan needs an SECP-licensed insurer. Before launch, either partner with one or have a lawyer review the plan.

### Cancellation policies

| Policy | Full refund if cancelled | Otherwise |
|---|---|---|
| Flexible | 24 hours before pickup | 50% of the rental |
| Moderate | 5 days before | 50% of the rental |
| Strict | — | 50% if cancelled 7 days before, nothing after |

The deposit, delivery fee and any renter-paid protection fee are always refunded. If the owner or an admin cancels, the renter gets everything back.

## Architecture

| Part | Where |
|---|---|
| Frontend | Vite app in `web/` (plain ES modules, no framework), built to `dist/`, hosted on GitHub Pages |
| API | Hono app in `server/`. Runs locally through `serve.mjs` and in production as a Neon Function (`server/function.mjs`) |
| Database | Neon Postgres. Migrations are in `migrations/` |
| Sign-in | Neon Auth (Managed Better Auth). The browser sends a short-lived JWT; the API verifies it against the JWKS |
| Files | Neon Object Storage. The `uploads` bucket holds photos, receipts and evidence; the `kyc` bucket holds CNIC images (admins only). Both are private and served through short-lived signed URLs |

Code shared by the browser and the server, such as pricing, fees, refunds and validation, lives in `shared/core.mjs`.

**Money:**
- Amounts are integer paisa.
- Every payment, refund, payout and claim is posted to a double-entry ledger (`ledger_entries`); each transaction sums to zero.
- Admin → Dashboard shows the ledger health.

**Bookings:**
- `server/booking-rules.mjs` defines a state machine.
- A Postgres exclusion constraint stops double bookings.
- A sweep, run at most once a minute per process, expires stale requests and completes returned rentals.

**Privacy:**
- Only the last 4 CNIC digits are stored.
- Phone numbers are hidden in messages until the booking is paid.

## Local setup

You need Node.js 22.18 or newer (24 recommended) and the Neon CLI, signed in.

```sh
cd Lendly
npm install
neon checkout dev          # writes .env.local for the dev branch
npm run migrate            # applies migrations/*.sql
npm run seed               # demo data (dev branches only)
npm run build              # syntax checks + Vite build into dist/
npm start                  # http://127.0.0.1:8080 (API + frontend)
```

For frontend work, run `npm start` in one terminal and `npm run dev` (Vite with hot reload, which proxies `/api`) in another.

| Script | What it does |
|---|---|
| `npm test` | Unit tests: pricing, refunds, ledger, state machine, Pakistan formats |
| `npm run test:e2e` | 26 checks of the full flow over HTTP against a running server. Creates fresh users on the current branch, and refuses to run on production |
| `npm run seed -- --reset` | Empties the marketplace tables on the current dev branch and seeds again |
| `npm run make-admin -- someone@example.com` | Makes a user an admin. They must have signed in once |

### Demo accounts (development only)

`npm run seed` creates these users. It refuses the production branch unless you pass `--allow-production`, because the demo data then shows on the live site. Set `SEED_OWNER_ADMIN=1` to make the owner an admin too.

One verified owner publishes all 20 listings. Set its sign-in in `.env.local` (`SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD`, `SEED_OWNER_NAME`); it is not stored in the repo. Without those, the owner is `owner@example.com`. The other accounts use the password `LendlyDemo!2026`.

| Role | Email | City |
|---|---|---|
| Owner, verified (all 20 listings) | `SEED_OWNER_EMAIL`, or owner@example.com | Karachi |
| Renter | zara.hussain@example.com | Lahore |
| Renter | usman.raza@example.com | Karachi |
| Admin | admin@example.com | Karachi |

The seed creates:
- 20 listings across all 8 cities;
- 4 completed rentals with reviews;
- one booking at each other stage: requested, accepted, payment under review, confirmed, in use, returned, in dispute, declined and cancelled;
- one open report.

Test cards: `4242 4242 4242 4242` succeeds, `4000 0000 0000 0002` is declined. Use any future expiry date and any CVC.

## Deploying

1. **API (Neon Function).**
   - Create `.env.deploy`, which git ignores:
     ```
     ALLOWED_ORIGINS=https://<user>.github.io
     PAYMENTS_MODE=sandbox
     MOCK_GATEWAY_SECRET=<random 64 hex chars>
     ```
   - Then run:
     ```sh
     npm run migrate                         # against the target branch's .env.local
     neon deploy --branch production --env .env.deploy --no-env-pull
     neon neon-auth domain add https://<user>.github.io   # allow the site to sign in
     ```
   - The deploy prints the Function URL.
2. **Frontend (GitHub Pages).**
   - In the GitHub repository, set the Actions variables `LENDLY_API_URL` (the Function URL) and `LENDLY_AUTH_URL` (the production `NEON_AUTH_BASE_URL`).
   - Pushing to `main` runs `.github/workflows/deploy-pages.yml`, which tests, builds and publishes.

## Before a real launch

- **Payments:** connect a real gateway (for example a PSP that supports cards, JazzCash and Easypaisa) behind the provider interface in `server/routes/payments.mjs`. Set `PAYMENTS_MODE` to something other than `sandbox`, which turns off the test gateway.
- **Lendly's bank account:** replace the placeholder bank details in Admin → Settings.
- **Legal:**
  - have a lawyer review the terms (`web/src/views/pages.js`);
  - get the Lendly Protect structure checked against SECP rules;
  - confirm the tax treatment of fees.
- **Verification:** CNIC checks are manual, by admins. This is not NADRA verification.
