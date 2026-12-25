import { randomUUID } from 'node:crypto';
import { withTransaction, type Pool, type Tx } from './db.js';
import { createConcert, type ConcertSeed } from './seed.js';
import type { TierCode } from './types.js';

/** Owns the tickets that are already taken. Nobody can sign in as this user. */
const DEMO_USER = 'demo-sales';

type Quantities = Partial<Record<TierCode, number>>;

interface DemoConcert extends ConcertSeed {
  sold?: Quantities;
  /** Reserved but not paid for. */
  held?: Quantities;
}

/** Concerts that show what the list looks like as tickets run out. */
const DEMO_CONCERTS: DemoConcert[] = [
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
    for (const concert of DEMO_CONCERTS) {
      await createConcert(tx, concert);
      if (concert.sold) await takeTickets(tx, concert.id, 'confirmed', concert.sold);
      if (concert.held) await takeTickets(tx, concert.id, 'held', concert.held);
    }
  });
}

async function takeTickets(
  tx: Tx,
  eventId: string,
  status: 'confirmed' | 'held',
  quantities: Quantities,
): Promise<void> {
  const bookingId = randomUUID();
  // The unique key means only one server creates each booking. The total is filled in below.
  // The holds last until the concert, or the example would be gone after five minutes.
  const created = await tx.query(
    `INSERT INTO bookings (id, user_id, event_id, status, total_cents, idempotency_key, request_hash, expires_at)
     SELECT $1, $2, id, $4, 1, $5, 'demo', starts_at FROM events WHERE id = $3
     ON CONFLICT DO NOTHING`,
    [bookingId, DEMO_USER, eventId, status, `${eventId}:${status}`],
  );
  if (created.rowCount === 0) return;

  for (const [tier, quantity] of Object.entries(quantities)) {
    const taken = await tx.query(
      `UPDATE tickets SET status = $1, booking_id = $2 WHERE id IN (
         SELECT id FROM tickets WHERE event_id = $3 AND tier_code = $4 AND status = 'available'
         ORDER BY row_label, seat_no LIMIT $5 FOR UPDATE SKIP LOCKED)`,
      [status === 'confirmed' ? 'sold' : 'held', bookingId, eventId, tier, quantity],
    );
    if (!taken.rowCount) continue;
    await tx.query(
      `INSERT INTO booking_items (booking_id, tier_code, quantity, unit_price_cents)
       SELECT $1, code, $4, price_cents FROM tiers WHERE event_id = $2 AND code = $3`,
      [bookingId, eventId, tier, taken.rowCount],
    );
  }

  const total = await tx.query(
    `UPDATE bookings SET total_cents = items.total
     FROM (SELECT SUM(quantity * unit_price_cents) AS total FROM booking_items WHERE booking_id = $1) AS items
     WHERE id = $1 AND items.total IS NOT NULL`,
    [bookingId],
  );
  if (total.rowCount === 0) {
    // Real buyers already have every ticket.
    await tx.query('DELETE FROM bookings WHERE id = $1', [bookingId]);
  } else if (status === 'confirmed') {
    await tx.query(
      `INSERT INTO payments (id, booking_id, idempotency_key, amount_cents, simulated_outcome, status)
       SELECT $1, id, 'demo', total_cents, 'success', 'succeeded' FROM bookings WHERE id = $2`,
      [randomUUID(), bookingId],
    );
  }
}
