import { setTimeout as sleep } from 'node:timers/promises';

export type PaymentOutcome = 'success' | 'failure';

export interface ChargeRequest {
  /** Also the idempotency key: charging the same ID twice must take the money only once. */
  paymentId: string;
  amountCents: number;
  /** Chosen by the reviewer in the demo. A real provider would decide this itself. */
  outcome: PaymentOutcome;
}

export interface PaymentProvider {
  charge(request: ChargeRequest): Promise<PaymentOutcome>;
}

/** The provider refused the request before charging, so it is safe to try again. */
export class ProviderUnavailableError extends Error {
  override name = 'ProviderUnavailableError';
}

/** Stands in for a real provider: waits like a network call, then gives the requested result. */
export function createSimulatedProvider(delayMs = 200): PaymentProvider {
  return {
    async charge({ outcome }) {
      await sleep(delayMs);
      return outcome;
    },
  };
}
