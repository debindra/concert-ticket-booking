import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { allocateAny, isTogether } from '../src/modules/booking/allocate.js';
import { DEMO_EVENT_ID } from '../src/seed/seed.js';
import {
  countRows,
  hold as sendHold,
  leaveVipSeats,
  resetDb,
  startDemoEvent,
  testConfig,
  testPool,
  type Item,
} from './helpers.js';

const app = buildApp({ pool: testPool, config: testConfig });

const hold = (items: Item[], options?: Parameters<typeof sendHold>[2]) =>
  sendHold(app, items, options);

describe('POST /api/bookings', () => {
  beforeEach(resetDb);

  it('holds tickets from several tiers for five minutes', async () => {
    const response = await hold([
      { tier: 'GA', quantity: 3 },
      { tier: 'VIP', quantity: 2 },
    ]);
    expect(response.statusCode).toBe(201);

    const { booking } = response.json();
    expect(booking).toMatchObject({ status: 'held', totalCents: 23000 });
    expect(booking.items).toMatchObject([
      { tier: 'VIP', quantity: 2, unitPriceCents: 10000, seatedTogether: true },
      { tier: 'GA', quantity: 3, unitPriceCents: 1000, seatedTogether: null },
    ]);
    expect(booking.items[0].tickets).toHaveLength(2);
    expect(booking.items[1].tickets).toHaveLength(3);

    const secondsLeft = (Date.parse(booking.expiresAt) - Date.parse(booking.serverTime)) / 1000;
    expect(secondsLeft).toBeGreaterThan(295);
    expect(secondsLeft).toBeLessThanOrEqual(300);
    expect(await countRows(`tickets WHERE status = 'held' AND booking_id = '${booking.id}'`)).toBe(5);
  });

  it('refuses a concert that has started', async () => {
    await startDemoEvent();
    const response = await hold([{ tier: 'GA', quantity: 1 }]);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('EVENT_STARTED');
    expect(await countRows('bookings')).toBe(0);
  });

  it('still answers a repeated request when the concert starts in between', async () => {
    const send = () => hold([{ tier: 'GA', quantity: 1 }], { key: 'same' });
    const first = await send();
    await startDemoEvent();
    const repeat = await send();
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json().booking.id).toBe(first.json().booking.id);
  });

  it('accepts exactly 8 tickets', async () => {
    expect((await hold([{ tier: 'GA', quantity: 8 }])).statusCode).toBe(201);
  });

  it.each<[string, Item[], string]>([
    [
      '9 tickets in total',
      [
        { tier: 'VIP', quantity: 4 },
        { tier: 'GA', quantity: 5 },
      ],
      'ORDER_LIMIT',
    ],
    ['a quantity of zero', [{ tier: 'VIP', quantity: 0 }], 'INVALID_ORDER'],
    ['a negative quantity', [{ tier: 'VIP', quantity: -1 }], 'INVALID_ORDER'],
    ['a fractional quantity', [{ tier: 'VIP', quantity: 1.5 }], 'INVALID_ORDER'],
    [
      'a repeated tier',
      [
        { tier: 'GA', quantity: 1 },
        { tier: 'GA', quantity: 1 },
      ],
      'INVALID_ORDER',
    ],
    ['an unknown tier', [{ tier: 'BALCONY', quantity: 1 }], 'INVALID_ORDER'],
    ['no items', [], 'INVALID_ORDER'],
  ])('refuses %s', async (_name, items, code) => {
    const response = await hold(items);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe(code);
    expect(await countRows('bookings')).toBe(0);
  });

  it.each([
    ['no user', { 'idempotency-key': 'key' }],
    ['a blank user', { 'x-user-id': '  ', 'idempotency-key': 'key' }],
    ['no idempotency key', { 'x-user-id': 'asha' }],
  ])('returns 400 with %s', async (_name, headers) => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/bookings',
      headers: headers as Record<string, string>,
      payload: { eventId: DEMO_EVENT_ID, items: [{ tier: 'GA', quantity: 1 }] },
    });
    expect(response.statusCode).toBe(400);
  });

  it.each([randomUUID(), 'not-a-uuid'])('returns 404 for event %s', async (eventId) => {
    const response = await hold([{ tier: 'GA', quantity: 1 }], { eventId });
    expect(response.statusCode).toBe(404);
  });

  it('returns the original booking when a request is repeated', async () => {
    const first = await hold([{ tier: 'VIP', quantity: 1 }], { key: 'same' });
    const second = await hold([{ tier: 'VIP', quantity: 1 }], { key: 'same' });
    expect(second.statusCode).toBe(200);
    expect(second.json().booking.id).toBe(first.json().booking.id);
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(1);
  });

  it('refuses a reused key with a different order', async () => {
    await hold([{ tier: 'VIP', quantity: 1 }], { key: 'same' });
    const response = await hold([{ tier: 'VIP', quantity: 2 }], { key: 'same' });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('lets two users use the same key', async () => {
    const asha = await hold([{ tier: 'GA', quantity: 1 }], { user: 'asha', key: 'same' });
    const ben = await hold([{ tier: 'GA', quantity: 1 }], { user: 'ben', key: 'same' });
    expect([asha.statusCode, ben.statusCode]).toEqual([201, 201]);
  });

  it('creates one booking from 20 simultaneous copies of a request', async () => {
    const responses = await Promise.all(
      Array.from({ length: 20 }, () => hold([{ tier: 'VIP', quantity: 2 }], { key: 'same' })),
    );
    expect(responses.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(responses.filter((r) => r.statusCode === 200)).toHaveLength(19);
    expect(new Set(responses.map((r) => r.json().booking.id)).size).toBe(1);
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(2);
  });

  it('allows one active hold when a user submits from two tabs at once', async () => {
    const responses = await Promise.all([
      hold([{ tier: 'VIP', quantity: 1 }]),
      hold([{ tier: 'VIP', quantity: 1 }]),
    ]);
    const winner = responses.find((r) => r.statusCode === 201);
    const loser = responses.find((r) => r.statusCode === 409);
    expect(loser?.json().error).toMatchObject({
      code: 'ACTIVE_HOLD',
      details: { bookingId: winner?.json().booking.id },
    });
    expect(await countRows(`tickets WHERE status = 'held'`)).toBe(1);
  });

  it('lets a user hold tickets for two different concerts', async () => {
    const { events } = (await app.inject('/api/events')).json();
    const first = await hold([{ tier: 'VIP', quantity: 2 }], { eventId: events[0].id });
    const second = await hold([{ tier: 'VIP', quantity: 2 }], { eventId: events[1].id });
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    // Which empty row an order gets is random, so check the seats are together, not their numbers.
    const [a, b] = [first, second].map((r) => r.json().booking.items[0].tickets);
    for (const tickets of [a, b]) {
      expect(tickets).toHaveLength(2);
      expect(isTogether(tickets)).toBe(true);
    }
    const ids = [...a, ...b].map((t: { id: number }) => t.id);
    expect(new Set(ids).size).toBe(4);
  });

  it('holds nothing when part of the order is sold out', async () => {
    await leaveVipSeats('A1');
    const response = await hold([
      { tier: 'VIP', quantity: 2 },
      { tier: 'GA', quantity: 1 },
    ]);
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toMatchObject({
      code: 'SOLD_OUT',
      details: { remaining: { VIP: 1, GA: 500 } },
    });
    expect(await countRows(`tickets WHERE status <> 'available'`)).toBe(0);
    expect(await countRows('bookings')).toBe(0);
  });

  it('gives 5 tickets to exactly 5 of 40 simultaneous buyers', async () => {
    await leaveVipSeats('A1', 'A2', 'A3', 'A4', 'A5');
    const responses = await Promise.all(
      Array.from({ length: 40 }, (_, i) => hold([{ tier: 'VIP', quantity: 1 }], { user: `u${i}` })),
    );
    const winners = responses.filter((r) => r.statusCode === 201);
    const ticketIds = winners.map((r) => r.json().booking.items[0].tickets[0]?.id);
    expect(winners).toHaveLength(5);
    expect(new Set(ticketIds).size).toBe(5);
    expect(responses.filter((r) => r.statusCode === 409)).toHaveLength(35);
  });
});

describe('allocateAny', () => {
  beforeEach(resetDb);

  // Two open transactions make the overlap certain, instead of hoping that requests collide.
  it('never offers a ticket that another open transaction has locked, and does not wait', async () => {
    await leaveVipSeats('A1', 'A2');
    const asha = await testPool.connect();
    const ben = await testPool.connect();
    try {
      await asha.query('BEGIN');
      await ben.query("BEGIN; SET LOCAL lock_timeout = '500ms'");
      const ashasTickets = await allocateAny(asha, DEMO_EVENT_ID, 'VIP', 1);
      const bensTickets = await allocateAny(ben, DEMO_EVENT_ID, 'VIP', 1);
      expect(ashasTickets?.[0]?.seatNo).toBe(1);
      expect(bensTickets?.[0]?.seatNo).toBe(2);
      expect(await allocateAny(ben, DEMO_EVENT_ID, 'VIP', 2)).toBeNull();
    } finally {
      await asha.query('ROLLBACK');
      await ben.query('ROLLBACK');
      asha.release();
      ben.release();
    }
  });
});

describe('isTogether', () => {
  const seat = (rowLabel: string, seatNo: number) => ({ id: seatNo, rowLabel, seatNo });

  it.each([
    ['one seat', [seat('A', 4)], true],
    ['neighbours in any order', [seat('A', 5), seat('A', 4)], true],
    ['a gap', [seat('A', 4), seat('A', 6)], false],
    ['different rows', [seat('A', 4), seat('B', 5)], false],
  ])('%s', (_name, tickets, expected) => {
    expect(isTogether(tickets)).toBe(expected);
  });
});
