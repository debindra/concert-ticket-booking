import { formatDatePart } from '../format';

/** The month and day as a small paper tag. The full date is always written out next to it. */
export function DateBlock({ startsAt }: { startsAt: string }) {
  return (
    <div className="date-block" aria-hidden="true">
      <span>{formatDatePart(startsAt, { month: 'short' })}</span>
      <strong>{formatDatePart(startsAt, { day: 'numeric' })}</strong>
    </div>
  );
}
