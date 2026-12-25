import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { releaseExpired } from '../src/modules/booking/index.js';
import {
  countRows,
  hold,
  passDeadline,
  resetDb,
  testConfig,
  testPool,
  type Item,
} from './helpers.js';

describe('under heavy competition', () => {
  beforeEach(resetDb);

  it('sells 50 tickets to exactly 50 of 500 simultaneous buyers', async () => {
    const app = buildApp({ pool: testPool, config: testConfig });
    // Each buyer is a different user, because one user may have only one active hold.
    const responses = await Promise.all(
      Array.from({ length: 500 }, (_, i) =>
        hold(app, [{ tier: 'FRONT_ROW', quantity: 1 }], { user: `buyer-${i}` }),
      ),
    );
    const winners = responses.filter((r) => r.statusCode === 201);
    const ticketIds = winners.map((r) => r.json().booking.items[0].tickets[0].id);
    expect(winners).toHaveLength(50);
    expect(new Set(ticketIds).size).toBe(50);

    const others = responses.filter((r) => r.statusCode !== 201).map((r) => r.json().error.code);
    expect(others.filter((code) => code !== 'SOLD_OUT' && code !== 'BUSY')).toEqual([]);
    expect(await countRows(`tickets WHERE tier_code = 'FRONT_ROW' AND status = 'held'`)).toBe(50);
  });

  it('never fills an order partly when 100 mixed orders compete', async () => {
    const app = buildApp({ pool: testPool, config: testConfig });
    const orders: Item[][] = [
      [{ tier: 'VIP', quantity: 2 }, { tier: 'GA', quantity: 3 }],
      [{ tier: 'VIP', quantity: 3 }, { tier: 'FRONT_ROW', quantity: 2 }],
      [{ tier: 'FRONT_ROW', quantity: 4 }, { tier: 'GA', quantity: 4 }],
      [{ tier: 'VIP', quantity: 1 }],
    ];
    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        hold(app, orders[i % orders.length]!, { user: `buyer-${i}` }),
      ),
    );
    const { rows } = await testPool.query(
      `SELECT i.booking_id, i.tier_code, i.quantity, COUNT(t.id)::int AS tickets
       FROM booking_items i
       LEFT JOIN tickets t ON t.booking_id = i.booking_id AND t.tier_code = i.tier_code
       GROUP BY i.booking_id, i.tier_code, i.quantity`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => row.tickets !== row.quantity)).toEqual([]);
    const ordered = rows.reduce((sum, row) => sum + row.quantity, 0);
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(ordered);
  });

  it('ends in a sale or a refund, never a mix, when payment races expiry', async () => {
    const RACES = 50;
    let bookingId = '';
    let expiry: Promise<unknown> = Promise.resolve();
    const app = buildApp({
      pool: testPool,
      config: testConfig,
      provider: {
        // The hold runs out during the charge, and both sides then rush to lock the booking.
        async charge() {
          await passDeadline(bookingId);
          expiry = sleep(Math.random() * 3).then(() => releaseExpired(testPool));
          await sleep(Math.random() * 3);
          return 'success';
        },
      },
    });

    const outcomes: string[] = [];
    for (let i = 0; i < RACES; i++) {
      const user = `buyer-${i}`;
      bookingId = (await hold(app, [{ tier: 'GA', quantity: 2 }], { user })).json().booking.id;
      const response = await app.inject({
        method: 'POST',
        url: `/api/bookings/${bookingId}/payment`,
        headers: { 'x-user-id': user, 'idempotency-key': randomUUID() },
        payload: { simulate: 'success' },
      });
      await expiry;
      const { booking, payment } = response.json();
      const sold = await countRows(`tickets WHERE status = 'sold' AND booking_id = '${bookingId}'`);
      outcomes.push(`${booking.status}/${payment.status}/${sold} sold`);
    }
    const allowed = ['confirmed/succeeded/2 sold', 'expired/refunded/0 sold'];
    expect(outcomes.filter((outcome) => !allowed.includes(outcome))).toEqual([]);
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(0);
  });
});
