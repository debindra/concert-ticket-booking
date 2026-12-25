import { settlePayment, type PaymentDeps } from './pay.js';
import type { ChargeRequest } from './provider.js';

/** Long enough that a normal payment has finished, so only interrupted ones are picked up. */
const INTERRUPTED_AFTER_SECONDS = 30;

/**
 * Finishes payments that a crash or timeout left "processing", and returns how many it settled.
 *
 * It repeats the charge with the same payment ID. The provider treats that as the same charge, so
 * the buyer cannot pay twice, even if two servers do this at once.
 */
export async function recoverPayments(
  { pool, provider }: PaymentDeps,
  onError: (error: unknown) => void,
): Promise<number> {
  const { rows } = await pool.query<ChargeRequest & { bookingId: string }>(
    `SELECT id AS "paymentId", booking_id AS "bookingId", amount_cents AS "amountCents",
            simulated_outcome AS outcome
     FROM payments
     WHERE status = 'processing' AND created_at < now() - make_interval(secs => $1)
     ORDER BY created_at LIMIT 100`,
    [INTERRUPTED_AFTER_SECONDS],
  );
  let settled = 0;
  for (const { bookingId, ...request } of rows) {
    try {
      const outcome = await provider.charge(request);
      await settlePayment(pool, bookingId, request.paymentId, outcome);
      settled++;
    } catch (error) {
      // One bad payment must not stop the others. This one is tried again on the next run.
      onError(error);
    }
  }
  return settled;
}
