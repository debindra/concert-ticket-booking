import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll } from 'vitest';
import { loadConfig } from '../src/shared/config.js';
import { createPool, type Tx } from '../src/shared/db.js';
import { DEMO_EVENT_ID, seed } from '../src/seed/seed.js';
import { TEST_DATABASE_URL } from './test-database.js';

export const testConfig = loadConfig({ DATABASE_URL: TEST_DATABASE_URL, LOG_LEVEL: 'silent' });
export const testPool = createPool(testConfig);

afterAll(() => testPool.end());

/** Empties every table and puts the original stock back. */
export async function resetDb(): Promise<void> {
  await testPool.query('TRUNCATE payments, booking_items, tickets, bookings, tiers, events CASCADE');
  await seed(testPool);
}

export type Item = { tier: string; quantity: number };

/** Sends a hold request. Each call is a new request unless a key is given. */
export function hold(
  app: FastifyInstance,
  items: Item[],
  options: { user?: string; key?: string; eventId?: string } = {},
) {
  return app.inject({
    method: 'POST',
    url: '/api/bookings',
    headers: {
      'x-user-id': options.user ?? 'asha',
      'idempotency-key': options.key ?? randomUUID(),
    },
    payload: { eventId: options.eventId ?? DEMO_EVENT_ID, items },
  });
}

/** Leaves only these VIP seats on sale, written like "A3", by deleting the others. */
export async function leaveVipSeats(...seats: string[]): Promise<void> {
  await testPool.query(
    `DELETE FROM tickets WHERE tier_code = 'VIP' AND row_label || seat_no <> ALL ($1)`,
    [seats],
  );
}

/** Runs `fn` in a transaction that is always rolled back. */
export async function inRolledBackTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await testPool.connect();
  try {
    await tx.query("BEGIN; SET LOCAL lock_timeout = '500ms'");
    return await fn(tx);
  } finally {
    await tx.query('ROLLBACK');
    tx.release();
  }
}

export async function countRows(fromAndWhere: string): Promise<number> {
  const { rows } = await testPool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM ${fromAndWhere}`,
  );
  return rows[0]!.count;
}

/** Moves the demo concert into the past. */
export async function startDemoEvent(): Promise<void> {
  await testPool.query("UPDATE events SET starts_at = now() - interval '1 minute' WHERE id = $1", [
    DEMO_EVENT_ID,
  ]);
}

/** Moves a booking's deadline into the past, as if five minutes had gone by. */
export async function passDeadline(bookingId: string): Promise<void> {
  await testPool.query(
    "UPDATE bookings SET expires_at = now() - interval '1 second' WHERE id = $1",
    [bookingId],
  );
}
