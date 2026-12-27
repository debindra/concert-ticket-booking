import type { Db } from '../../shared/db.js';
import type { Ticket, TierCode } from '../../shared/types.js';
import { isTogether } from './allocate.js';
import type { BookingItemView, BookingView } from './types.js';

type BookingFields = Omit<BookingView, 'items'>;
type ItemFields = Omit<BookingItemView, 'seatedTogether' | 'tickets'> & {
  bookingId: string;
  isNumbered: boolean;
};
type TicketFields = Ticket & { bookingId: string; tier: TierCode };

/** Loads a booking as the client sees it. */
export async function loadBookingView(db: Db, bookingId: string): Promise<BookingView> {
  const [booking] = await loadBookingViews(db, [bookingId]);
  if (!booking) throw new Error(`Booking ${bookingId} is missing`);
  return booking;
}

/**
 * Loads many bookings as the client sees them, in the order of `bookingIds`.
 *
 * It always sends three queries, however long the list is.
 */
export async function loadBookingViews(db: Db, bookingIds: string[]): Promise<BookingView[]> {
  if (bookingIds.length === 0) return [];
  const bookings = await db.query<BookingFields>(
    `SELECT id, event_id AS "eventId", status, total_cents AS "totalCents",
            expires_at AS "expiresAt", clock_timestamp() AS "serverTime"
     FROM bookings WHERE id = ANY($1)`,
    [bookingIds],
  );
  const items = await db.query<ItemFields>(
    `SELECT i.booking_id AS "bookingId", i.tier_code AS tier, i.quantity,
            i.unit_price_cents AS "unitPriceCents", t.is_numbered AS "isNumbered"
     FROM booking_items i
     JOIN bookings b ON b.id = i.booking_id
     JOIN tiers t ON t.event_id = b.event_id AND t.code = i.tier_code
     WHERE i.booking_id = ANY($1) ORDER BY i.unit_price_cents DESC`,
    [bookingIds],
  );
  const tickets = await db.query<TicketFields>(
    `SELECT booking_id AS "bookingId", id, tier_code AS tier, row_label AS "rowLabel",
            seat_no AS "seatNo"
     FROM tickets WHERE booking_id = ANY($1) ORDER BY row_label, seat_no`,
    [bookingIds],
  );

  const bookingsById = new Map(bookings.rows.map((booking) => [booking.id, booking]));
  return bookingIds.flatMap((bookingId) => {
    const booking = bookingsById.get(bookingId);
    if (!booking) return [];
    return {
      ...booking,
      items: items.rows
        .filter((item) => item.bookingId === bookingId)
        .map(({ tier, quantity, unitPriceCents, isNumbered }) => {
          const own = tickets.rows
            .filter((ticket) => ticket.bookingId === bookingId && ticket.tier === tier)
            .map(({ id, rowLabel, seatNo }) => ({ id, rowLabel, seatNo }));
          const seatedTogether = isNumbered && own.length > 0 ? isTogether(own) : null;
          return { tier, quantity, unitPriceCents, seatedTogether, tickets: own };
        }),
    };
  });
}
