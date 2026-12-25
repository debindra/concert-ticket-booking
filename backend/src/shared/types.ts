export const TIER_CODES = ['VIP', 'FRONT_ROW', 'GA'] as const;
export type TierCode = (typeof TIER_CODES)[number];

export interface Ticket {
  id: number;
  rowLabel: string;
  seatNo: number;
}
