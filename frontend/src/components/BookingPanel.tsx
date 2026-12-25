import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Booking, ConcertEvent, Payment, PaymentOutcome } from '../api/types';
import { bookingReference, formatEventTime, formatPrice, formatTimeLeft } from '../format';
import { useCountdown } from '../hooks/useCountdown';
import type { Message } from '../messages';
import { BookingTickets } from './BookingTickets';
import { Notice } from './Notice';
import { PrintTicket } from './PrintTicket';

const WARNING_SECONDS = 60;

interface BookingPanelProps {
  event: ConcertEvent;
  booking: Booking;
  payment: Payment | null;
  isPaying: boolean;
  /** We never learned whether the last payment worked. */
  isPaymentUnknown: boolean;
  isCancelling: boolean;
  progress: string | null;
  message: Message | null;
  onPay: (simulate: PaymentOutcome) => void;
  onCancel: () => void;
  onClose: () => void;
}

/** Shows the current booking: on hold, confirmed, or ended. */
export function BookingPanel(props: BookingPanelProps) {
  const { event, booking, payment, isPaying, isPaymentUnknown, onClose } = props;
  const secondsLeft = useCountdown(booking.expiresAt, booking.serverTime);

  if (booking.status === 'confirmed') {
    return <Confirmed event={event} booking={booking} onClose={onClose} />;
  }
  // While a payment is undecided, do not say that the hold ended or that nothing was charged. That
  // is also true after the server released the hold: the payment may turn out to need a refund.
  const isUndecided = isPaying || isPaymentUnknown;
  const isOver = booking.status !== 'held' || secondsLeft === 0;
  if (isOver && !isUndecided) {
    return <Ended reason={endReason(booking, payment)} onClose={onClose} />;
  }
  return <Held {...props} secondsLeft={secondsLeft} />;
}

function Held({
  event,
  booking,
  isPaying,
  isCancelling,
  progress,
  message,
  onPay,
  onCancel,
  secondsLeft,
}: BookingPanelProps & { secondsLeft: number }) {
  const [simulate, setSimulate] = useState<PaymentOutcome>('success');
  const isBusy = isPaying || isCancelling;
  const isLastMinute = secondsLeft <= WARNING_SECONDS;
  const time = formatTimeLeft(secondsLeft);

  // Buyers often switch tabs to find their card, so the tab itself shows the time left.
  useEffect(() => {
    const originalTitle = document.title;
    return () => {
      document.title = originalTitle;
    };
  }, []);
  useEffect(() => {
    document.title = `${time} left · ${event.name}`;
  }, [time, event.name]);

  return (
    <section
      aria-label="Your booking"
      className={isLastMinute ? 'stub stub-urgent' : 'stub stub-held'}
    >
      <div className="stub-band">
        <FocusedHeading>Complete your payment</FocusedHeading>
        <span role="timer">{time}</span>
      </div>
      <div className="stub-body">
        {/* Announced once, instead of reading out every second. */}
        <p role="status" className={isLastMinute ? 'timer-warning' : 'visually-hidden'}>
          {isLastMinute ? 'Less than a minute left' : ''}
        </p>

        <BookingTickets items={booking.items} />
        <div className="tear" />
        <p className="total">
          <span>Total</span>
          <strong>{formatPrice(booking.totalCents)}</strong>
        </p>

        {message && <Notice>{message.text}</Notice>}
        {progress && <Notice tone="info">{progress}</Notice>}

        <button
          type="button"
          className="button-primary"
          disabled={isBusy}
          onClick={() => onPay(simulate)}
        >
          {isPaying
            ? 'Processing payment…'
            : (message?.action ?? `Pay ${formatPrice(booking.totalCents)}`)}
        </button>
        <button type="button" className="button-link" disabled={isBusy} onClick={onCancel}>
          {isCancelling ? 'Cancelling…' : 'Cancel order'}
        </button>
      </div>
      {/* Part of the assignment, not of the product, so it sits outside the payment itself. */}
      <fieldset disabled={isBusy} className="simulate">
        <legend>Demo: payment result</legend>
        <label>
          <input
            type="radio"
            name="simulate"
            checked={simulate === 'success'}
            onChange={() => setSimulate('success')}
          />
          Payment succeeds
        </label>
        <label>
          <input
            type="radio"
            name="simulate"
            checked={simulate === 'failure'}
            onChange={() => setSimulate('failure')}
          />
          Payment fails
        </label>
      </fieldset>
    </section>
  );
}

interface ConfirmedProps {
  event: ConcertEvent;
  booking: Booking;
  onClose: () => void;
}

function Confirmed({ event, booking, onClose }: ConfirmedProps) {
  return (
    <section aria-label="Your booking" className="confirmed">
      <div className="stub stub-confirmed">
        <div className="stub-band">
          <FocusedHeading>Booking confirmed</FocusedHeading>
        </div>
        <div className="stub-body">
          <div className="ticket-event">
            <strong>{event.name}</strong>
            <span>{event.venue}</span>
            <span>
              <time dateTime={event.startsAt}>{formatEventTime(event.startsAt)}</time> (your time)
            </span>
          </div>
          <BookingTickets items={booking.items} />
          <div className="tear" />
          <p className="total">
            <span>Reference</span>
            <strong className="reference">{bookingReference(booking)}</strong>
          </p>
          <p className="total">
            <span>Paid</span>
            <strong>{formatPrice(booking.totalCents)}</strong>
          </p>
        </div>
      </div>
      <p className="muted">Find this booking any time under My bookings.</p>
      <PrintTicket event={event} booking={booking} className="button-primary" />
      <button type="button" className="button-secondary" onClick={onClose}>
        Book more tickets
      </button>
    </section>
  );
}

type EndReason = 'refunded' | 'cancelled' | 'timeRanOut';

/** A booking may still say "held" here, when its time ran out but the server has not released it. */
function endReason(booking: Booking, payment: Payment | null): EndReason {
  if (payment?.status === 'refunded') return 'refunded';
  return booking.status === 'cancelled' ? 'cancelled' : 'timeRanOut';
}

const END_MESSAGES: Record<EndReason, { heading: string; text: string }> = {
  refunded: {
    heading: 'Your time ran out',
    text: 'Your payment arrived after your time ran out, so we refunded you.',
  },
  cancelled: {
    heading: 'Order cancelled',
    text: 'This order was cancelled and its tickets were released. You were not charged.',
  },
  timeRanOut: {
    heading: 'Your time ran out',
    text: 'Your tickets were released so other people can buy them. You were not charged.',
  },
};

function Ended({ reason, onClose }: { reason: EndReason; onClose: () => void }) {
  const { heading, text } = END_MESSAGES[reason];
  return (
    <section aria-label="Your booking" className="stub stub-ended">
      <div className="stub-band">
        <FocusedHeading>{heading}</FocusedHeading>
      </div>
      <div className="stub-body">
        <p>{text}</p>
        <button type="button" className="button-primary" onClick={onClose}>
          Choose tickets again
        </button>
      </div>
    </section>
  );
}

/** Takes the focus when it appears, so keyboard and screen reader users follow the change. */
function FocusedHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h2 ref={heading} tabIndex={-1}>
      {children}
    </h2>
  );
}
