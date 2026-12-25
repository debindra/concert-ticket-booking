import { withTransaction, type Pool } from './db.js';
import type { TierCode } from './types.js';

export const DEMO_EVENT_ID = '5b0c1f5e-7c1b-4d43-9a53-0d6f3f0c2a11';

interface TierSeed {
  code: TierCode;
  priceCents: number;
  isNumbered: boolean;
  rows: string[];
  seatsPerRow: number;
}

const TIERS: TierSeed[] = [
  { code: 'VIP', priceCents: 10_000, isNumbered: true, rows: ['A', 'B'], seatsPerRow: 10 },
  { code: 'FRONT_ROW', priceCents: 5_000, isNumbered: true, rows: ['C', 'D'], seatsPerRow: 25 },
  { code: 'GA', priceCents: 1_000, isNumbered: false, rows: ['GA'], seatsPerRow: 500 },
];

/** Creates the demo concert. Running it again changes nothing, so existing bookings are safe. */
export async function seed(pool: Pool): Promise<void> {
  await withTransaction(pool, async (tx) => {
    await tx.query(
      `INSERT INTO events (id, name, venue, starts_at)
       VALUES ($1, 'Neon Nights Live', 'Riverside Arena, London', '2027-03-13T19:30:00Z')
       ON CONFLICT DO NOTHING`,
      [DEMO_EVENT_ID],
    );
    for (const tier of TIERS) {
      await tx.query(
        `INSERT INTO tiers (event_id, code, price_cents, is_numbered)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [DEMO_EVENT_ID, tier.code, tier.priceCents, tier.isNumbered],
      );
      await tx.query(
        `INSERT INTO tickets (event_id, tier_code, row_label, seat_no)
         SELECT $1, $2, row_label, seat_no
         FROM unnest($3::text[]) AS row_label, generate_series(1, $4::int) AS seat_no
         ORDER BY row_label, seat_no
         ON CONFLICT DO NOTHING`,
        [DEMO_EVENT_ID, tier.code, tier.rows, tier.seatsPerRow],
      );
    }
  });
}
