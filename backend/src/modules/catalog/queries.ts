import type { Db } from '../../shared/db.js';
import { AppError } from '../../shared/errors.js';
import type { Ticket, TierCode } from '../../shared/types.js';
import { isUuid } from '../../shared/uuid.js';

export interface EventSummary {
  id: string;
  name: string;
  venue: string;
  startsAt: Date;
  /** The venue's IANA time zone, such as Asia/Tokyo. */
  timeZone: string;
  /** Tickets are no longer sold, but past bookings still need the concert's details. */
  hasStarted: boolean;
}

export interface Tier {
  code: TierCode;
  priceCents: number;
  isNumbered: boolean;
}

export interface TierAvailability extends Tier {
  available: number;
  /** Reserved but not paid for, so these may come back on sale. */
  held: number;
  total: number;
}

export async function listEvents(db: Db): Promise<EventSummary[]> {
  const { rows } = await db.query<EventSummary>(
    `SELECT id, name, venue, starts_at AS "startsAt", time_zone AS "timeZone",
            starts_at <= now() AS "hasStarted"
     FROM events ORDER BY starts_at, id`,
  );
  return rows;
}

/** Throws EVENT_STARTED once the event has begun. */
export async function assertNotStarted(db: Db, eventId: string): Promise<void> {
  const { rowCount } = await db.query('SELECT 1 FROM events WHERE id = $1 AND starts_at <= now()', [
    eventId,
  ]);
  if (rowCount) {
    throw new AppError(
      409,
      'EVENT_STARTED',
      'This concert has already started, so its tickets are no longer on sale.',
    );
  }
}

/** The event's tiers, most expensive first. Throws EVENT_NOT_FOUND for an unknown event. */
export async function getTiers(db: Db, eventId: string): Promise<Tier[]> {
  if (!isUuid(eventId)) throw eventNotFound();
  const { rows } = await db.query<Tier>(
    `SELECT code, price_cents AS "priceCents", is_numbered AS "isNumbered"
     FROM tiers WHERE event_id = $1 ORDER BY price_cents DESC`,
    [eventId],
  );
  if (rows.length === 0) throw eventNotFound();
  return rows;
}

export async function getAvailability(db: Db, eventId: string): Promise<TierAvailability[]> {
  const tiers = await getTiers(db, eventId);
  const { rows } = await db.query<Pick<TierAvailability, 'code' | 'available' | 'held' | 'total'>>(
    `SELECT tier_code AS code,
            COUNT(*) FILTER (WHERE status = 'available')::int AS available,
            COUNT(*) FILTER (WHERE status = 'held')::int AS held,
            COUNT(*)::int AS total
     FROM tickets WHERE event_id = $1 GROUP BY tier_code`,
    [eventId],
  );
  const counts = new Map(rows.map((row) => [row.code, row]));
  return tiers.map((tier) => ({
    ...tier,
    available: counts.get(tier.code)?.available ?? 0,
    held: counts.get(tier.code)?.held ?? 0,
    total: counts.get(tier.code)?.total ?? 0,
  }));
}

export async function listAvailableTickets(
  db: Db,
  eventId: string,
  tier: TierCode,
): Promise<Ticket[]> {
  await getTiers(db, eventId);
  const { rows } = await db.query<Ticket>(
    `SELECT id, row_label AS "rowLabel", seat_no AS "seatNo"
     FROM tickets WHERE event_id = $1 AND tier_code = $2 AND status = 'available'
     ORDER BY row_label, seat_no`,
    [eventId, tier],
  );
  return rows;
}

function eventNotFound(): AppError {
  return new AppError(404, 'EVENT_NOT_FOUND', 'This event does not exist.');
}
