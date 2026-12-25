import type { OrderItem, TierAvailability, TierCode } from './api/types';

/** The server enforces this too; here it only guides the buyer. */
export const MAX_TICKETS_PER_ORDER = 8;

export type Quantities = Record<TierCode, number>;
export const EMPTY_ORDER: Quantities = { VIP: 0, FRONT_ROW: 0, GA: 0 };

export const countTickets = (order: Quantities) => order.VIP + order.FRONT_ROW + order.GA;

export const toItems = (order: Quantities): OrderItem[] =>
  (Object.keys(order) as TierCode[])
    .filter((tier) => order[tier] > 0)
    .map((tier) => ({ tier, quantity: order[tier] }));

export const totalCents = (order: Quantities, tiers: TierAvailability[]) =>
  tiers.reduce((sum, tier) => sum + tier.priceCents * order[tier.code], 0);
