import { useEffect, useState } from 'react';
import type { ConcertEvent, TierCode } from '../api/types';
import { useAvailability } from '../hooks/useAvailability';
import { useBooking } from '../hooks/useBooking';
import { findShortages, messageFor } from '../messages';
import { countTickets, EMPTY_ORDER, MAX_TICKETS_PER_ORDER, toItems } from '../order';
import { BookingPanel } from './BookingPanel';
import { Notice } from './Notice';
import { OrderSummary } from './OrderSummary';
import { Steps } from './Steps';
import { TierRow } from './TierRow';

export function BookingPage({ event, userId }: { event: ConcertEvent; userId: string }) {
  const { data: tiers, hasError, refresh } = useAvailability(event.id);
  const booking = useBooking(userId, event.id);
  const [order, setOrder] = useState(EMPTY_ORDER);
  const { current, activity, holdError } = booking;

  // Every change to a booking can change what is left, so ask again straight away.
  const bookingState = current && `${current.booking.id}:${current.booking.status}`;
  useEffect(() => {
    void refresh();
  }, [bookingState, refresh]);

  // A confirmed order is finished, so the list starts again from zero.
  const isConfirmed = current?.booking.status === 'confirmed';
  useEffect(() => {
    if (isConfirmed) setOrder(EMPTY_ORDER);
  }, [isConfirmed]);

  function setQuantity(tier: TierCode, quantity: number): void {
    booking.clearHoldError();
    setOrder((previous) => ({ ...previous, [tier]: quantity }));
  }

  function resolveHoldError(): void {
    if (!holdError) return;
    if (holdError.code === 'SOLD_OUT') {
      for (const { tier, left } of findShortages(holdError, toItems(order)))
        setQuantity(tier, left);
      void refresh();
    } else {
      void booking.hold(toItems(order));
    }
  }

  function chooseAgain(): void {
    setOrder(EMPTY_ORDER);
    booking.close();
  }

  const status = current?.booking.status;
  const holdMessage = holdError && messageFor(holdError, toItems(order));

  // Once there is a booking it is the only thing to deal with, so it replaces the ticket choices.
  if (current) {
    return (
      <main className="page-width booking">
        <Steps current={status === 'confirmed' ? 3 : status === 'held' ? 2 : 1} />
        <BookingPanel
          key={current.booking.id}
          event={event}
          booking={current.booking}
          payment={current.payment}
          isPaying={activity === 'paying' || booking.isProcessing}
          isPaymentUnknown={booking.isPaymentUnknown}
          isCancelling={activity === 'cancelling'}
          progress={booking.progress}
          message={booking.panelMessage}
          onPay={(simulate) => void booking.pay(simulate)}
          onCancel={() => void booking.cancel()}
          onClose={chooseAgain}
        />
      </main>
    );
  }

  return (
    <main className="page-width layout">
      <Steps current={1} />
      <div className="tiers">
        {hasError && (
          <Notice action={{ label: 'Try again', onClick: () => void refresh() }}>
            We couldn't refresh the ticket numbers.
          </Notice>
        )}
        {!tiers && !hasError && <p className="muted">Loading tickets…</p>}
        {tiers?.map((tier) => (
          <TierRow
            key={tier.code}
            eventId={event.id}
            tier={tier}
            quantity={order[tier.code]}
            canAdd={countTickets(order) < MAX_TICKETS_PER_ORDER}
            isLocked={activity !== null}
            onChange={(quantity) => setQuantity(tier.code, quantity)}
          />
        ))}
      </div>

      {tiers && (
        <aside>
          {booking.info && <Notice tone="info">{booking.info}</Notice>}
          {holdMessage && (
            <Notice
              action={
                holdMessage.action
                  ? { label: holdMessage.action, onClick: resolveHoldError }
                  : undefined
              }
            >
              {holdMessage.text}
            </Notice>
          )}
          {booking.progress && <Notice tone="info">{booking.progress}</Notice>}
          <OrderSummary
            order={order}
            tiers={tiers}
            isHolding={activity === 'holding'}
            onHold={() => void booking.hold(toItems(order))}
          />
        </aside>
      )}
    </main>
  );
}
