import { withTransaction, type Db, type Pool, type Tx } from '../../shared/db.js';
import { isUuid } from '../../shared/uuid.js';
import { bookingNotFound, bookingNotHeld, paymentInProgress } from './errors.js';
import type { BookingStatus, BookingView, PaymentPort, PaymentView } from './types.js';
import { loadBookingView } from './view.js';

const MAX_LISTED_ENDED_BOOKINGS = 20;

export interface BookingRow {
  id: string;
  userId: string;
  status: BookingStatus;
  totalCents: number;
  isPastDeadline: boolean;
}

/**
 * Locks a booking until the transaction ends, and returns its newest state.
 *
 * Confirm, cancel and expire all take this lock BEFORE touching the booking's tickets. If they run
 * at the same moment, they go one after another, and each later one sees what the first decided.
 */
export async function lockBooking(tx: Tx, bookingId: string): Promise<BookingRow | null> {
  if (!isUuid(bookingId)) return null;
  const { rows } = await tx.query<BookingRow>(
    `SELECT id, user_id AS "userId", status, total_cents AS "totalCents",
            expires_at <= clock_timestamp() AS "isPastDeadline"
     FROM bookings WHERE id = $1 FOR UPDATE`,
    [bookingId],
  );
  return rows[0] ?? null;
}

/** Locks a booking that must belong to this user. Someone else's looks like it does not exist. */
export async function lockOwnBooking(
  tx: Tx,
  userId: string,
  bookingId: string,
): Promise<BookingRow> {
  const booking = await lockBooking(tx, bookingId);
  if (booking?.userId !== userId) throw bookingNotFound();
  return booking;
}

/** Makes a held booking final. The caller must have locked it and checked that it is held. */
export async function confirmBooking(tx: Tx, bookingId: string): Promise<void> {
  await tx.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [bookingId]);
  await tx.query("UPDATE tickets SET status = 'sold' WHERE booking_id = $1", [bookingId]);
}

/** Ends held bookings and puts their tickets back on sale. The caller must have locked them. */
export async function endBookings(
  tx: Tx,
  bookingIds: string[],
  status: 'cancelled' | 'expired',
): Promise<void> {
  await tx.query('UPDATE bookings SET status = $2 WHERE id = ANY($1)', [bookingIds, status]);
  await tx.query(
    "UPDATE tickets SET status = 'available', booking_id = NULL WHERE booking_id = ANY($1)",
    [bookingIds],
  );
}

export async function cancelBooking(
  pool: Pool,
  payments: PaymentPort,
  userId: string,
  bookingId: string,
): Promise<BookingView> {
  return withTransaction(pool, async (tx) => {
    const booking = await lockOwnBooking(tx, userId, bookingId);
    // Repeating a cancel is harmless, so a retried request gets the same answer.
    if (booking.status !== 'cancelled') {
      if (booking.status !== 'held') throw bookingNotHeld(booking.status);
      if (await payments.isProcessing(tx, bookingId)) throw paymentInProgress();
      await endBookings(tx, [bookingId], 'cancelled');
    }
    return loadBookingView(tx, bookingId);
  });
}

export async function getBooking(
  db: Db,
  payments: PaymentPort,
  userId: string,
  bookingId: string,
): Promise<{ booking: BookingView; payment: PaymentView | null }> {
  if (!isUuid(bookingId)) throw bookingNotFound();
  const { rowCount } = await db.query('SELECT 1 FROM bookings WHERE id = $1 AND user_id = $2', [
    bookingId,
    userId,
  ]);
  if (rowCount === 0) throw bookingNotFound();
  // Read the payment first: if it settles in between, the booking shown is the newer of the two.
  const payment = await payments.latest(db, bookingId);
  return { payment, booking: await loadBookingView(db, bookingId) };
}

/** Newest first. Paid and unpaid bookings are always listed; older ended ones are left out. */
export async function listBookings(db: Db, userId: string): Promise<BookingView[]> {
  const { rows } = await db.query<{ id: string }>(
    `WITH ended AS (
       SELECT id FROM bookings
       WHERE user_id = $1 AND status IN ('cancelled', 'expired') AND cleared_at IS NULL
       ORDER BY created_at DESC LIMIT $2
     )
     SELECT id FROM bookings
     WHERE user_id = $1 AND (status IN ('held', 'confirmed') OR id IN (SELECT id FROM ended))
     ORDER BY created_at DESC`,
    [userId, MAX_LISTED_ENDED_BOOKINGS],
  );
  const bookings: BookingView[] = [];
  for (const { id } of rows) bookings.push(await loadBookingView(db, id));
  return bookings;
}

/**
 * Hides the user's cancelled and expired bookings from their list, and returns how many it hid.
 * One whose payment is still running stays, because the user has yet to see how it ends.
 */
export async function clearHistory(
  db: Db,
  payments: PaymentPort,
  userId: string,
): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM bookings
     WHERE user_id = $1 AND status IN ('cancelled', 'expired') AND cleared_at IS NULL`,
    [userId],
  );
  const finished: string[] = [];
  for (const { id } of rows) if (!(await payments.isProcessing(db, id))) finished.push(id);
  const { rowCount } = await db.query(
    'UPDATE bookings SET cleared_at = now() WHERE id = ANY($1) AND cleared_at IS NULL',
    [finished],
  );
  return rowCount ?? 0;
}
