import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { Booking, ConcertEvent, TierAvailability } from '../api/types';
import {
  formatDatePart,
  formatEventTime,
  formatPrice,
  formatTimeLeft,
  TIER_NAMES,
} from '../format';
import { useAvailability } from '../hooks/useAvailability';
import { useCountdown } from '../hooks/useCountdown';
import { useUnpaidBookings } from '../hooks/useUnpaidBookings';
import { MAY_COME_BACK } from '../messages';
import { concertPath } from '../route';
import { DateBlock } from './DateBlock';

const FEW_LEFT = 20;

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
  const sorted = [...events.filter((event) => !isSoldOut(event)), ...events.filter(isSoldOut)];
  return (
    <main className="page-width">
      <div className="intro">
        <h1>Upcoming concerts</h1>
        <p>Choose a show and your tickets. We'll hold them while you pay.</p>
      </div>
      {events.length === 0 ? (
        <p className="muted">No concerts are on sale right now. Please check back soon.</p>
      ) : (
        <ul className="concerts" aria-label="Upcoming concerts">
          {sorted.map((event) => (
            <li key={event.id}>
              <ConcertCard
                event={event}
                isSoldOut={isSoldOut(event)}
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

interface StubProps {
  /** The buyer's own order for this concert, if it still has to be paid. */
  unpaid: Booking | undefined;
  onTimeUp: (bookingId: string) => void;
  onSoldOut: (eventId: string, isSoldOut: boolean) => void;
}

interface ConcertCardProps extends StubProps {
  event: ConcertEvent;
  isSoldOut: boolean;
}

function ConcertCard({ event, isSoldOut, ...stub }: ConcertCardProps) {
  // A sold-out concert has nothing to choose, but the buyer can still pay for their own order.
  const isLink = !isSoldOut || stub.unpaid !== undefined;
  // Without an href it is not a link. Another element would remount the stub and lose its stock.
  return (
    <a className="concert-card" href={isLink ? concertPath(event.id) : undefined}>
      <div className="concert-main">
        <DateBlock event={event} showYear />
        <div className="concert-details">
          <h2>{event.name}</h2>
          <p>{event.venue}</p>
          <ConcertTime event={event} />
        </div>
      </div>
      <ConcertStub eventId={event.id} {...stub} />
    </a>
  );
}

/** The time at the venue, as on the ticket, and the buyer's own time when that is different. */
function ConcertTime({ event: { startsAt, timeZone } }: { event: ConcertEvent }) {
  const isSameTime = formatEventTime(startsAt) === formatEventTime(startsAt, timeZone);
  const buyerTime = formatDatePart(startsAt, {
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
            {formatDatePart(startsAt, { dateStyle: 'long', timeZone })},{' '}
          </span>
          {formatDatePart(startsAt, {
            weekday: 'long',
            hour: 'numeric',
            minute: '2-digit',
            timeZone,
          })}
        </time>
        {!isSameTime && ' at the venue'}
      </p>
      {!isSameTime && <p className="muted">{buyerTime} your time</p>}
    </>
  );
}

/** The buyer's own unpaid order, or else what can still be bought. */
function ConcertStub({
  eventId,
  unpaid,
  onTimeUp,
  onSoldOut,
}: StubProps & { eventId: string }) {
  const { data: tiers, hasError } = useAvailability(eventId);
  // Reserved tickets may come back, so only a concert that is fully paid for counts as sold out.
  const isSoldOut = tiers?.every((tier) => tier.available === 0 && !tier.held) ?? false;
  // Before the screen updates, so the card never shows "Sold out" in its old place first.
  useLayoutEffect(() => onSoldOut(eventId, isSoldOut), [eventId, isSoldOut, onSoldOut]);

  // Shown even when the concert is sold out: the buyer's own tickets may be the last ones.
  if (unpaid) return <UnpaidStub booking={unpaid} onTimeUp={onTimeUp} />;

  const hasNoneLeft = tiers?.every((tier) => tier.available === 0) ?? false;
  return (
    <div className="concert-stub">
      <p className="concert-status">
        {tiers ? (
          <Stock tiers={tiers} />
        ) : (
          <span className="muted">{hasError ? "Couldn't load prices" : 'Loading prices…'}</span>
        )}
      </p>
      {!hasNoneLeft && <span className="concert-action">Choose tickets</span>}
    </div>
  );
}

interface UnpaidStubProps {
  booking: Booking;
  onTimeUp: StubProps['onTimeUp'];
}

function UnpaidStub({ booking, onTimeUp }: UnpaidStubProps) {
  const secondsLeft = useCountdown(booking.expiresAt, booking.serverTime);
  const isTimeUp = secondsLeft === 0;
  useEffect(() => {
    if (isTimeUp) onTimeUp(booking.id);
  }, [isTimeUp, booking.id, onTimeUp]);

  const count = booking.items.reduce((sum, item) => sum + item.quantity, 0);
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
  const onSale = tiers.filter((tier) => tier.available > 0);
  if (onSale.length === 0) {
    const mayComeBack = tiers.some((tier) => tier.held > 0);
    return (
      <>
        <strong className="concert-sold-out">{mayComeBack ? 'All reserved' : 'Sold out'}</strong>
        {mayComeBack && <span className="muted">{MAY_COME_BACK}</span>}
      </>
    );
  }

  const left = onSale.reduce((sum, tier) => sum + tier.available, 0);
  const isLow = left <= FEW_LEFT;
  const gone = tiers.filter((tier) => tier.available === 0);
  const reserved = gone.filter((tier) => tier.held > 0).map((tier) => TIER_NAMES[tier.code]);
  const soldOut = gone.filter((tier) => tier.held === 0).map((tier) => TIER_NAMES[tier.code]);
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
