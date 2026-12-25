import type { Tx } from '../../shared/db.js';
import type { Ticket, TierCode } from '../../shared/types.js';

interface TicketRequest {
  tier: TierCode;
  quantity: number;
  isNumbered: boolean;
}

/**
 * Locks tickets for one line of an order, or returns null if it cannot get enough.
 *
 * GA numbers are not places to sit, so only numbered tiers look for neighbouring seats. If a group
 * cannot sit together, it gets split seats and is told so before paying.
 */
export async function allocate(
  tx: Tx,
  eventId: string,
  { tier, quantity, isNumbered }: TicketRequest,
): Promise<Ticket[] | null> {
  if (isNumbered) {
    const together = await allocateTogether(tx, eventId, tier, quantity);
    if (together) return together;
  }
  return allocateAny(tx, eventId, tier, quantity);
}

/**
 * Locks any `quantity` available tickets, lowest first, or returns null if it cannot get enough.
 *
 * This query is what prevents double-booking:
 * - FOR UPDATE locks each chosen row until this transaction ends, so no other transaction can
 *   choose the same ticket in the meantime.
 * - SKIP LOCKED passes over rows that another buyer has locked. Buyers never queue behind each
 *   other, and because nobody waits for a ticket, two orders cannot deadlock over tickets.
 * - Once it has the lock, Postgres checks `status = 'available'` again on the newest version of
 *   the row, so a ticket that was taken a moment ago is not returned.
 *
 * After null, the caller must roll back to release the tickets that were locked.
 */
export async function allocateAny(
  tx: Tx,
  eventId: string,
  tier: TierCode,
  quantity: number,
): Promise<Ticket[] | null> {
  const { rows } = await tx.query<Ticket>(
    `SELECT id, row_label AS "rowLabel", seat_no AS "seatNo" FROM tickets
     WHERE event_id = $1 AND tier_code = $2 AND status = 'available'
     ORDER BY row_label, seat_no LIMIT $3
     FOR UPDATE SKIP LOCKED`,
    [eventId, tier, quantity],
  );
  return rows.length === quantity ? rows : null;
}

/** How many different gaps to try before accepting seats that are not together. */
const MAX_GAPS_TO_TRY = 3;

/**
 * Locks `quantity` neighbouring seats in one row, or returns null and keeps nothing locked.
 *
 * It prefers the shortest gap that fits: filling a gap of 2 with a pair keeps the longer gaps for
 * larger groups. Equally short gaps are tried in random order so that simultaneous buyers spread out.
 */
export async function allocateTogether(
  tx: Tx,
  eventId: string,
  tier: TierCode,
  quantity: number,
): Promise<Ticket[] | null> {
  // In an unbroken gap, seat number and row number rise together, so their difference is constant
  // and can identify the gap. This read takes no locks: it is only a hint about where to look.
  const gaps = await tx.query<{ rowLabel: string; firstSeat: number }>(
    `WITH free AS (
       SELECT row_label, seat_no,
              seat_no - ROW_NUMBER() OVER (PARTITION BY row_label ORDER BY seat_no) AS gap
       FROM tickets WHERE event_id = $1 AND tier_code = $2 AND status = 'available'
     )
     SELECT row_label AS "rowLabel", MIN(seat_no) AS "firstSeat" FROM free
     GROUP BY row_label, gap HAVING COUNT(*) >= $3
     ORDER BY COUNT(*), random() LIMIT $4`,
    [eventId, tier, quantity, MAX_GAPS_TO_TRY],
  );

  for (const { rowLabel, firstSeat } of gaps.rows) {
    await tx.query('SAVEPOINT gap');
    // The race is decided here. Another buyer may have taken a seat since the read above, so lock
    // these exact seats and check again that each one is available.
    const { rows } = await tx.query<Ticket>(
      `SELECT id, row_label AS "rowLabel", seat_no AS "seatNo" FROM tickets
       WHERE event_id = $1 AND tier_code = $2 AND row_label = $3
         AND seat_no BETWEEN $4 AND $5 AND status = 'available'
       ORDER BY seat_no
       FOR UPDATE SKIP LOCKED`,
      [eventId, tier, rowLabel, firstSeat, firstSeat + quantity - 1],
    );
    if (rows.length === quantity) return rows;
    // Release the seats we did lock, so that other buyers can have them.
    await tx.query('ROLLBACK TO SAVEPOINT gap');
  }
  return null;
}

/** True when the seats are side by side in one row. */
export function isTogether(tickets: Ticket[]): boolean {
  const sorted = [...tickets].sort((a, b) => a.seatNo - b.seatNo);
  const first = sorted[0];
  return (
    first !== undefined &&
    sorted.every((t, i) => t.rowLabel === first.rowLabel && t.seatNo === first.seatNo + i)
  );
}
