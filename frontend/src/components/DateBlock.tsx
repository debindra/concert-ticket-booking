import type { ConcertEvent } from '../api/types';
import { formatDate } from '../format';

interface DateBlockProps {
  event: ConcertEvent;
  /** For places where the year is not written next to it. */
  showYear?: boolean;
}

/** The date at the venue as a small paper tag. The full date is always given as text next to it. */
export function DateBlock({ event: { startsAt, timeZone }, showYear = false }: DateBlockProps) {
  return (
    <div className="date-block" aria-hidden="true">
      <span>{formatDate(startsAt, { month: 'short', timeZone })}</span>
      <strong>{formatDate(startsAt, { day: 'numeric', timeZone })}</strong>
      {showYear && <small>{formatDate(startsAt, { year: 'numeric', timeZone })}</small>}
    </div>
  );
}
