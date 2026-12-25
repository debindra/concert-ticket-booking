import type { TierAvailability } from './api/types';

/** Reserved tickets may come back on sale, so "sold out" means that every ticket is paid for. */
export type StockStatus = 'onSale' | 'allReserved' | 'soldOut';

/** The stock of one or more tiers taken together. */
export function stockStatus(tiers: TierAvailability[]): StockStatus {
  if (tiers.some((tier) => tier.available > 0)) return 'onSale';
  return tiers.some((tier) => tier.held > 0) ? 'allReserved' : 'soldOut';
}
