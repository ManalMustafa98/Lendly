-- Listings added by equipment owners, and rental requests made against any listing.
-- Seeded demo listings live in dist/marketplace.mjs, so rentals.listing_id is text, not a foreign key.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE listings (
  id uuid PRIMARY KEY,
  owner_email text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  category text NOT NULL,
  area text NOT NULL,
  rate integer NOT NULL CHECK (rate BETWEEN 1 AND 100000000),
  unit text NOT NULL CHECK (unit IN ('hour', 'day')),
  available_from timestamptz NOT NULL,
  available_to timestamptz NOT NULL,
  image_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (available_to - available_from >= interval '1 hour')
);

CREATE INDEX listings_created_at_idx ON listings (created_at DESC);

CREATE TABLE rentals (
  id uuid PRIMARY KEY,
  listing_id text NOT NULL,
  listing_name text NOT NULL,
  user_email text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  charged_units integer NOT NULL CHECK (charged_units > 0),
  total bigint NOT NULL CHECK (total > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  -- The database, not the browser, guarantees one rental per listing per time slot.
  CONSTRAINT rentals_no_overlap EXCLUDE USING gist (listing_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
);
