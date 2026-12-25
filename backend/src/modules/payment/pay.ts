import { randomUUID } from 'node:crypto';
import { withTransaction, type Pool } from '../../shared/db.js';
import { AppError } from '../../shared/errors.js';
import {
  bookingNotHeld,
  confirmBooking,
  getBooking,
  lockBooking,
  lockOwnBooking,
  paymentInProgress,
  type BookingView,
  type PaymentView,
} from '../booking/index.js';
import {
  ProviderUnavailableError,
  type ChargeRequest,
  type PaymentOutcome,
  type PaymentProvider,
} from './provider.js';
import { paymentPort } from './queries.js';

export interface PaymentDeps {
  pool: Pool;
  provider: PaymentProvider;
}

export interface PayInput {
  userId: string;
  bookingId: string;
  idempotencyKey: string;
  simulate: PaymentOutcome;
}

/**
 * Pays for a held booking in three steps: start, charge, settle.
 *
 * Charging can take seconds, so it happens between two short transactions, never inside one. No
 * locks are held while waiting, and other buyers are not slowed down.
 *
 * `onUnknownResult` receives the error when we cannot tell whether the charge went through. The
 * buyer sees the payment as "processing", so without it nobody would learn what went wrong.
 */
export async function payBooking(
  deps: PaymentDeps,
  input: PayInput,
  onUnknownResult: (error: unknown) => void,
): Promise<{ booking: BookingView; payment: PaymentView | null }> {
  const newCharge = await startPayment(deps.pool, input);
  if (newCharge) await chargeAndSettle(deps, input.bookingId, newCharge, onUnknownResult);
  return getBooking(deps.pool, paymentPort, input.userId, input.bookingId);
}

/** Records the attempt before any money moves. Returns null if this request is a repeat. */
function startPayment(pool: Pool, input: PayInput): Promise<ChargeRequest | null> {
  const { userId, bookingId, idempotencyKey, simulate } = input;
  return withTransaction(pool, async (tx) => {
    // Simultaneous payments for one booking queue here, so only the first can start a charge. The
    // payments_one_live index enforces the same rule in the database.
    const booking = await lockOwnBooking(tx, userId, bookingId);

    const repeated = await tx.query(
      'SELECT 1 FROM payments WHERE booking_id = $1 AND idempotency_key = $2',
      [bookingId, idempotencyKey],
    );
    if (repeated.rowCount !== 0) return null;

    if (await paymentPort.isProcessing(tx, bookingId)) throw paymentInProgress();
    if (booking.status === 'expired' || (booking.status === 'held' && booking.isPastDeadline)) {
      throw new AppError(409, 'HOLD_EXPIRED', 'Your hold ended and the tickets were released.');
    }
    if (booking.status !== 'held') throw bookingNotHeld(booking.status);

    const paymentId = randomUUID();
    await tx.query(
      `INSERT INTO payments
         (id, booking_id, idempotency_key, amount_cents, simulated_outcome, status)
       VALUES ($1, $2, $3, $4, $5, 'processing')`,
      [paymentId, bookingId, idempotencyKey, booking.totalCents, simulate],
    );
    return { paymentId, amountCents: booking.totalCents, outcome: simulate };
  });
}

async function chargeAndSettle(
  { pool, provider }: PaymentDeps,
  bookingId: string,
  request: ChargeRequest,
  onUnknownResult: (error: unknown) => void,
): Promise<void> {
  let outcome: PaymentOutcome;
  try {
    outcome = await provider.charge(request);
  } catch (error) {
    if (error instanceof ProviderUnavailableError) {
      await settlePayment(pool, bookingId, request.paymentId, 'failure');
      throw new AppError(
        503,
        'PAYMENT_UNAVAILABLE',
        'Payment is temporarily unavailable. You were not charged.',
      );
    }
    // The result is unknown: for example, a timeout after the money was taken. Calling it a failure
    // would let the buyer pay twice, so it stays "processing" and recoverPayments finds out later.
    onUnknownResult(error);
    return;
  }
  await settlePayment(pool, bookingId, request.paymentId, outcome);
}

/**
 * Applies a charge's result to the payment, the booking and its tickets in one transaction.
 *
 * Expiry and cancel lock the booking first too, so if the deadline passes while a payment is
 * finishing, exactly one of them wins:
 * - payment first: the booking is confirmed and is no longer there to expire
 * - expiry first: the tickets may belong to someone else by now, so the money is refunded
 *
 * What counts is the booking's status, not the clock. While it is still held, the tickets are still
 * this buyer's, even a moment after the deadline.
 */
export async function settlePayment(
  pool: Pool,
  bookingId: string,
  paymentId: string,
  outcome: PaymentOutcome,
): Promise<void> {
  await withTransaction(pool, async (tx) => {
    const booking = await lockBooking(tx, bookingId);
    const isHeld = booking?.status === 'held';
    const status = outcome === 'failure' ? 'failed' : isHeld ? 'succeeded' : 'refunded';

    // Only a processing payment can be settled, so doing this twice changes nothing.
    const settled = await tx.query(
      "UPDATE payments SET status = $2 WHERE id = $1 AND status = 'processing'",
      [paymentId, status],
    );
    // After a failure the hold and its deadline stay as they are, so the buyer can try again.
    if (settled.rowCount === 1 && status === 'succeeded') await confirmBooking(tx, bookingId);
  });
}
