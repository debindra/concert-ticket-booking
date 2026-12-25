import type { ConcertEvent } from '../api/types';
import { formatEventTime, isSameTimeAtVenue } from '../format';
import { HOME_PATH } from '../route';
import { DateBlock } from './DateBlock';

export function ConcertHeader({ event }: { event: ConcertEvent }) {
  const isSameTime = isSameTimeAtVenue(event);
  return (
    <div className="concert-header">
      <div className="page-width">
        <a className="back-link" href={HOME_PATH}>
          <span aria-hidden="true">←</span> All concerts
        </a>
        <div className="concert-heading">
          <DateBlock event={event} />
          <div className="concert-title">
            <h1>{event.name}</h1>
            <p>{event.venue}</p>
            <p>
              <time dateTime={event.startsAt}>{formatEventTime(event.startsAt, event.timeZone)}</time>
              {!isSameTime && ' (venue time)'}
            </p>
            {!isSameTime && <p>{formatEventTime(event.startsAt)} (your time)</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
