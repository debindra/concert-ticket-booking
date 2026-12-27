import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { releaseExpired } from '../src/modules/booking/index.js';
import {
  countRows,
  hold,
  leaveVipSeats,
  passDeadline,
  resetDb,
  testConfig,
  testPool,
} from './helpers.js';

const app = buildApp({ pool: testPool, config: testConfig });

async function holdOne(user = 'asha', tier = 'VIP'): Promise<string> {
  const response = await hold(app, [{ tier, quantity: 1 }], { user });
  expect(response.statusCode).toBe(201);
  return response.json().booking.id;
}

const get = (url: string, user = 'asha') => app.inject({ url, headers: { 'x-user-id': user } });
const cancel = (id: string, user = 'asha') =>
  app.inject({ method: 'POST', url: `/api/bookings/${id}/cancel`, headers: { 'x-user-id': user } });

const clearHistory = (user = 'asha') =>
  app.inject({
    method: 'POST',
    url: '/api/bookings/clear-history',
    headers: { 'x-user-id': user },
  });
const listedIds = async (user = 'asha') =>
  (await get('/api/bookings', user)).json().bookings.map((b: { id: string }) => b.id);

async function insertPayment(bookingId: string, status: string): Promise<string> {
  const id = randomUUID();
  await testPool.query(
    `INSERT INTO payments (id, booking_id, idempotency_key, amount_cents, simulated_outcome, status)
     VALUES ($1, $2, $3, 10000, 'success', $4)`,
    [id, bookingId, randomUUID(), status],
  );
  return id;
}

/** Locks the only VIP ticket in another transaction, as a buyer in the middle of holding it would. */
async function lockVip(): Promise<() => Promise<void>> {
  const other = await testPool.connect();
  await other.query("BEGIN; SELECT id FROM tickets WHERE tier_code = 'VIP' FOR UPDATE");
  return async () => {
    await other.query('ROLLBACK');
    other.release();
  };
}

beforeEach(resetDb);

describe('viewing bookings', () => {
  it('shows a booking without a payment', async () => {
    const id = await holdOne();
    const response = await get(`/api/bookings/${id}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ booking: { id, status: 'held' }, payment: null });
  });

  it('shows the latest payment attempt', async () => {
    const id = await holdOne();
    await insertPayment(id, 'failed');
    const latest = await insertPayment(id, 'processing');
    expect((await get(`/api/bookings/${id}`)).json().payment).toEqual({
      id: latest,
      status: 'processing',
    });
  });

  it("lists only the user's own bookings, newest first", async () => {
    const first = await holdOne();
    await cancel(first);
    const second = await holdOne();
    await holdOne('ben');
    const { bookings } = (await get('/api/bookings')).json();
    expect(bookings.map((b: { id: string }) => b.id)).toEqual([second, first]);
  });

  it('always lists paid and unpaid bookings, but only the 20 newest ended ones', async () => {
    const paid = await holdOne();
    await testPool.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [paid]);
    const ended: string[] = [];
    for (let i = 0; i < 21; i++) {
      const id = await holdOne('asha', 'GA');
      await cancel(id);
      ended.unshift(id);
    }
    const unpaid = await holdOne();
    expect(await listedIds()).toEqual([unpaid, ...ended.slice(0, 20), paid]);
  });

  it('lists each booking with its own tickets', async () => {
    const first = await holdOne('asha', 'VIP');
    await testPool.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [first]);
    const second = (await hold(app, [{ tier: 'FRONT_ROW', quantity: 2 }, { tier: 'GA', quantity: 3 }]))
      .json().booking.id;

    const { bookings } = (await get('/api/bookings')).json();
    expect(bookings.map((b: { id: string }) => b.id)).toEqual([second, first]);
    for (const listed of bookings) {
      const { booking } = (await get(`/api/bookings/${listed.id}`)).json();
      expect({ ...listed, serverTime: null }).toEqual({ ...booking, serverTime: null });
    }
  });

  it('needs no more queries for a long list than for a short one', async () => {
    const queries = vi.spyOn(testPool, 'query');
    onTestFinished(() => queries.mockRestore());
    await cancel(await holdOne());
    queries.mockClear();
    expect(await listedIds()).toHaveLength(1);
    const forOne = queries.mock.calls.length;

    for (let i = 0; i < 4; i++) await cancel(await holdOne());
    queries.mockClear();
    expect(await listedIds()).toHaveLength(5);
    expect(queries.mock.calls.length).toBe(forOne);
  });

  it("returns 404 for another user's, an unknown or a malformed booking", async () => {
    const bens = await holdOne('ben');
    for (const id of [bens, randomUUID(), 'not-a-uuid']) {
      expect((await get(`/api/bookings/${id}`)).statusCode).toBe(404);
      expect((await cancel(id)).statusCode).toBe(404);
    }
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(1);
  });
});

describe('cancelling', () => {
  it('puts the tickets back on sale and may be repeated', async () => {
    const id = await holdOne();
    for (let i = 0; i < 2; i++) {
      const response = await cancel(id);
      expect(response.statusCode).toBe(200);
      expect(response.json().booking).toMatchObject({ status: 'cancelled', totalCents: 10000 });
    }
    expect(await countRows(`tickets WHERE status <> 'available'`)).toBe(0);
  });

  it('is refused once the booking is confirmed', async () => {
    const id = await holdOne();
    await testPool.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [id]);
    const response = await cancel(id);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('BOOKING_NOT_HELD');
  });

  it('is refused while a payment is running', async () => {
    const id = await holdOne();
    await insertPayment(id, 'processing');
    const response = await cancel(id);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('PAYMENT_IN_PROGRESS');
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(1);
  });
});

describe('clearing history', () => {
  it('hides cancelled and expired bookings but keeps their records', async () => {
    const cancelled = await holdOne();
    await cancel(cancelled);
    const expired = await holdOne();
    await passDeadline(expired);
    await releaseExpired(testPool);

    const response = await clearHistory();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ cleared: 2 });
    expect(await listedIds()).toEqual([]);
    expect(await countRows('bookings')).toBe(2);
    expect((await clearHistory()).json()).toEqual({ cleared: 0 });
  });

  it('keeps confirmed and unpaid bookings listed', async () => {
    const confirmed = await holdOne();
    await testPool.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [confirmed]);
    const held = await holdOne();
    expect((await clearHistory()).json()).toEqual({ cleared: 0 });
    expect(await listedIds()).toEqual([held, confirmed]);
  });

  it("does not touch another user's bookings", async () => {
    const bens = await holdOne('ben');
    await cancel(bens, 'ben');
    await clearHistory();
    expect(await listedIds('ben')).toEqual([bens]);
  });

  it('keeps an expired booking whose payment is still running', async () => {
    const id = await holdOne();
    await insertPayment(id, 'processing');
    await passDeadline(id);
    await releaseExpired(testPool);
    expect((await clearHistory()).json()).toEqual({ cleared: 0 });
    expect(await listedIds()).toEqual([id]);
  });
});

describe('expiry', () => {
  it('releases only holds that are past their deadline', async () => {
    const late = await holdOne('asha');
    const current = await holdOne('ben');
    await passDeadline(late);
    expect(await releaseExpired(testPool)).toBe(1);
    expect((await get(`/api/bookings/${late}`)).json().booking.status).toBe('expired');
    expect((await get(`/api/bookings/${current}`, 'ben')).json().booking.status).toBe('held');
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(1);
  });

  it('releases each booking once when two servers run it together', async () => {
    for (const user of ['a', 'b', 'c', 'd']) await passDeadline(await holdOne(user));
    const released = await Promise.all([releaseExpired(testPool), releaseExpired(testPool)]);
    expect(released[0] + released[1]).toBe(4);
  });

  it("does not let a user's own expired hold block a new one", async () => {
    const old = await holdOne();
    await passDeadline(old);
    const next = await holdOne();
    expect(next).not.toBe(old);
  });

  it('sells tickets from an expired hold without waiting for the background job', async () => {
    await leaveVipSeats('A1');
    await passDeadline(await holdOne('asha'));
    await holdOne('ben');
  });
});

describe('tickets that are only locked for a moment', () => {
  it('are not reported as sold out', async () => {
    await leaveVipSeats('A1');
    const unlock = await lockVip();
    const response = hold(app, [{ tier: 'VIP', quantity: 1 }]);
    setTimeout(unlock, 30);
    expect((await response).statusCode).toBe(201);
  });

  it('give an honest "busy" answer when the lock lasts too long', async () => {
    await leaveVipSeats('A1');
    const unlock = await lockVip();
    const response = await hold(app, [{ tier: 'VIP', quantity: 1 }]);
    await unlock();
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('BUSY');
    expect(response.headers['retry-after']).toBe('1');
  });
});
