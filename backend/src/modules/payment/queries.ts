import type { PaymentPort, PaymentView } from '../booking/index.js';

/** Answers booking's questions about payments. */
export const paymentPort: PaymentPort = {
  async isProcessing(db, bookingId) {
    const { rowCount } = await db.query(
      "SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'processing'",
      [bookingId],
    );
    return rowCount !== 0;
  },

  async latest(db, bookingId) {
    const { rows } = await db.query<PaymentView>(
      'SELECT id, status FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1',
      [bookingId],
    );
    return rows[0] ?? null;
  },
};
