import type { Booking } from './api/types';

/** The booking is on hold and its deadline has not passed, by the server's own clock. */
export const canStillPay = ({ status, expiresAt, serverTime }: Booking) =>
  status === 'held' && Date.parse(expiresAt) > Date.parse(serverTime);

export const countBookedTickets = (booking: Booking) =>
  booking.items.reduce((sum, item) => sum + item.quantity, 0);
