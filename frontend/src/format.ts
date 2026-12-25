import type { Booking, ConcertEvent, Ticket, TierCode } from './api/types';

export const TIER_NAMES: Record<TierCode, string> = {
  VIP: 'VIP',
  FRONT_ROW: 'Front Row',
  GA: 'General Admission',
};

export const TIER_DETAILS: Record<TierCode, string> = {
  VIP: 'Reserved seat with the best view',
  FRONT_ROW: 'Reserved seat close to the stage',
  GA: 'Standing, no reserved seat',
};

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  trailingZeroDisplay: 'stripIfInteger',
});
export const formatPrice = (cents: number) => usd.format(cents / 100);

/**
 * In the buyer's own language, and their time zone unless another is given. The zone is shown so
 * nobody has to guess.
 */
export function formatEventTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone,
  }).format(new Date(iso));
}

/** True when the buyer's clock and the venue's show the same time, so one time is enough. */
export const isSameTimeAtVenue = ({ startsAt, timeZone }: ConcertEvent) =>
  formatEventTime(startsAt) === formatEventTime(startsAt, timeZone);

/** Time left, such as 3:42. */
export const formatTimeLeft = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export const seatName = (ticket: Ticket) => `${ticket.rowLabel}-${ticket.seatNo}`;

export const bookingReference = (booking: Booking) => booking.id.slice(0, 8).toUpperCase();

/** The chosen parts of a date, in the buyer's own language, and their time zone unless one is given. */
export const formatDate = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, options).format(new Date(iso));
