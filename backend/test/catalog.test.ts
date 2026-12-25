import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { DEMO_EVENT_ID } from '../src/seed/seed.js';
import { resetDb, startDemoEvent, testConfig, testPool } from './helpers.js';

const EVENT_URL = `/api/events/${DEMO_EVENT_ID}`;

/** A new app for each call, so an earlier test's cached answer is never reused. */
const get = (url: string) => buildApp({ pool: testPool, config: testConfig }).inject(url);

/** Gives VIP A-1 (held) and A-2 (sold) to a booking. */
async function takeTwoVipTickets(): Promise<void> {
  const bookingId = randomUUID();
  await testPool.query(
    `INSERT INTO bookings (id, user_id, event_id, status, total_cents, idempotency_key, request_hash, expires_at)
     VALUES ($1, 'asha', $2, 'held', 20000, 'key', 'hash', now() + interval '5 minutes')`,
    [bookingId, DEMO_EVENT_ID],
  );
  await testPool.query(
    `UPDATE tickets SET booking_id = $1, status = CASE seat_no WHEN 1 THEN 'held' ELSE 'sold' END
     WHERE tier_code = 'VIP' AND row_label = 'A' AND seat_no <= 2`,
    [bookingId],
  );
}

describe('catalog', () => {
  beforeEach(resetDb);

  it('lists every concert, soonest first', async () => {
    const response = await get('/api/events');
    expect(response.statusCode).toBe(200);
    const { events } = response.json();
    expect(events[0]).toEqual({
      id: DEMO_EVENT_ID,
      name: 'Neon Nights Live',
      venue: 'Riverside Arena, London',
      startsAt: '2027-03-13T19:30:00.000Z',
      timeZone: 'Europe/London',
      hasStarted: false,
    });
    expect(events.map((event: { name: string }) => event.name)).toEqual([
      'Neon Nights Live',
      'Midnight Strings',
      'Desert Echoes',
      'Paper Lanterns',
    ]);
  });

  it('marks a concert that has started, and still lists it for past bookings', async () => {
    await startDemoEvent();
    const { events } = (await get('/api/events')).json();
    expect(events).toHaveLength(4);
    expect(events[0]).toMatchObject({ id: DEMO_EVENT_ID, hasStarted: true });
    expect(events[1]).toMatchObject({ hasStarted: false });
  });

  // Otherwise every spelling of one ID would add its own cache entry, without limit.
  it('shares one cached answer between upper and lower case IDs', async () => {
    const app = buildApp({ pool: testPool, config: testConfig });
    const upperUrl = `/api/events/${DEMO_EVENT_ID.toUpperCase()}`;
    const paths = ['availability', 'tickets?tier=VIP'];
    const before = await Promise.all(paths.map((path) => app.inject(`${upperUrl}/${path}`)));
    await takeTwoVipTickets();
    const after = await Promise.all(paths.map((path) => app.inject(`${EVENT_URL}/${path}`)));
    expect(after.map((r) => r.json())).toEqual(before.map((r) => r.json()));
  });

  it('shows price and availability per tier, most expensive first', async () => {
    const response = await get(`${EVENT_URL}/availability`);
    expect(response.json()).toEqual({
      tiers: [
        { code: 'VIP', priceCents: 10000, isNumbered: true, available: 20, held: 0, total: 20 },
        { code: 'FRONT_ROW', priceCents: 5000, isNumbered: true, available: 50, held: 0, total: 50 },
        { code: 'GA', priceCents: 1000, isNumbered: false, available: 500, held: 0, total: 500 },
      ],
    });
  });

  it('does not count held or sold tickets as available, and tells them apart', async () => {
    await takeTwoVipTickets();
    const response = await get(`${EVENT_URL}/availability`);
    expect(response.json().tiers[0]).toMatchObject({
      code: 'VIP',
      available: 18,
      held: 1,
      total: 20,
    });
  });

  it('lists only the available tickets of a tier, in seat order', async () => {
    await takeTwoVipTickets();
    const { tickets } = (await get(`${EVENT_URL}/tickets?tier=VIP`)).json();
    expect(tickets).toHaveLength(18);
    expect(tickets[0]).toEqual({ id: expect.any(Number), rowLabel: 'A', seatNo: 3 });
    expect(tickets[17]).toMatchObject({ rowLabel: 'B', seatNo: 10 });
  });

  it.each(['availability', 'tickets?tier=VIP'])('lets a CDN keep %s for one second', async (path) => {
    const response = await get(`${EVENT_URL}/${path}`);
    expect(response.headers['cache-control']).toBe('public, max-age=0, s-maxage=1');
  });

  it.each([randomUUID(), 'not-a-uuid'])('returns 404 for event %s', async (eventId) => {
    for (const path of ['availability', 'tickets?tier=VIP']) {
      const response = await get(`/api/events/${eventId}/${path}`);
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('EVENT_NOT_FOUND');
      expect(response.headers['cache-control']).toBeUndefined();
    }
  });

  it.each(['tickets?tier=BALCONY', 'tickets'])('returns 400 for %s', async (path) => {
    expect((await get(`${EVENT_URL}/${path}`)).statusCode).toBe(400);
  });
});
