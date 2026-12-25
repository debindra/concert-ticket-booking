import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Booking } from '../api/types';

/** The user's reserved orders that can still be paid for. */
export function useUnpaidBookings(userId: string) {
  const [unpaid, setUnpaid] = useState<Booking[]>([]);

  useEffect(() => {
    let isCurrent = true;
    api.bookings(userId).then(
      ({ bookings }) => isCurrent && setUnpaid(bookings.filter(canStillPay)),
      () => undefined, // Only a reminder, so the list works without it.
    );
    return () => {
      isCurrent = false;
      setUnpaid([]);
    };
  }, [userId]);

  return {
    unpaid,
    remove: (id: string) => setUnpaid((list) => list.filter((booking) => booking.id !== id)),
  };
}

const canStillPay = ({ status, expiresAt, serverTime }: Booking) =>
  status === 'held' && Date.parse(expiresAt) > Date.parse(serverTime);
