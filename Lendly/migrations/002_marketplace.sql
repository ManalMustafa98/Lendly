-- Lendly MVP schema: multi-user marketplace, bookings, payments to Lendly, ledger, payouts,
-- Lendly Protect claims, reviews, messages, notifications, admin.
-- Replaces the prototype tables from 001 (the user approved dropping them).
-- Money columns are bigint paisa. Identity comes from Neon Auth (neon_auth schema); user ids are its uuids.

DROP TABLE IF EXISTS rentals;
DROP TABLE IF EXISTS listings;

CREATE TABLE profiles (
  user_id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 120),
  phone text CHECK (phone ~ '^\+923[0-9]{9}$'),
  city text,
  bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 1000),
  is_admin boolean NOT NULL DEFAULT false,
  suspended boolean NOT NULL DEFAULT false,
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected')),
  cnic_last4 text CHECK (cnic_last4 ~ '^[0-9]{4}$'),
  payout_method text CHECK (payout_method IN ('bank', 'jazzcash', 'easypaisa')),
  payout_account_title text CHECK (char_length(payout_account_title) <= 120),
  payout_bank_name text CHECK (char_length(payout_bank_name) <= 120),
  payout_account text CHECK (char_length(payout_account) <= 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kyc_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (user_id) ON DELETE CASCADE,
  cnic_last4 text NOT NULL CHECK (cnic_last4 ~ '^[0-9]{4}$'),
  front_key text NOT NULL,
  back_key text NOT NULL,
  selfie_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reason text,
  reviewed_by uuid REFERENCES profiles (user_id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kyc_submissions_status_idx ON kyc_submissions (status, created_at);
CREATE INDEX kyc_submissions_user_idx ON kyc_submissions (user_id);

CREATE TABLE platform_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES profiles (user_id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES profiles (user_id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  category text NOT NULL,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  brand_model text NOT NULL DEFAULT '' CHECK (char_length(brand_model) <= 120),
  condition text NOT NULL DEFAULT 'good' CHECK (condition IN ('new', 'like_new', 'good', 'fair')),
  included text[] NOT NULL DEFAULT '{}',
  tags text NOT NULL DEFAULT '' CHECK (char_length(tags) <= 300),
  city text NOT NULL,
  area text NOT NULL,
  pickup_address text NOT NULL DEFAULT '' CHECK (char_length(pickup_address) <= 300),
  hourly_rate bigint CHECK (hourly_rate > 0),
  daily_rate bigint CHECK (daily_rate > 0),
  weekly_rate bigint CHECK (weekly_rate > 0),
  min_hours integer NOT NULL DEFAULT 1 CHECK (min_hours >= 1),
  max_hours integer CHECK (max_hours IS NULL OR max_hours >= min_hours),
  deposit bigint NOT NULL DEFAULT 0 CHECK (deposit >= 0),
  replacement_value bigint NOT NULL CHECK (replacement_value > 0),
  pickup_available boolean NOT NULL DEFAULT true,
  delivery_available boolean NOT NULL DEFAULT false,
  delivery_fee bigint NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  delivery_note text NOT NULL DEFAULT '' CHECK (char_length(delivery_note) <= 300),
  instant_book boolean NOT NULL DEFAULT false,
  cancellation_policy text NOT NULL DEFAULT 'moderate' CHECK (cancellation_policy IN ('flexible', 'moderate', 'strict')),
  rules text NOT NULL DEFAULT '' CHECK (char_length(rules) <= 2000),
  protection_plan text CHECK (protection_plan IN ('basic', 'standard', 'premium')),
  protection_payer text CHECK (protection_payer IN ('owner', 'renter')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'paused', 'rejected', 'archived')),
  status_reason text,
  search tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', title || ' ' || brand_model || ' ' || category || ' ' || tags || ' ' || description)
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(hourly_rate, daily_rate, weekly_rate) IS NOT NULL),
  CHECK ((protection_plan IS NULL) = (protection_payer IS NULL)),
  CHECK (pickup_available OR delivery_available)
);
CREATE INDEX listings_browse_idx ON listings (status, city, category, created_at DESC);
CREATE INDEX listings_owner_idx ON listings (owner_id, created_at DESC);
CREATE INDEX listings_search_idx ON listings USING gin (search);

CREATE TABLE listing_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  object_key text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX listing_photos_listing_idx ON listing_photos (listing_id, position);

CREATE TABLE listing_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CONSTRAINT listing_blocks_no_overlap EXCLUDE USING gist (listing_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
);

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  listing_id uuid NOT NULL REFERENCES listings (id),
  renter_id uuid NOT NULL REFERENCES profiles (user_id),
  owner_id uuid NOT NULL REFERENCES profiles (user_id),
  listing_title text NOT NULL,
  status text NOT NULL CHECK (status IN ('requested', 'accepted', 'payment_pending', 'confirmed', 'active',
    'returned', 'in_dispute', 'completed', 'declined', 'expired', 'cancelled')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  unit text NOT NULL CHECK (unit IN ('hour', 'day', 'week')),
  amount integer NOT NULL CHECK (amount > 0),
  delivery boolean NOT NULL DEFAULT false,
  rate bigint NOT NULL CHECK (rate > 0),
  subtotal bigint NOT NULL CHECK (subtotal > 0),
  delivery_fee bigint NOT NULL CHECK (delivery_fee >= 0),
  service_fee bigint NOT NULL CHECK (service_fee >= 0),
  commission bigint NOT NULL CHECK (commission >= 0),
  tax bigint NOT NULL CHECK (tax >= 0),
  premium bigint NOT NULL CHECK (premium >= 0),
  premium_payer text CHECK (premium_payer IN ('owner', 'renter')),
  protection_plan text CHECK (protection_plan IN ('basic', 'standard', 'premium')),
  protection_terms jsonb,
  replacement_value bigint NOT NULL,
  deposit bigint NOT NULL CHECK (deposit >= 0),
  renter_total bigint NOT NULL CHECK (renter_total > 0),
  owner_payout bigint NOT NULL,
  rates jsonb NOT NULL,
  cancellation_policy text NOT NULL,
  renter_note text NOT NULL DEFAULT '' CHECK (char_length(renter_note) <= 1000),
  status_reason text,
  cancelled_by text CHECK (cancelled_by IN ('renter', 'owner', 'admin', 'system')),
  accepted_at timestamptz,
  paid_at timestamptz,
  picked_up_at timestamptz,
  returned_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (renter_id <> owner_id),
  -- Only bookings that still hold the slot block other bookings.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (listing_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
    WHERE (status IN ('requested', 'accepted', 'payment_pending', 'confirmed', 'active'))
);
CREATE INDEX bookings_renter_idx ON bookings (renter_id, created_at DESC);
CREATE INDEX bookings_owner_idx ON bookings (owner_id, created_at DESC);
CREATE INDEX bookings_listing_idx ON bookings (listing_id, starts_at);
CREATE INDEX bookings_status_idx ON bookings (status, updated_at);

CREATE TABLE booking_events (
  id bigserial PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  actor_id uuid REFERENCES profiles (user_id),
  from_status text,
  to_status text NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_events_booking_idx ON booking_events (booking_id, id);

CREATE TABLE booking_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('handover', 'return')),
  party text NOT NULL CHECK (party IN ('owner', 'renter')),
  user_id uuid NOT NULL REFERENCES profiles (user_id),
  items jsonb NOT NULL DEFAULT '{}',
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, stage, party)
);

CREATE TABLE booking_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('handover', 'return')),
  uploaded_by uuid NOT NULL REFERENCES profiles (user_id),
  object_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_photos_booking_idx ON booking_photos (booking_id);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings (id),
  payer_id uuid NOT NULL REFERENCES profiles (user_id),
  method text NOT NULL CHECK (method IN ('card', 'bank_transfer')),
  status text NOT NULL CHECK (status IN ('initiated', 'pending_verification', 'succeeded', 'failed', 'cancelled')),
  amount bigint NOT NULL CHECK (amount > 0),
  reference text NOT NULL UNIQUE,
  provider text NOT NULL,
  provider_ref text UNIQUE,
  card_last4 text CHECK (card_last4 ~ '^[0-9]{4}$'),
  sender_name text CHECK (char_length(sender_name) <= 120),
  transfer_txn_id text CHECK (char_length(transfer_txn_id) <= 80),
  receipt_key text,
  review_reason text,
  reviewed_by uuid REFERENCES profiles (user_id),
  raw jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_booking_idx ON payments (booking_id, created_at DESC);
CREATE INDEX payments_status_idx ON payments (status, created_at);
-- At most one successful payment per booking.
CREATE UNIQUE INDEX payments_one_success_idx ON payments (booking_id) WHERE status = 'succeeded';

-- Double-entry ledger. Debits are positive, credits negative; every txn_id sums to zero.
CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  txn_id uuid NOT NULL,
  booking_id uuid REFERENCES bookings (id),
  account text NOT NULL CHECK (account IN ('cash', 'owner_payable', 'refunds_payable', 'deposits_held',
    'protection_pool', 'revenue_commission', 'revenue_service_fee', 'tax_payable')),
  amount bigint NOT NULL CHECK (amount <> 0),
  memo text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_txn_idx ON ledger_entries (txn_id);
CREATE INDEX ledger_entries_booking_idx ON ledger_entries (booking_id, account);
CREATE INDEX ledger_entries_account_idx ON ledger_entries (account, created_at);

CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES profiles (user_id),
  booking_id uuid NOT NULL UNIQUE REFERENCES bookings (id),
  amount bigint NOT NULL CHECK (amount >= 0),
  destination jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  reference text,
  paid_by uuid REFERENCES profiles (user_id),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payouts_owner_idx ON payouts (owner_id, created_at DESC);
CREATE INDEX payouts_status_idx ON payouts (status, created_at);

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings (id),
  renter_id uuid NOT NULL REFERENCES profiles (user_id),
  amount bigint NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed')),
  reference text,
  processed_by uuid REFERENCES profiles (user_id),
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_status_idx ON refunds (status, created_at);
CREATE INDEX refunds_renter_idx ON refunds (renter_id);

CREATE TABLE claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings (id),
  filed_by uuid NOT NULL REFERENCES profiles (user_id),
  kind text NOT NULL CHECK (kind IN ('damage', 'renter_issue')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 3000),
  amount_claimed bigint NOT NULL CHECK (amount_claimed > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'rejected')),
  response_text text CHECK (char_length(response_text) <= 3000),
  responded_at timestamptz,
  decision_note text,
  approved_amount bigint NOT NULL DEFAULT 0 CHECK (approved_amount >= 0),
  from_deposit bigint NOT NULL DEFAULT 0 CHECK (from_deposit >= 0),
  from_protection bigint NOT NULL DEFAULT 0 CHECK (from_protection >= 0),
  refund_to_renter bigint NOT NULL DEFAULT 0 CHECK (refund_to_renter >= 0),
  decided_by uuid REFERENCES profiles (user_id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX claims_one_open_idx ON claims (booking_id) WHERE status = 'open';
CREATE INDEX claims_status_idx ON claims (status, created_at);

CREATE TABLE claim_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES claims (id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES profiles (user_id),
  object_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX claim_evidence_claim_idx ON claim_evidence (claim_id);

CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings (id),
  author_id uuid NOT NULL REFERENCES profiles (user_id),
  subject_id uuid NOT NULL REFERENCES profiles (user_id),
  listing_id uuid REFERENCES listings (id),
  direction text NOT NULL CHECK (direction IN ('renter_to_owner', 'owner_to_renter')),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, author_id)
);
CREATE INDEX reviews_listing_idx ON reviews (listing_id, created_at DESC);
CREATE INDEX reviews_subject_idx ON reviews (subject_id, created_at DESC);

CREATE TABLE messages (
  id bigserial PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES profiles (user_id),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_booking_idx ON messages (booking_id, id);

CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles (user_id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  link text NOT NULL DEFAULT '',
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);

CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES profiles (user_id),
  listing_id uuid REFERENCES listings (id),
  reported_user_id uuid REFERENCES profiles (user_id),
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolution text,
  resolved_by uuid REFERENCES profiles (user_id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (listing_id IS NOT NULL OR reported_user_id IS NOT NULL)
);
CREATE INDEX reports_status_idx ON reports (status, created_at);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES profiles (user_id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity, entity_id, id DESC);
