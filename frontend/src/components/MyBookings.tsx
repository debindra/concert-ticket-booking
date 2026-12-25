import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Booking, ConcertEvent } from '../api/types';
import { bookingReference, formatEventTime, formatPrice, seatName, TIER_NAMES } from '../format';
import { Notice } from './Notice';
import { PrintTicket } from './PrintTicket';

const STATUS: Record<Booking['status'], string> = {
  held: 'Awaiting payment',
  confirmed: 'Confirmed',
  expired: 'Time ran out',
  cancelled: 'Cancelled',
};

const isOver = ({ status }: Booking) => status === 'expired' || status === 'cancelled';

interface MyBookingsProps {
  userId: string;
  events: ConcertEvent[];
}

export function MyBookings({ userId, events }: MyBookingsProps) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [hasError, setHasError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [isClearing, setIsClearing] = useState(false);
  const [hasClearError, setHasClearError] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    api.bookings(userId).then(
      (result) => {
        if (!isCurrent) return;
        setBookings(result.bookings);
        setHasError(false);
      },
      () => isCurrent && setHasError(true),
    );
    return () => {
      isCurrent = false;
    };
  }, [userId, attempt]);

  async function clearHistory(): Promise<void> {
    setIsClearing(true);
    setHasClearError(false);
    try {
      await api.clearHistory(userId);
      setAttempt((n) => n + 1);
    } catch {
      setHasClearError(true);
    } finally {
      setIsClearing(false);
    }
  }

  return (
    <main className="page-width">
      <div className="page-heading">
        <h1>My bookings</h1>
        {bookings?.some(isOver) && (
          <button
            type="button"
            className="button-link"
            disabled={isClearing}
            onClick={() => void clearHistory()}
          >
            {isClearing ? 'Clearing…' : 'Clear cancelled and expired'}
          </button>
        )}
      </div>
      {hasClearError && <Notice>We couldn't clear your history. Please try again.</Notice>}
      {hasError && (
        <Notice action={{ label: 'Try again', onClick: () => setAttempt((n) => n + 1) }}>
          We couldn't load your bookings.
        </Notice>
      )}
      {!bookings && !hasError && <p className="muted">Loading bookings…</p>}
      {bookings?.length === 0 && <p className="muted">You have no bookings yet.</p>}
      {bookings && bookings.length > 0 && (
        <ul aria-label="My bookings" className="booking-list">
          {bookings.map((booking) => (
            <PastBooking
              key={booking.id}
              booking={booking}
              event={events.find((event) => event.id === booking.eventId)}
            />
          ))}
        </ul>
      )}
    </main>
  );
}

interface PastBookingProps {
  booking: Booking;
  event: ConcertEvent | undefined;
}

function PastBooking({ booking, event }: PastBookingProps) {
  return (
    <li className={isOver(booking) ? 'past-booking past-booking-over' : 'past-booking'}>
      <div className="past-booking-line">
        <h2>{event?.name ?? 'Concert'}</h2>
        <span className={`badge badge-${booking.status}`}>{STATUS[booking.status]}</span>
      </div>
      {event && (
        <p className="muted">
          <span>{event.venue}</span> ·{' '}
          <time dateTime={event.startsAt}>{formatEventTime(event.startsAt)}</time>
        </p>
      )}
      <ul className="past-booking-tickets">
        {booking.items.map((item) => (
          <li key={item.tier}>
            {item.quantity} × {TIER_NAMES[item.tier]}
            {item.tickets.length > 0 && (
              <span className="muted"> · {item.tickets.map(seatName).join(', ')}</span>
            )}
          </li>
        ))}
      </ul>
      <div className="past-booking-line">
        <span className="muted">
          Reference <span className="reference">{bookingReference(booking)}</span>
        </span>
        <strong>{formatPrice(booking.totalCents)}</strong>
      </div>
      {event && booking.status === 'confirmed' && (
        <div>
          <PrintTicket event={event} booking={booking} className="button-link" />
        </div>
      )}
    </li>
  );
}
