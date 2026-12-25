import { ApiError } from './api/client';
import type { OrderItem, TierCode } from './api/types';
import { TIER_NAMES } from './format';

export interface Message {
  text: string;
  /** The label of the button that deals with it. */
  action?: string;
}

type Remaining = Partial<Record<TierCode, number>>;

/** The tiers of an order that cannot be filled, with how many are left. */
export function findShortages(error: ApiError, items: OrderItem[]) {
  const { remaining = {} } = (error.details ?? {}) as { remaining?: Remaining };
  return items
    .map((item) => ({ ...item, left: remaining[item.tier] ?? item.quantity }))
    .filter((item) => item.left < item.quantity);
}

/** What happened, in the buyer's words, and the label of the button that fixes it. */
export function messageFor(error: ApiError, items: OrderItem[] = []): Message {
  switch (error.code) {
    case 'SOLD_OUT': {
      const shortages = findShortages(error, items);
      const text = shortages
        .map(({ tier, left }) =>
          left === 0
            ? `${TIER_NAMES[tier]} is sold out.`
            : `Only ${left} ${TIER_NAMES[tier]} ${left === 1 ? 'ticket is' : 'tickets are'} left.`,
        )
        .join(' ');
      const only = shortages.length === 1 ? shortages[0] : undefined;
      if (!only) return { text: text || error.message, action: 'Update my order' };
      return {
        text,
        action: only.left === 0 ? `Remove ${TIER_NAMES[only.tier]}` : `Change to ${only.left}`,
      };
    }
    case 'BUSY':
      return { text: 'Lots of people are booking right now.', action: 'Try again' };
    case 'NETWORK':
    case 'INTERNAL':
      return {
        text: "We couldn't reach the server. It's safe to try again: you won't get two bookings.",
        action: 'Try again',
      };
    case 'ACTIVE_HOLD':
      return { text: 'You already have an unpaid order. Pay for it or cancel it first.' };
    case 'HOLD_EXPIRED':
      return { text: 'Your time ran out and the tickets were released.' };
    case 'PAYMENT_UNAVAILABLE':
      return {
        text: "Payment is temporarily unavailable. You weren't charged. Your tickets are still reserved.",
        action: 'Try again',
      };
    default:
      return { text: error.message };
  }
}

export const PAYMENT_FAILED = {
  text: "Payment failed. You weren't charged. Your tickets are still reserved.",
  action: 'Try again',
};
export const PAYMENT_UNKNOWN = {
  text: "We couldn't check your payment. Please check again: you won't be charged twice.",
  action: 'Check again',
};
/** No action: the panel's main button pays, so it must never offer to repeat a cancel. */
export const CANCEL_UNKNOWN: Message = {
  text: "We couldn't cancel your order. Please try cancelling again.",
};
export const CHECKING_PAYMENT = "Checking your payment. Please don't pay again.";
export const TRYING_AGAIN = 'Lots of people are booking. Trying again…';
export const MAY_COME_BACK = 'Some may come back in a few minutes';
export const HOLD_CANCELLED = "Order cancelled. You weren't charged.";
