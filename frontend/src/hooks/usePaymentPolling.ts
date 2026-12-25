import { useEffect } from 'react';
import { api } from '../api/client';
import type { BookingWithPayment } from '../api/types';

const POLL_MS = 1_000;

/** Asks for a booking every second until it is given null. `onAnswer` must be a stable function. */
export function usePaymentPolling(
  userId: string,
  bookingId: string | null,
  onAnswer: (next: BookingWithPayment) => void,
): void {
  useEffect(() => {
    if (!bookingId) return;
    let isCurrent = true;
    const timer = setInterval(() => {
      api.booking(userId, bookingId).then(
        (next) => isCurrent && onAnswer(next),
        () => undefined, // Keep asking.
      );
    }, POLL_MS);
    return () => {
      isCurrent = false;
      clearInterval(timer);
    };
  }, [userId, bookingId, onAnswer]);
}
