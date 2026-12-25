import type { Booking, BookingItem, ConcertEvent } from '../api/types';
import { bookingReference, formatDatePart, formatEventTime, formatPrice, seatName, TIER_NAMES } from '../format';
import { SITE_NAME } from '../site';

/** A confirmed booking laid out for paper: when and where first, the payment on the stub. */
export function PaperTicket({ event, booking }: { event: ConcertEvent; booking: Booking }) {
  const { startsAt, timeZone } = event;
  const buyerTime = formatEventTime(startsAt);
  const isSameTime = buyerTime === formatEventTime(startsAt, timeZone);
  const count = booking.items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <>
      <article className="paper-ticket">
        <div className="paper-main">
          <p className="paper-brand">
            <strong>{SITE_NAME}</strong>
            <span>Confirmed booking</span>
          </p>
          <h2>{event.name}</h2>
          <dl className="paper-when">
            <div>
              <dt>Date</dt>
              <dd>
                {formatDatePart(startsAt, {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  timeZone,
                })}
              </dd>
            </div>
            <div>
              <dt>Starts (venue time)</dt>
              <dd>
                {formatDatePart(startsAt, {
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZone,
                })}
              </dd>
            </div>
            <div className="paper-where">
              <dt>Venue</dt>
              <dd>{event.venue}</dd>
            </div>
          </dl>
          <ul className="paper-items">
            {booking.items.map((item) => (
              <li key={item.tier}>
                <strong>
                  {item.quantity} × {TIER_NAMES[item.tier]}
                </strong>
                <span>{describePlaces(item)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="paper-stub">
          <dl>
            <div>
              <dt>Reference</dt>
              <dd className="reference">{bookingReference(booking)}</dd>
            </div>
            <div>
              <dt>Tickets</dt>
              <dd>{count}</dd>
            </div>
            <div>
              <dt>Paid</dt>
              <dd>{formatPrice(booking.totalCents)}</dd>
            </div>
          </dl>
        </div>
      </article>
      {!isSameTime && <p className="paper-note">In your time zone, this is {buyerTime}.</p>}
    </>
  );
}

/** A standing ticket has a number too, but it is not a place to look for. */
function describePlaces({ tier, tickets }: BookingItem): string {
  const names = tickets.map(seatName).join(', ');
  if (tier === 'GA') return `Standing, ticket no. ${names}`;
  return `${tickets.length === 1 ? 'Seat' : 'Seats'} ${names}`;
}
