-- Set when the user clears an ended booking from their list. The record itself is kept.
ALTER TABLE bookings ADD COLUMN cleared_at timestamptz;
