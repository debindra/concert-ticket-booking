import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client';
import type { BookingWithPayment, OrderItem } from '../api/types';
import {
  CHECKING_PAYMENT,
  HOLD_CANCELLED,
  messageFor,
  type Message,
  PAYMENT_FAILED,
  PAYMENT_UNKNOWN,
  TRYING_AGAIN,
} from '../messages';

const RETRY_DELAY_MS = 1_000;
const MAX_ATTEMPTS = 5;

type Activity = 'restoring' | 'holding' | 'paying' | 'cancelling' | null;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One user's current booking: hold, pay, cancel, and recovery from dropped connections.
 *
 * The rule for retries: a request with an unknown result is repeated with the SAME idempotency key,
 * because the first copy may have worked. A new key is used only after a definite answer.
 */
export function useBooking(userId: string, eventId: string) {
  const [current, setCurrent] = useState<BookingWithPayment | null>(null);
  const [activity, setActivity] = useState<Activity>('restoring');
  /** What we are waiting for, such as "Trying again…". */
  const [progress, setProgress] = useState<string | null>(null);
  const [holdError, setHoldError] = useState<ApiError | null>(null);
  const [panelMessage, setPanelMessage] = useState<Message | null>(null);
  /** We asked for a payment and never learned the result. */
  const [isPaymentUnknown, setIsPaymentUnknown] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  const holdKey = useRef<{ order: string; key: string } | null>(null);
  const paymentKey = useRef<string | null>(null);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  /** Repeats `send` while the answer is unknown or the server is busy. */
  const sendUntilAnswered = useCallback(
    async <T>(send: () => Promise<T>, unknownMessage: string): Promise<T> => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await send();
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          const canRepeat = error.isOutcomeUnknown || error.code === 'BUSY';
          if (!canRepeat || attempt === MAX_ATTEMPTS || !isMounted.current) throw error;
          setProgress(error.code === 'BUSY' ? TRYING_AGAIN : unknownMessage);
          await wait(RETRY_DELAY_MS);
        }
      }
    },
    [],
  );

  const show = useCallback((next: BookingWithPayment) => {
    setCurrent(next);
    // The unknown payment is explained once the server knows of it, or the booking is over.
    if (next.payment || next.booking.status !== 'held') setIsPaymentUnknown(false);
    // A repeated check of a failed attempt must not hide the reason it failed.
    if (next.payment?.status === 'failed' && next.booking.status === 'held') {
      paymentKey.current = null;
      setPanelMessage(PAYMENT_FAILED);
    }
  }, []);

  // After a refresh, pick up a hold or a payment that is still running. A user has at most one
  // active hold per concert, and it is always their newest booking for that concert.
  useEffect(() => {
    let isCurrent = true;
    (async () => {
      try {
        const { bookings } = await api.bookings(userId);
        const newest = bookings.find((item) => item.eventId === eventId);
        if (!newest) return;
        const found = await api.booking(userId, newest.id);
        const { booking, payment } = found;
        const isLive =
          booking.status === 'held' &&
          Date.parse(booking.expiresAt) > Date.parse(booking.serverTime);
        if (isCurrent && (isLive || payment?.status === 'processing')) show(found);
      } catch {
        // Not worth an error: if there is a hold, the server returns it on the next attempt.
      } finally {
        if (isCurrent) setActivity(null);
      }
    })();
    return () => {
      isCurrent = false;
    };
  }, [userId, eventId, show]);

  // While a payment's result is unknown and no request of ours is waiting for it, ask every second.
  const bookingId = current?.booking.id;
  const isProcessing = current?.payment?.status === 'processing';
  const isCheckingPayment = (isProcessing || isPaymentUnknown) && activity === null;
  useEffect(() => {
    if (!isCheckingPayment || !bookingId) return;
    let isCurrent = true;
    const timer = setInterval(() => {
      api.booking(userId, bookingId).then(
        (next) => isCurrent && show(next),
        () => undefined, // Keep asking.
      );
    }, RETRY_DELAY_MS);
    return () => {
      isCurrent = false;
      clearInterval(timer);
    };
  }, [isCheckingPayment, bookingId, userId, show]);

  async function hold(items: OrderItem[]): Promise<void> {
    const order = JSON.stringify(items);
    if (holdKey.current?.order !== order) holdKey.current = { order, key: crypto.randomUUID() };
    const { key } = holdKey.current;

    setActivity('holding');
    setHoldError(null);
    setInfo(null);
    setPanelMessage(null);
    try {
      const { booking } = await sendUntilAnswered(
        () => api.hold(userId, key, eventId, items),
        'Connection problem. Checking your order…',
      );
      holdKey.current = null;
      paymentKey.current = null;
      setCurrent({ booking, payment: null });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // Keep the key while the result is unknown, so trying again cannot hold tickets twice.
      if (!error.isOutcomeUnknown) holdKey.current = null;
      if (error.code === 'ACTIVE_HOLD') await openExistingHold(error);
      else setHoldError(error);
    } finally {
      setActivity(null);
      setProgress(null);
    }
  }

  async function openExistingHold(error: ApiError): Promise<void> {
    const { bookingId: existingId } = error.details as { bookingId: string };
    try {
      show(await api.booking(userId, existingId));
      setPanelMessage(messageFor(error));
    } catch {
      setHoldError(error);
    }
  }

  async function pay(simulate: 'success' | 'failure'): Promise<void> {
    if (!current) return;
    const { id } = current.booking;
    const key = (paymentKey.current ??= crypto.randomUUID());

    setActivity('paying');
    setPanelMessage(null);
    try {
      show(await sendUntilAnswered(() => api.pay(userId, key, id, simulate), CHECKING_PAYMENT));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.isOutcomeUnknown) {
        setIsPaymentUnknown(true);
        setPanelMessage(PAYMENT_UNKNOWN);
        return;
      }
      paymentKey.current = null;
      setIsPaymentUnknown(false);
      setPanelMessage(messageFor(error));
      if (error.code === 'PAYMENT_UNAVAILABLE') return;
      // The booking changed elsewhere, such as in another tab. Show its real state.
      await api.booking(userId, id).then(show, () => undefined);
    } finally {
      setActivity(null);
      setProgress(null);
    }
  }

  async function cancel(): Promise<void> {
    if (!current) return;
    const { id } = current.booking;
    setActivity('cancelling');
    setPanelMessage(null);
    try {
      await api.cancel(userId, id);
      close();
      setInfo(HOLD_CANCELLED);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      setPanelMessage(messageFor(error));
      if (!error.isOutcomeUnknown) await api.booking(userId, id).then(show, () => undefined);
    } finally {
      setActivity(null);
    }
  }

  function close(): void {
    paymentKey.current = null;
    setCurrent(null);
    setPanelMessage(null);
    setIsPaymentUnknown(false);
  }

  return {
    current,
    activity,
    progress: isProcessing ? CHECKING_PAYMENT : progress,
    isProcessing,
    isPaymentUnknown,
    holdError,
    panelMessage,
    info,
    hold,
    pay,
    cancel,
    close,
    clearHoldError: () => setHoldError(null),
  };
}
