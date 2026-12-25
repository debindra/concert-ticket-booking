import { withTransaction, type Pool } from '../../shared/db.js';
import { endBookings } from './lifecycle.js';

/**
 * Releases every hold that is past its deadline and returns how many it released.
 *
 * SKIP LOCKED makes this safe to run on several servers at once: each expired booking is handled by
 * one of them. It also skips a booking whose payment is being settled right now; if that payment
 * succeeds, the booking is confirmed and is no longer ours to release.
 */
export async function releaseExpired(pool: Pool): Promise<number> {
  return withTransaction(pool, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id FROM bookings WHERE status = 'held' AND expires_at <= clock_timestamp()
       ORDER BY expires_at FOR UPDATE SKIP LOCKED`,
    );
    if (rows.length > 0) {
      await endBookings(tx, rows.map((row) => row.id), 'expired');
    }
    return rows.length;
  });
}
