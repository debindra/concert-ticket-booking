/**
 * Sends 500 simultaneous buyers to a running server to compete for the Front Row, then checks that
 * no ticket was given to two of them. Its holds are cancelled at the end.
 *
 * Usage: npm run race-demo            (server on http://localhost:3000)
 *        API_URL=... npm run race-demo
 */
import { randomUUID } from 'node:crypto';

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const BUYERS = 500;
const TIER = 'FRONT_ROW';

interface Result {
  user: string;
  status: number;
  ms: number;
  code?: string;
  bookingId?: string;
  ticketId?: number;
}

const { events } = await getJson('/api/events');
const eventId: string = events.find((event: { hasStarted: boolean }) => !event.hasStarted).id;
const { tickets } = await getJson(`/api/events/${eventId}/tickets?tier=${TIER}`);
const stock: number = tickets.length;
const run = randomUUID().slice(0, 8);

const results = await Promise.all(
  Array.from({ length: BUYERS }, (_, i) => holdOne(`race-${run}-${i}`)),
);
const winners = results.filter((r) => r.status === 201);
const duplicates = winners.length - new Set(winners.map((r) => r.ticketId)).size;
const unexpected = results.filter(
  (r) => r.status !== 201 && r.code !== 'SOLD_OUT' && r.code !== 'BUSY',
);
const times = results.map((r) => r.ms).sort((a, b) => a - b);
const p95 = times[Math.ceil(times.length * 0.95) - 1]!;

await Promise.all(
  winners.map((r) =>
    fetch(`${API_URL}/api/bookings/${r.bookingId}/cancel`, {
      method: 'POST',
      headers: { 'x-user-id': r.user },
    }),
  ),
);

const passed = duplicates === 0 && unexpected.length === 0 && winners.length <= stock;
console.log(`
  Buyers at the same moment   ${BUYERS}
  Front Row tickets on sale   ${stock}
  Tickets held                ${winners.length}
  Told "sold out" or "busy"   ${results.length - winners.length - unexpected.length}
  Unexpected errors           ${unexpected.length}
  Tickets given out twice     ${duplicates}
  95% of answers within       ${Math.round(p95)} ms

  ${passed ? 'PASSED: no ticket was double-booked.' : 'FAILED'}
`);
process.exitCode = passed ? 0 : 1;

async function holdOne(user: string): Promise<Result> {
  const startedAt = performance.now();
  const response = await fetch(`${API_URL}/api/bookings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-user-id': user,
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ eventId, items: [{ tier: TIER, quantity: 1 }] }),
  });
  const body = await response.json();
  return {
    user,
    status: response.status,
    ms: performance.now() - startedAt,
    code: body.error?.code,
    bookingId: body.booking?.id,
    ticketId: body.booking?.items[0].tickets[0].id,
  };
}

async function getJson(path: string) {
  const response = await fetch(API_URL + path);
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json();
}
