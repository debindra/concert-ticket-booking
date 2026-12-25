import type { Db } from '../../shared/db.js';
import type { TierCode } from '../../shared/types.js';

export type BookingStatus = 'held' | 'confirmed' | 'expired' | 'cancelled';

export interface OrderItem {
  tier: TierCode;
  quantity: number;
}

export interface HoldInput {
  userId: string;
  eventId: string;
  idempotencyKey: string;
  items: OrderItem[];
}

export interface Ticket {
  id: number;
  rowLabel: string;
  seatNo: number;
}

export interface BookingItemView extends OrderItem {
  unitPriceCents: number;
  /** null when it does not apply: GA has no seats, and a released booking has no tickets. */
  seatedTogether: boolean | null;
  tickets: Ticket[];
}

export interface BookingView {
  id: string;
  eventId: string;
  status: BookingStatus;
  totalCents: number;
  expiresAt: Date;
  /** Lets the browser count down correctly even when its own clock is wrong. */
  serverTime: Date;
  items: BookingItemView[];
}

export interface PaymentView {
  id: string;
  status: 'processing' | 'succeeded' | 'failed' | 'refunded';
}

/**
 * What booking needs to know about payments. The payment module implements it and app.ts passes it
 * in, so booking never imports payment and dependencies keep going one way.
 */
export interface PaymentPort {
  isProcessing(db: Db, bookingId: string): Promise<boolean>;
  latest(db: Db, bookingId: string): Promise<PaymentView | null>;
}
