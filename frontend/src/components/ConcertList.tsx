import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ConcertEvent, TierAvailability } from '../api/types';
import { formatEventTime, formatPrice } from '../format';
import { concertPath } from '../route';
import { DateBlock } from './DateBlock';

export function ConcertList({ events }: { events: ConcertEvent[] }) {
  return (
    <main className="page-width">
      <div className="intro">
        <h1>Upcoming concerts</h1>
        <p>Choose a show and your tickets. We reserve them for 5 minutes while you pay.</p>
      </div>
      <ul className="concerts" aria-label="Upcoming concerts">
        {events.map((event) => (
          <li key={event.id}>
            <a className="concert-row" href={concertPath(event.id)}>
              <DateBlock startsAt={event.startsAt} />
              <div className="concert-details">
                <h2>{event.name}</h2>
                <p>{event.venue}</p>
                <p className="muted">
                  <time dateTime={event.startsAt}>{formatEventTime(event.startsAt)}</time>
                </p>
              </div>
              <ConcertStatus eventId={event.id} />
              <span className="row-arrow" aria-hidden="true">
                ›
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}

/** The lowest price and how many tickets are left. It stays empty if that cannot be loaded. */
function ConcertStatus({ eventId }: { eventId: string }) {
  const [tiers, setTiers] = useState<TierAvailability[] | null>(null);

  useEffect(() => {
    let isCurrent = true;
    api.availability(eventId).then(
      (result) => isCurrent && setTiers(result.tiers),
      () => undefined,
    );
    return () => {
      isCurrent = false;
    };
  }, [eventId]);

  if (!tiers || tiers.length === 0) return <p className="concert-status">&nbsp;</p>;
  const left = tiers.reduce((sum, tier) => sum + tier.available, 0);
  if (left === 0) return <p className="concert-status muted">Sold out</p>;
  const lowestPrice = Math.min(...tiers.map((tier) => tier.priceCents));
  return (
    <p className="concert-status">
      <strong>From {formatPrice(lowestPrice)}</strong>
      <span className="muted">{left} tickets left</span>
    </p>
  );
}
