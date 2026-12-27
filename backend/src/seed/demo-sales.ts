import { randomUUID } from 'node:crypto';
import { withTransaction, type Pool, type Tx } from '../shared/db.js';
import type { TierCode } from '../shared/types.js';
import { createEvent, type EventSeed } from './seed.js';

/** Owns the tickets that are already taken. Nobody can sign in as this user. */
const DEMO_USER = 'demo-sales';
/** The database requires a total above 0, but the real one is known only once tickets are taken. */
const PLACEHOLDER_TOTAL_CENTS = 1;

type DemoStatus = 'confirmed' | 'held';
type Quantities = Partial<Record<TierCode, number>>;

interface DemoEvent extends EventSeed {
  sold?: Quantities;
  /** Reserved but not paid for. */
  held?: Quantities;
}

/** Concerts that show what the list looks like as tickets run out. */
const DEMO_EVENTS: DemoEvent[] = [
  {
    id: 'a3d5c7e9-1b2f-4a68-8c0d-4e6f8a1b3c57',
    name: 'Velvet Static',
    venue: 'Foundry Hall, Berlin',
    startsAt: '2027-03-20T19:00:00Z',
    timeZone: 'Europe/Berlin',
    sold: { VIP: 20, FRONT_ROW: 50, GA: 500 },
  },
  {
    id: 'b6e8f0a2-4c5d-4b79-9d1e-5f7a9b2c4d68',
    name: 'Copper Skies',
    venue: 'Prairie Pavilion, Denver',
    startsAt: '2027-04-10T02:00:00Z',
    timeZone: 'America/Denver',
    sold: { VIP: 20, FRONT_ROW: 50, GA: 497 },
  },
  {
    id: 'c7f9a1b3-5d6e-4c8a-8e2f-6a8b0c3d5e79',
    name: 'Glass Harbour',
    venue: 'Quayside Theatre, Oslo',
    startsAt: '2027-04-24T18:00:00Z',
    timeZone: 'Europe/Oslo',
    sold: { VIP: 20, FRONT_ROW: 44, GA: 490 },
    held: { FRONT_ROW: 6, GA: 10 },
  },
  {
    id: 'd8a0b2c4-6e7f-4d9b-9f3a-7b9c1d4e6f80',
    name: 'Saffron Drums',
    venue: 'Garden Amphitheatre, Mumbai',
    startsAt: '2027-05-15T14:00:00Z',
    timeZone: 'Asia/Kolkata',
    sold: { VIP: 14, FRONT_ROW: 50, GA: 180 },
    held: { VIP: 6 },
  },
];

/**
 * Creates the concerts and takes their tickets. Running it again changes nothing, unless the demo
 * bookings were deleted: then it takes the tickets that are still free.
 */
export async function seedDemoSales(pool: Pool): Promise<void> {
  await withTransaction(pool, async (tx) => {
    for (const event of DEMO_EVENTS) {
      await createEvent(tx, event);
      if (event.sold) await takeTickets(tx, event.id, 'confirmed', event.sold);
      if (event.held) await takeTickets(tx, event.id, 'held', event.held);
    }
  });
}

/** Records one booking that owns the given tickets, or as many of them as are still free. */
async function takeTickets(
  tx: Tx,
  eventId: string,
  status: DemoStatus,
  quantities: Quantities,
): Promise<void> {
  const bookingId = await insertBooking(tx, eventId, status);
  if (!bookingId) return;

  let totalCents = 0;
  for (const [tier, quantity] of Object.entries(quantities)) {
    totalCents += await takeTier(tx, { bookingId, eventId, status, tier, quantity });
  }
  if (totalCents === 0) {
    // Real buyers already have every ticket.
    await tx.query('DELETE FROM bookings WHERE id = $1', [bookingId]);
    return;
  }

  await tx.query('UPDATE bookings SET total_cents = $2 WHERE id = $1', [bookingId, totalCents]);
  if (status === 'confirmed') await insertPayment(tx, bookingId, totalCents);
}

/** Returns the new booking's ID, or null if it was created earlier or by another server. */
async function insertBooking(
  tx: Tx,
  eventId: string,
  status: DemoStatus,
): Promise<string | null> {
  const bookingId = randomUUID();
  // The unique key means only one server creates each booking.
  // The holds last until the concert, or the example would be gone after five minutes.
  const created = await tx.query(
    `INSERT INTO bookings (id, user_id, event_id, status, total_cents, idempotency_key, request_hash, expires_at)
     SELECT $1, $2, id, $4, $6, $5, 'demo', starts_at FROM events WHERE id = $3
     ON CONFLICT DO NOTHING`,
    [bookingId, DEMO_USER, eventId, status, `${eventId}:${status}`, PLACEHOLDER_TOTAL_CENTS],
  );
  return created.rowCount === 0 ? null : bookingId;
}

interface TierToTake {
  bookingId: string;
  eventId: string;
  status: DemoStatus;
  tier: string;
  quantity: number;
}

/** Gives a booking its tickets in one tier, and returns what they cost together. */
async function takeTier(
  tx: Tx,
  { bookingId, eventId, status, tier, quantity }: TierToTake,
): Promise<number> {
  // The tickets are chosen once, in a CTE. Inside `WHERE id IN (...)` the database may run the
  // LIMIT query again for every ticket, and then it takes more tickets than the limit.
  const taken = await tx.query(
    `WITH chosen AS MATERIALIZED (
       SELECT id FROM tickets WHERE event_id = $3 AND tier_code = $4 AND status = 'available'
       ORDER BY row_label, seat_no LIMIT $5 FOR UPDATE SKIP LOCKED)
     UPDATE tickets SET status = $1, booking_id = $2 FROM chosen WHERE tickets.id = chosen.id`,
    [status === 'confirmed' ? 'sold' : 'held', bookingId, eventId, tier, quantity],
  );
  if (!taken.rowCount) return 0;

  const { rows } = await tx.query<{ costCents: number }>(
    `INSERT INTO booking_items (booking_id, tier_code, quantity, unit_price_cents)
     SELECT $1, code, $4, price_cents FROM tiers WHERE event_id = $2 AND code = $3
     RETURNING quantity * unit_price_cents AS "costCents"`,
    [bookingId, eventId, tier, taken.rowCount],
  );
  return rows[0]!.costCents;
}

async function insertPayment(tx: Tx, bookingId: string, amountCents: number): Promise<void> {
  await tx.query(
    `INSERT INTO payments (id, booking_id, idempotency_key, amount_cents, simulated_outcome, status)
     VALUES ($1, $2, 'demo', $3, 'success', 'succeeded')`,
    [randomUUID(), bookingId, amountCents],
  );
}
