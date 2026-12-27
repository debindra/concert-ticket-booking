import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { withTransaction, type Db, type Pool, type Tx } from '../../shared/db.js';
import { AppError } from '../../shared/errors.js';
import { createSharedRun } from '../../shared/shared-run.js';
import { TIER_CODES, type TierCode } from '../../shared/types.js';
import { assertNotStarted, getTiers, type Tier } from '../catalog/index.js';
import { allocate } from './allocate.js';
import { releaseExpired } from './expiry.js';
import type { BookingView, HoldInput, OrderItem } from './types.js';
import { loadBookingView } from './view.js';

export const MAX_TICKETS_PER_ORDER = 8;
const HOLD_MINUTES = 5;
/** Enough for a conflicting booking to change state between our insert and our lookup. */
const MAX_INSERT_ATTEMPTS = 3;
/** How often to try again when an old hold is in the way, or tickets are locked but not sold. */
const MAX_RETRIES = 3;
const MIN_RETRY_DELAY_MS = 20;
const MAX_RETRY_DELAY_MS = 50;

interface HoldResult {
  booking: BookingView;
  /** True when this request was a repeat and nothing new was created. */
  replayed: boolean;
}

/** Thrown inside the transaction so that every ticket locked so far is released. */
class NotEnoughTickets extends Error {}
/** The user's previous hold has run out, but nothing has released it yet. */
class OldHoldNotReleased extends Error {}

/** Reserves tickets for five minutes. The whole order succeeds, or nothing is held. */
export async function createHold(pool: Pool, input: HoldInput): Promise<HoldResult> {
  validateOrder(input.items);
  // A fixed tier order keeps the request hash the same however the client sorts its items.
  const items = [...input.items].sort(
    (a, b) => TIER_CODES.indexOf(a.tier) - TIER_CODES.indexOf(b.tier),
  );
  const tiers = await getTiers(pool, input.eventId);

  for (let retry = 0; ; retry++) {
    try {
      return await withTransaction(pool, (tx) => holdInTransaction(tx, { ...input, items }, tiers));
    } catch (error) {
      if (!(error instanceof NotEnoughTickets || error instanceof OldHoldNotReleased)) throw error;

      // Do not depend on the background job: an expired hold may be exactly what we need.
      const shared = sharedWork(pool);
      await shared.release('all', () => releaseExpired(pool));
      if (error instanceof NotEnoughTickets) {
        const eventId = input.eventId.toLowerCase();
        assertNotSoldOut(await shared.count(eventId, () => countAvailable(pool, eventId)), items);
      }

      // What stopped us may be gone in a moment. Either the user's old hold was just released, or
      // enough tickets exist but other buyers have them locked. Those buyers may still fail and let
      // go, so saying "sold out" now could be wrong.
      if (retry === MAX_RETRIES) throw busy();
      await sleep(retryDelayMs());
    }
  }
}

async function holdInTransaction(tx: Tx, input: HoldInput, tiers: Tier[]): Promise<HoldResult> {
  const tiersByCode = new Map(tiers.map((tier) => [tier.code, tier]));
  const lines = input.items.map((item) => {
    const tier = tiersByCode.get(item.tier);
    if (!tier) throw invalidOrder(`This event has no ${item.tier} tickets.`);
    return { ...item, unitPriceCents: tier.priceCents, isNumbered: tier.isNumbered };
  });
  const totalCents = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0);

  const claim = await claimBooking(tx, input, totalCents);
  if (claim.replayed) {
    return { booking: await loadBookingView(tx, claim.bookingId), replayed: true };
  }
  // After the replay check, so a retry still finds a hold that was made just before the start.
  await assertNotStarted(tx, input.eventId);

  for (const line of lines) {
    const tickets = await allocate(tx, input.eventId, line);
    if (!tickets) throw new NotEnoughTickets();
    await tx.query("UPDATE tickets SET status = 'held', booking_id = $1 WHERE id = ANY($2)", [
      claim.bookingId,
      tickets.map((ticket) => ticket.id),
    ]);
    await tx.query(
      `INSERT INTO booking_items (booking_id, tier_code, quantity, unit_price_cents)
       VALUES ($1, $2, $3, $4)`,
      [claim.bookingId, line.tier, line.quantity, line.unitPriceCents],
    );
  }
  return { booking: await loadBookingView(tx, claim.bookingId), replayed: false };
}

/**
 * Creates the booking row, or finds the booking that an earlier copy of this request created.
 *
 * Checking first and inserting afterwards would let two simultaneous requests both see "nothing
 * there yet". Instead we insert, and let the unique indexes decide. A simultaneous duplicate waits
 * at the INSERT until the first transaction ends: if that one commits, we find its booking below;
 * if it rolls back, our insert goes ahead.
 */
async function claimBooking(
  tx: Tx,
  { userId, eventId, idempotencyKey, items }: HoldInput,
  totalCents: number,
): Promise<{ bookingId: string; replayed: boolean }> {
  const requestHash = createHash('sha256')
    .update(JSON.stringify([eventId.toLowerCase(), items.map((i) => [i.tier, i.quantity])]))
    .digest('hex');

  for (let attempt = 1; attempt <= MAX_INSERT_ATTEMPTS; attempt++) {
    const bookingId = randomUUID();
    const inserted = await tx.query(
      `INSERT INTO bookings
         (id, user_id, event_id, status, total_cents, idempotency_key, request_hash, expires_at)
       VALUES ($1, $2, $3, 'held', $4, $5, $6, now() + make_interval(mins => $7))
       ON CONFLICT DO NOTHING`,
      [bookingId, userId, eventId, totalCents, idempotencyKey, requestHash, HOLD_MINUTES],
    );
    if (inserted.rowCount === 1) return { bookingId, replayed: false };

    // The insert hit one of two unique rules. First: is this a repeat of an earlier request?
    const original = await tx.query<{ id: string; requestHash: string }>(
      `SELECT id, request_hash AS "requestHash" FROM bookings
       WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, idempotencyKey],
    );
    if (original.rows[0]) {
      if (original.rows[0].requestHash !== requestHash) {
        throw new AppError(
          422,
          'IDEMPOTENCY_KEY_REUSED',
          'This idempotency key was already used for a different order.',
        );
      }
      return { bookingId: original.rows[0].id, replayed: true };
    }

    // Second: does this user already hold tickets for this event?
    const active = await tx.query<{ id: string; isPastDeadline: boolean }>(
      `SELECT id, expires_at <= clock_timestamp() AS "isPastDeadline" FROM bookings
       WHERE user_id = $1 AND event_id = $2 AND status = 'held'`,
      [userId, eventId],
    );
    if (active.rows[0]?.isPastDeadline) throw new OldHoldNotReleased();
    if (active.rows[0]) {
      throw new AppError(409, 'ACTIVE_HOLD', 'You already have tickets on hold for this event.', {
        bookingId: active.rows[0].id,
      });
    }
    // Neither: the conflicting hold ended just after our insert, so try again.
  }
  throw busy();
}

function validateOrder(items: OrderItem[]): void {
  if (items.length === 0) throw invalidOrder('Choose at least one ticket.');
  if (items.some((item) => !TIER_CODES.includes(item.tier))) throw invalidOrder('Unknown tier.');
  if (new Set(items.map((item) => item.tier)).size !== items.length) {
    throw invalidOrder('Each tier may appear only once.');
  }
  if (items.some((item) => !Number.isInteger(item.quantity) || item.quantity < 1)) {
    throw invalidOrder('Each quantity must be a whole number of at least 1.');
  }
  const total = items.reduce((sum, item) => sum + item.quantity, 0);
  if (total > MAX_TICKETS_PER_ORDER) {
    throw new AppError(
      422,
      'ORDER_LIMIT',
      `An order can have at most ${MAX_TICKETS_PER_ORDER} tickets.`,
      { max: MAX_TICKETS_PER_ORDER },
    );
  }
}

/** Random, so that buyers who collided do not all come back at the same moment. */
function retryDelayMs(): number {
  return MIN_RETRY_DELAY_MS + Math.random() * (MAX_RETRY_DELAY_MS - MIN_RETRY_DELAY_MS);
}

function busy(): AppError {
  return new AppError(503, 'BUSY', 'Lots of people are booking right now. Please try again.');
}

function invalidOrder(message: string): AppError {
  return new AppError(422, 'INVALID_ORDER', message);
}

type TicketCounts = Map<TierCode, number>;

interface SharedWork {
  release: ReturnType<typeof createSharedRun<number>>;
  count: ReturnType<typeof createSharedRun<TicketCounts>>;
}
const sharedWorkByPool = new WeakMap<Pool, SharedWork>();

/**
 * In a rush, hundreds of buyers fail in the same moment, and each one used to release old holds and
 * count the tickets by itself: the same two queries, hundreds of times, all queueing for a database
 * connection. Now the buyers who fail together share one release and one count. Each still gets a
 * result that is newer than its own failed attempt, so the answer it receives is the same.
 *
 * This shares only the reading and the tidying up. Holding a ticket still locks rows in the
 * buyer's own transaction, so it has no effect on who gets a ticket.
 */
function sharedWork(pool: Pool): SharedWork {
  let work = sharedWorkByPool.get(pool);
  if (!work) {
    work = { release: createSharedRun(), count: createSharedRun() };
    sharedWorkByPool.set(pool, work);
  }
  return work;
}

/** Tickets that are not held or sold, per tier. It counts the ones other buyers have locked too. */
async function countAvailable(db: Db, eventId: string): Promise<TicketCounts> {
  const { rows } = await db.query<{ tier: TierCode; count: number }>(
    `SELECT tier_code AS tier, COUNT(*)::int AS count FROM tickets
     WHERE event_id = $1 AND status = 'available' GROUP BY tier_code`,
    [eventId],
  );
  return new Map(rows.map((row) => [row.tier, row.count]));
}

/** Throws SOLD_OUT, with what is left, if there are too few tickets even counting locked ones. */
function assertNotSoldOut(counts: TicketCounts, items: OrderItem[]): void {
  if (items.every((item) => (counts.get(item.tier) ?? 0) >= item.quantity)) return;
  throw new AppError(409, 'SOLD_OUT', 'There are not enough tickets left for this order.', {
    remaining: Object.fromEntries(items.map((item) => [item.tier, counts.get(item.tier) ?? 0])),
  });
}
