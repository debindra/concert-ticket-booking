import type { ConcertEvent } from '../api/types';
import { formatEventTime } from '../format';
import { HOME_PATH } from '../route';
import { DateBlock } from './DateBlock';

export function EventHeader({ event }: { event: ConcertEvent }) {
  return (
    <div className="event-header">
      <div className="page-width">
        <a className="back-link" href={HOME_PATH}>
          <span aria-hidden="true">←</span> All concerts
        </a>
        <div className="event-heading">
          <DateBlock startsAt={event.startsAt} />
          <div className="event-title">
            <h1>{event.name}</h1>
            <p>{event.venue}</p>
            <p>
              <time dateTime={event.startsAt}>{formatEventTime(event.startsAt)}</time> (your time)
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
