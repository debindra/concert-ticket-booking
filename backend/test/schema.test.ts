import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_EVENT_ID, seed } from '../src/shared/seed.js';
import { resetDb, testPool } from './helpers.js';

const STOCK = { VIP: 20, FRONT_ROW: 50, GA: 500 };

async function countTickets(): Promise<Record<string, number>> {
  const { rows } = await testPool.query<{ tier_code: string; count: number }>(
    'SELECT tier_code, COUNT(*)::int AS count FROM tickets WHERE event_id = $1 GROUP BY tier_code',
    [DEMO_EVENT_ID],
  );
  return Object.fromEntries(rows.map((row) => [row.tier_code, row.count]));
}

async function insertHeldBooking(userId: string): Promise<string> {
  const id = randomUUID();
  await testPool.query(
    `INSERT INTO bookings (id, user_id, event_id, status, total_cents, idempotency_key, request_hash, expires_at)
     VALUES ($1, $2, $3, 'held', 1000, $4, 'hash', now() + interval '5 minutes')`,
    [id, userId, DEMO_EVENT_ID, randomUUID()],
  );
  return id;
}

async function insertPayment(bookingId: string, status: string): Promise<void> {
  await testPool.query(
    `INSERT INTO payments (id, booking_id, idempotency_key, amount_cents, simulated_outcome, status)
     VALUES ($1, $2, $3, 1000, 'success', $4)`,
    [randomUUID(), bookingId, randomUUID(), status],
  );
}

describe('database', () => {
  beforeEach(resetDb);

  it('seeds several concerts, each with 20 VIP, 50 Front Row and 500 GA tickets', async () => {
    expect(await countTickets()).toEqual(STOCK);
    const { rows } = await testPool.query('SELECT COUNT(*)::int AS count FROM events');
    expect(rows[0].count).toBe(4);
    const tickets = await testPool.query('SELECT COUNT(*)::int AS count FROM tickets');
    expect(tickets.rows[0].count).toBe(4 * 570);
  });

  it('does not add tickets when seeded twice', async () => {
    await seed(testPool);
    expect(await countTickets()).toEqual(STOCK);
  });

  it('rejects a held ticket without a booking', async () => {
    await expect(testPool.query("UPDATE tickets SET status = 'held'")).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('rejects a second held booking for the same user and event', async () => {
    await insertHeldBooking('asha');
    await expect(insertHeldBooking('asha')).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects a second live payment for one booking but keeps failed attempts', async () => {
    const bookingId = await insertHeldBooking('asha');
    await insertPayment(bookingId, 'failed');
    await insertPayment(bookingId, 'processing');
    await expect(insertPayment(bookingId, 'processing')).rejects.toMatchObject({ code: '23505' });
  });
});
