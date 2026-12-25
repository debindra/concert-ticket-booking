export type TierCode = 'VIP' | 'FRONT_ROW' | 'GA';

/**
 * A concert. The API calls it an "event", so data uses that word. Everything the buyer sees, such as
 * components and page addresses, says "concert".
 */
export interface ConcertEvent {
  id: string;
  name: string;
  venue: string;
  startsAt: string;
  /** The venue's IANA time zone, such as Asia/Tokyo. */
  timeZone: string;
  /** Tickets are no longer sold. By the server's clock, because the buyer's may be wrong. */
  hasStarted: boolean;
}

export interface TierAvailability {
  code: TierCode;
  priceCents: number;
  isNumbered: boolean;
  available: number;
  /** Reserved but not paid for, so these may come back on sale. */
  held: number;
  total: number;
}

export interface Ticket {
  id: number;
  rowLabel: string;
  seatNo: number;
}

export interface OrderItem {
  tier: TierCode;
  quantity: number;
}

export interface BookingItem extends OrderItem {
  unitPriceCents: number;
  seatedTogether: boolean | null;
  tickets: Ticket[];
}

export interface Booking {
  id: string;
  eventId: string;
  status: 'held' | 'confirmed' | 'expired' | 'cancelled';
  totalCents: number;
  expiresAt: string;
  serverTime: string;
  items: BookingItem[];
}

/** The result that the demo asks the simulated payment provider for. */
export type PaymentOutcome = 'success' | 'failure';

export interface Payment {
  id: string;
  status: 'processing' | 'succeeded' | 'failed' | 'refunded';
}

export interface BookingWithPayment {
  booking: Booking;
  payment: Payment | null;
}
