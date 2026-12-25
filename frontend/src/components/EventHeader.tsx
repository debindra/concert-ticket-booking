import type { ConcertEvent } from '../api/types';
import { formatEventTime } from '../format';
import { HOME_PATH } from '../route';
import { DateBlock } from './DateBlock';

export function EventHeader({ event }: { event: ConcertEvent }) {
  const venueTime = formatEventTime(event.startsAt, event.timeZone);
  const buyerTime = formatEventTime(event.startsAt);
  return (
    <div className="event-header">
      <div className="page-width">
        <a className="back-link" href={HOME_PATH}>
          <span aria-hidden="true">←</span> All concerts
        </a>
        <div className="event-heading">
          <DateBlock event={event} />
          <div className="event-title">
            <h1>{event.name}</h1>
            <p>{event.venue}</p>
            <p>
              <time dateTime={event.startsAt}>{venueTime}</time>
              {buyerTime !== venueTime && ' (venue time)'}
            </p>
            {buyerTime !== venueTime && <p>{buyerTime} (your time)</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
