CREATE TABLE events (
  id        uuid PRIMARY KEY,
  name      text NOT NULL,
  venue     text NOT NULL,
  starts_at timestamptz NOT NULL
);

CREATE TABLE tiers (
  event_id    uuid NOT NULL REFERENCES events (id),
  code        text NOT NULL CHECK (code IN ('VIP', 'FRONT_ROW', 'GA')),
  price_cents integer NOT NULL CHECK (price_cents > 0),
  is_numbered boolean NOT NULL,
  PRIMARY KEY (event_id, code)
);

CREATE TABLE bookings (
  id              uuid PRIMARY KEY,
  user_id         text NOT NULL,
  event_id        uuid NOT NULL REFERENCES events (id),
  status          text NOT NULL CHECK (status IN ('held', 'confirmed', 'expired', 'cancelled')),
  total_cents     integer NOT NULL CHECK (total_cents > 0),
  idempotency_key text NOT NULL,
  request_hash    text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  -- A retried request finds the original booking instead of creating another.
  CONSTRAINT bookings_idempotency_key UNIQUE (user_id, idempotency_key)
);

-- One active hold per user and event, even when two tabs submit at the same moment.
CREATE UNIQUE INDEX bookings_one_active_hold ON bookings (user_id, event_id) WHERE status = 'held';
CREATE INDEX bookings_expiring ON bookings (expires_at) WHERE status = 'held';

CREATE TABLE booking_items (
  booking_id       uuid NOT NULL REFERENCES bookings (id),
  tier_code        text NOT NULL,
  quantity         integer NOT NULL CHECK (quantity > 0),
  unit_price_cents integer NOT NULL CHECK (unit_price_cents > 0),
  PRIMARY KEY (booking_id, tier_code)
);

-- One row per ticket, so "who owns this ticket?" always has exactly one answer.
CREATE TABLE tickets (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id   uuid NOT NULL,
  tier_code  text NOT NULL,
  row_label  text NOT NULL,
  seat_no    integer NOT NULL CHECK (seat_no > 0),
  status     text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'held', 'sold')),
  booking_id uuid REFERENCES bookings (id),
  FOREIGN KEY (event_id, tier_code) REFERENCES tiers (event_id, code),
  UNIQUE (event_id, tier_code, row_label, seat_no),
  -- A ticket that is not available always has an owner, and an available one never does.
  CONSTRAINT tickets_owner_matches_status CHECK ((status = 'available') = (booking_id IS NULL))
);

CREATE INDEX tickets_available ON tickets (event_id, tier_code, row_label, seat_no)
  WHERE status = 'available';
CREATE INDEX tickets_by_booking ON tickets (booking_id);

CREATE TABLE payments (
  id                uuid PRIMARY KEY,
  booking_id        uuid NOT NULL REFERENCES bookings (id),
  idempotency_key   text NOT NULL,
  amount_cents      integer NOT NULL CHECK (amount_cents > 0),
  simulated_outcome text NOT NULL CHECK (simulated_outcome IN ('success', 'failure')),
  status            text NOT NULL CHECK (status IN ('processing', 'succeeded', 'failed', 'refunded')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, idempotency_key)
);

-- A booking can have many failed attempts but only one payment that is running or has succeeded.
CREATE UNIQUE INDEX payments_one_live ON payments (booking_id)
  WHERE status IN ('processing', 'succeeded');
