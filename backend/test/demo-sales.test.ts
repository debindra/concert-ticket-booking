import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { releaseExpired } from '../src/modules/booking/index.js';
import { seedDemoSales } from '../src/seed/demo-sales.js';
import { createPool } from '../src/shared/db.js';
import { countRows, hold, resetDb, testConfig, testPool } from './helpers.js';

/** What is left of a concert, as [available, held] for VIP, Front Row and GA. */
async function stockOf(name: string): Promise<number[][]> {
  const { rows } = await testPool.query('SELECT id FROM events WHERE name = $1', [name]);
  const app = buildApp({ pool: testPool, config: testConfig });
  const { tiers } = (await app.inject(`/api/events/${rows[0].id}/availability`)).json();
  return tiers.map((tier: { available: number; held: number }) => [tier.available, tier.held]);
}

async function expectDemoStock(): Promise<void> {
  expect(await stockOf('Velvet Static')).toEqual([[0, 0], [0, 0], [0, 0]]);
  expect(await stockOf('Copper Skies')).toEqual([[0, 0], [0, 0], [3, 0]]);
  expect(await stockOf('Glass Harbour')).toEqual([[0, 0], [0, 6], [0, 10]]);
  expect(await stockOf('Saffron Drums')).toEqual([[0, 6], [0, 0], [320, 0]]);
}

describe('demo sales', () => {
  beforeEach(async () => {
    await resetDb();
    await seedDemoSales(testPool);
  });

  it('adds concerts that are sold out, nearly sold out, all reserved and partly reserved', async () => {
    await expectDemoStock();
    expect(await stockOf('Neon Nights Live')).toEqual([[20, 0], [50, 0], [500, 0]]);
  });

  it('takes the same tickets when the database joins tables with a nested loop', async () => {
    await resetDb();
    // With this plan the database reads the list of chosen tickets once for every ticket.
    const settings = ['hashjoin', 'mergejoin', 'material', 'hashagg', 'sort']
      .map((name) => `-c enable_${name}=off`)
      .join(' ');
    const pool = createPool({
      databaseUrl: `${testConfig.databaseUrl}?options=${encodeURIComponent(settings)}`,
    });
    try {
      await seedDemoSales(pool);
    } finally {
      await pool.end();
    }
    await expectDemoStock();
  });

  it('records the same tickets and money as the bookings', async () => {
    const { rows } = await testPool.query(
      `SELECT b.total_cents AS total,
              (SELECT SUM(quantity * unit_price_cents)::int FROM booking_items WHERE booking_id = b.id) AS items,
              (SELECT SUM(quantity)::int FROM booking_items WHERE booking_id = b.id) AS quantity,
              (SELECT COUNT(*)::int FROM tickets WHERE booking_id = b.id) AS tickets
       FROM bookings b`,
    );
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      expect(row.items).toBe(row.total);
      expect(row.quantity).toBe(row.tickets);
    }
    expect(await countRows(`payments WHERE status = 'succeeded'`)).toBe(4);
  });

  it('changes nothing when it runs again, also after someone buys a ticket', async () => {
    const { rows } = await testPool.query("SELECT id FROM events WHERE name = 'Copper Skies'");
    const app = buildApp({ pool: testPool, config: testConfig });
    const response = await hold(app, [{ tier: 'GA', quantity: 1 }], { eventId: rows[0].id });
    expect(response.statusCode).toBe(201);
    await Promise.all([seedDemoSales(testPool), seedDemoSales(testPool)]);
    expect(await stockOf('Copper Skies')).toEqual([[0, 0], [0, 0], [2, 1]]);
    expect(await countRows('bookings')).toBe(7);
  });

  it('keeps its reservations when expired holds are released', async () => {
    expect(await releaseExpired(testPool)).toBe(0);
    await expectDemoStock();
  });

  it('takes the tickets again after all bookings are cleared', async () => {
    await testPool.query("UPDATE tickets SET status = 'available', booking_id = NULL");
    await testPool.query('TRUNCATE payments, booking_items, bookings CASCADE');
    await seedDemoSales(testPool);
    await expectDemoStock();
  });
});
