import type { Db } from '../../shared/db.js';
import type { TierCode } from '../../shared/types.js';
import { isTogether } from './allocate.js';
import type { BookingItemView, BookingView, Ticket } from './types.js';

type BookingFields = Omit<BookingView, 'items'>;
type ItemFields = Omit<BookingItemView, 'seatedTogether' | 'tickets'> & { isNumbered: boolean };

/** Loads a booking as the client sees it. */
export async function loadBookingView(db: Db, bookingId: string): Promise<BookingView> {
  const bookings = await db.query<BookingFields>(
    `SELECT id, event_id AS "eventId", status, total_cents AS "totalCents",
            expires_at AS "expiresAt", clock_timestamp() AS "serverTime"
     FROM bookings WHERE id = $1`,
    [bookingId],
  );
  const booking = bookings.rows[0];
  if (!booking) throw new Error(`Booking ${bookingId} is missing`);

  const items = await db.query<ItemFields>(
    `SELECT i.tier_code AS tier, i.quantity, i.unit_price_cents AS "unitPriceCents",
            t.is_numbered AS "isNumbered"
     FROM booking_items i
     JOIN bookings b ON b.id = i.booking_id
     JOIN tiers t ON t.event_id = b.event_id AND t.code = i.tier_code
     WHERE i.booking_id = $1 ORDER BY i.unit_price_cents DESC`,
    [bookingId],
  );
  const tickets = await db.query<Ticket & { tier: TierCode }>(
    `SELECT id, tier_code AS tier, row_label AS "rowLabel", seat_no AS "seatNo"
     FROM tickets WHERE booking_id = $1 ORDER BY row_label, seat_no`,
    [bookingId],
  );

  return {
    ...booking,
    items: items.rows.map(({ isNumbered, ...item }) => {
      const own = tickets.rows
        .filter((ticket) => ticket.tier === item.tier)
        .map(({ id, rowLabel, seatNo }) => ({ id, rowLabel, seatNo }));
      const seatedTogether = isNumbered && own.length > 0 ? isTogether(own) : null;
      return { ...item, seatedTogether, tickets: own };
    }),
  };
}
