import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { Booking, ConcertEvent, TierAvailability } from '../api/types';
import { countBookedTickets } from '../booking';
import {
  formatDate,
  formatPrice,
  formatTimeLeft,
  isSameTimeAtVenue,
  TIER_NAMES,
} from '../format';
import { useAvailability } from '../hooks/useAvailability';
import { useCountdown } from '../hooks/useCountdown';
import { useUnpaidBookings } from '../hooks/useUnpaidBookings';
import { MAY_COME_BACK } from '../messages';
import { concertPath } from '../route';
import { stockStatus, type StockStatus } from '../stock';
import { DateBlock } from './DateBlock';

/** Low stock for a whole concert. A single tier has its own, lower limit. */
const FEW_LEFT_IN_CONCERT = 20;

interface ConcertListProps {
  userId: string;
  events: ConcertEvent[];
}

export function ConcertList({ userId, events }: ConcertListProps) {
  const { unpaid, remove } = useUnpaidBookings(userId);
  const [soldOutIds, setSoldOutIds] = useState<string[]>([]);
  const markSoldOut = useCallback((eventId: string, isSoldOut: boolean) => {
    setSoldOutIds((ids) => {
      if (ids.includes(eventId) === isSoldOut) return ids;
      return isSoldOut ? [...ids, eventId] : ids.filter((id) => id !== eventId);
    });
  }, []);
  // Concerts that can still be booked come first. Each part stays in date order.
  const isSoldOut = (event: ConcertEvent) => soldOutIds.includes(event.id);
  const upcoming = events.filter((event) => !event.hasStarted);
  const sorted = [...upcoming.filter((event) => !isSoldOut(event)), ...upcoming.filter(isSoldOut)];
  return (
    <main className="page-width">
      <div className="intro">
        <h1>Upcoming concerts</h1>
        <p>Choose a show and your tickets. We'll hold them while you pay.</p>
      </div>
      {upcoming.length === 0 ? (
        <p className="muted">No concerts are on sale right now. Please check back soon.</p>
      ) : (
        <ul className="concerts" aria-label="Upcoming concerts">
          {sorted.map((event) => (
            <li key={event.id}>
              <ConcertCard
                event={event}
                unpaid={unpaid.find((booking) => booking.eventId === event.id)}
                onTimeUp={remove}
                onSoldOut={markSoldOut}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

interface ConcertCardProps {
  event: ConcertEvent;
  /** The buyer's own order for this concert, if it still has to be paid. */
  unpaid: Booking | undefined;
  onTimeUp: (bookingId: string) => void;
  onSoldOut: (eventId: string, isSoldOut: boolean) => void;
}

function ConcertCard({ event, unpaid, onTimeUp, onSoldOut }: ConcertCardProps) {
  const { data: tiers, hasError } = useAvailability(event.id);
  const isSoldOut = tiers !== null && stockStatus(tiers) === 'soldOut';
  // Before the screen updates, so the card never shows "Sold out" in its old place first.
  useLayoutEffect(() => onSoldOut(event.id, isSoldOut), [event.id, isSoldOut, onSoldOut]);

  const content = (
    <>
      <div className="concert-main">
        <DateBlock event={event} showYear />
        <div className="concert-details">
          <h2>{event.name}</h2>
          <p>{event.venue}</p>
          <ConcertTime event={event} />
        </div>
      </div>
      {/* Shown even when the concert is sold out: the buyer's own tickets may be the last ones. */}
      {unpaid ? (
        <UnpaidStub booking={unpaid} onTimeUp={onTimeUp} />
      ) : (
        <StockStub tiers={tiers} hasError={hasError} />
      )}
    </>
  );

  // A sold-out concert has nothing to choose, but the buyer can still pay for their own order.
  if (isSoldOut && !unpaid) {
    return <div className="concert-card concert-card-sold-out">{content}</div>;
  }
  return (
    <a className="concert-card" href={concertPath(event.id)}>
      {content}
    </a>
  );
}

/** The time at the venue, as on the ticket, and the buyer's own time when that is different. */
function ConcertTime({ event }: { event: ConcertEvent }) {
  const { startsAt, timeZone } = event;
  const isSameTime = isSameTimeAtVenue(event);
  const buyerTime = formatDate(startsAt, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
  return (
    <>
      <p>
        <time dateTime={startsAt}>
          {/* The date block shows this, but screen readers skip the block. */}
          <span className="visually-hidden">
            {formatDate(startsAt, { dateStyle: 'long', timeZone })},{' '}
          </span>
          {formatDate(startsAt, {
            weekday: 'long',
            hour: 'numeric',
            minute: '2-digit',
            timeZone,
          })}
        </time>
        {!isSameTime && ' (venue time)'}
      </p>
      {!isSameTime && <p className="muted">{buyerTime} (your time)</p>}
    </>
  );
}

interface StockStubProps {
  tiers: TierAvailability[] | null;
  hasError: boolean;
}

/** What can still be bought. */
function StockStub({ tiers, hasError }: StockStubProps) {
  // While the stock is unknown the concert can still be opened.
  const canChoose = !tiers || stockStatus(tiers) === 'onSale';
  return (
    <div className="concert-stub">
      <p className="concert-status">
        {tiers ? (
          <Stock tiers={tiers} />
        ) : (
          <span className="muted">{hasError ? "Couldn't load prices" : 'Loading prices…'}</span>
        )}
      </p>
      {canChoose && <span className="concert-action">Choose tickets</span>}
    </div>
  );
}

interface UnpaidStubProps {
  booking: Booking;
  onTimeUp: (bookingId: string) => void;
}

function UnpaidStub({ booking, onTimeUp }: UnpaidStubProps) {
  const secondsLeft = useCountdown(booking.expiresAt, booking.serverTime);
  const isTimeUp = secondsLeft === 0;
  useEffect(() => {
    if (isTimeUp) onTimeUp(booking.id);
  }, [isTimeUp, booking.id, onTimeUp]);

  const count = countBookedTickets(booking);
  return (
    <div className="concert-stub concert-stub-unpaid">
      <p className="concert-status">
        <span className="badge badge-held">Awaiting payment</span>
        <strong>{formatTimeLeft(secondsLeft)} left</strong>
        <span className="muted">
          {count} {count === 1 ? 'ticket' : 'tickets'} · {formatPrice(booking.totalCents)}
        </span>
      </p>
      <span className="concert-action">Complete payment</span>
    </div>
  );
}

function Stock({ tiers }: { tiers: TierAvailability[] }) {
  const status = stockStatus(tiers);
  if (status === 'soldOut') return <strong className="concert-sold-out">Sold out</strong>;
  if (status === 'allReserved') {
    return (
      <>
        <strong className="concert-sold-out">All reserved</strong>
        <span className="muted">{MAY_COME_BACK}</span>
      </>
    );
  }

  const onSale = tiers.filter((tier) => tier.available > 0);
  const left = onSale.reduce((sum, tier) => sum + tier.available, 0);
  const isLow = left <= FEW_LEFT_IN_CONCERT;
  const namesOfTiers = (wanted: StockStatus) =>
    tiers.filter((tier) => stockStatus([tier]) === wanted).map((tier) => TIER_NAMES[tier.code]);
  const reserved = namesOfTiers('allReserved');
  const soldOut = namesOfTiers('soldOut');
  return (
    <>
      <strong>From {formatPrice(Math.min(...onSale.map((tier) => tier.priceCents)))}</strong>
      <span className={isLow ? 'stock-low' : 'muted'}>
        {isLow && 'Only '}
        {left} {left === 1 ? 'ticket' : 'tickets'} left
      </span>
      {reserved.length > 0 && <span className="muted">{reserved.join(', ')} all reserved</span>}
      {soldOut.length > 0 && <span className="muted">{soldOut.join(', ')} sold out</span>}
    </>
  );
}
