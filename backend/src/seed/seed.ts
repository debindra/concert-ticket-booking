import { withTransaction, type Pool, type Tx } from '../shared/db.js';
import type { TierCode } from '../shared/types.js';

export const DEMO_EVENT_ID = '5b0c1f5e-7c1b-4d43-9a53-0d6f3f0c2a11';

interface TierSeed {
  code: TierCode;
  priceCents: number;
  isNumbered: boolean;
  rows: string[];
  seatsPerRow: number;
}

export interface EventSeed {
  id: string;
  name: string;
  venue: string;
  startsAt: string;
  timeZone: string;
}

const TIERS: TierSeed[] = [
  { code: 'VIP', priceCents: 10_000, isNumbered: true, rows: ['A', 'B'], seatsPerRow: 10 },
  { code: 'FRONT_ROW', priceCents: 5_000, isNumbered: true, rows: ['C', 'D'], seatsPerRow: 25 },
  { code: 'GA', priceCents: 1_000, isNumbered: false, rows: ['GA'], seatsPerRow: 500 },
];

/** Concerts around the world. Every one has the same tiers, prices and stock. */
const EVENTS: EventSeed[] = [
  {
    id: DEMO_EVENT_ID,
    name: 'Neon Nights Live',
    venue: 'Riverside Arena, London',
    startsAt: '2027-03-13T19:30:00Z',
    timeZone: 'Europe/London',
  },
  {
    id: '8f2a6c1e-3b7d-4e59-a1c4-2d9e7b6f0a32',
    name: 'Midnight Strings',
    venue: 'Harbour Hall, Sydney',
    startsAt: '2027-04-02T09:00:00Z',
    timeZone: 'Australia/Sydney',
  },
  {
    id: 'c41d9e7a-52b8-4f06-9d3e-7a1b8c2f5e64',
    name: 'Desert Echoes',
    venue: 'Canyon Stage, Austin',
    startsAt: '2027-04-18T01:00:00Z',
    timeZone: 'America/Chicago',
  },
  {
    id: '2e7b4a90-6c1f-4d38-b5a2-9f0e3d7c8b15',
    name: 'Paper Lanterns',
    venue: 'Lantern Dome, Tokyo',
    startsAt: '2027-05-08T10:00:00Z',
    timeZone: 'Asia/Tokyo',
  },
];

/** Creates the concerts. Running it again changes nothing, so existing bookings are safe. */
export async function seed(pool: Pool): Promise<void> {
  await withTransaction(pool, async (tx) => {
    for (const event of EVENTS) await createEvent(tx, event);
  });
}

/** Creates a concert with all its tickets on sale, or does nothing if it exists. */
export async function createEvent(tx: Tx, event: EventSeed): Promise<void> {
  await tx.query(
    `INSERT INTO events (id, name, venue, starts_at, time_zone) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT DO NOTHING`,
    [event.id, event.name, event.venue, event.startsAt, event.timeZone],
  );
  for (const tier of TIERS) {
    await tx.query(
      `INSERT INTO tiers (event_id, code, price_cents, is_numbered)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [event.id, tier.code, tier.priceCents, tier.isNumbered],
    );
    await tx.query(
      `INSERT INTO tickets (event_id, tier_code, row_label, seat_no)
       SELECT $1, $2, row_label, seat_no
       FROM unnest($3::text[]) AS row_label, generate_series(1, $4::int) AS seat_no
       ORDER BY row_label, seat_no
       ON CONFLICT DO NOTHING`,
      [event.id, tier.code, tier.rows, tier.seatsPerRow],
    );
  }
}
