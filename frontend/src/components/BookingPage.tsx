import { useEffect, useState } from 'react';
import type { Booking, ConcertEvent, TierCode } from '../api/types';
import { useAvailability } from '../hooks/useAvailability';
import { useCheckout } from '../hooks/useCheckout';
import { findShortages, messageFor } from '../messages';
import { countTickets, EMPTY_ORDER, MAX_TICKETS_PER_ORDER, toItems } from '../order';
import { BookingPanel } from './BookingPanel';
import { Notice } from './Notice';
import { OrderSummary } from './OrderSummary';
import { Steps } from './Steps';
import { TierRow } from './TierRow';

/** An ended booking leads back to the first step. */
const STEP_OF: Record<Booking['status'], 1 | 2 | 3> = {
  held: 2,
  confirmed: 3,
  expired: 1,
  cancelled: 1,
};

export function BookingPage({ event, userId }: { event: ConcertEvent; userId: string }) {
  const { data: tiers, hasError, refresh } = useAvailability(event.id);
  const checkout = useCheckout(userId, event.id);
  const [order, setOrder] = useState(EMPTY_ORDER);
  const { current, activity, holdError } = checkout;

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
    checkout.clearHoldError();
    setOrder((previous) => ({ ...previous, [tier]: quantity }));
  }

  function resolveHoldError(): void {
    if (!holdError) return;
    if (holdError.code === 'SOLD_OUT') {
      for (const { tier, left } of findShortages(holdError, toItems(order)))
        setQuantity(tier, left);
      void refresh();
    } else {
      void checkout.hold(toItems(order));
    }
  }

  function chooseAgain(): void {
    setOrder(EMPTY_ORDER);
    checkout.close();
  }

  const holdMessage = holdError && messageFor(holdError, toItems(order));

  // Once there is a booking it is the only thing to deal with, so it replaces the ticket choices.
  if (current) {
    return (
      <main className="page-width booking">
        <Steps current={STEP_OF[current.booking.status]} />
        <BookingPanel
          key={current.booking.id}
          event={event}
          booking={current.booking}
          payment={current.payment}
          isPaying={activity === 'paying' || checkout.isProcessing}
          isPaymentUnknown={checkout.isPaymentUnknown}
          isCancelling={activity === 'cancelling'}
          progress={checkout.progress}
          message={checkout.panelMessage}
          onPay={(simulate) => void checkout.pay(simulate)}
          onCancel={() => void checkout.cancel()}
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
          {checkout.info && <Notice tone="info">{checkout.info}</Notice>}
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
          {checkout.progress && <Notice tone="info">{checkout.progress}</Notice>}
          <OrderSummary
            order={order}
            tiers={tiers}
            isHolding={activity === 'holding'}
            onHold={() => void checkout.hold(toItems(order))}
          />
        </aside>
      )}
    </main>
  );
}
