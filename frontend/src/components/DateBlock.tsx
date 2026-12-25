import type { ConcertEvent } from '../api/types';
import { formatDatePart } from '../format';

interface DateBlockProps {
  event: ConcertEvent;
  /** For places where the year is not written next to it. */
  showYear?: boolean;
}

/** The date at the venue as a small paper tag. The full date is always given as text next to it. */
export function DateBlock({ event: { startsAt, timeZone }, showYear = false }: DateBlockProps) {
  return (
    <div className="date-block" aria-hidden="true">
      <span>{formatDatePart(startsAt, { month: 'short', timeZone })}</span>
      <strong>{formatDatePart(startsAt, { day: 'numeric', timeZone })}</strong>
      {showYear && <small>{formatDatePart(startsAt, { year: 'numeric', timeZone })}</small>}
    </div>
  );
}
