import type { TierAvailability } from '../api/types';
import { formatPrice, TIER_NAMES } from '../format';
import { countTickets, MAX_TICKETS_PER_ORDER, totalCents, type Quantities } from '../order';

interface OrderSummaryProps {
  order: Quantities;
  tiers: TierAvailability[];
  isHolding: boolean;
  onHold: () => void;
}

export function OrderSummary({ order, tiers, isHolding, onHold }: OrderSummaryProps) {
  const count = countTickets(order);
  const lines = tiers.filter((tier) => order[tier.code] > 0);

  return (
    <div className="stub">
      <div className="stub-band">
        <h2>Your order</h2>
      </div>
      <div className="stub-body">
        {count > 0 && (
          <>
            <ul className="lines">
              {lines.map((tier) => (
                <li key={tier.code}>
                  <span>
                    {order[tier.code]} × {TIER_NAMES[tier.code]}
                  </span>
                  <span>{formatPrice(tier.priceCents * order[tier.code])}</span>
                </li>
              ))}
            </ul>
            <div className="tear" />
            {/* On a phone this part stays at the bottom of the screen. */}
            <div className="checkout">
              <p className="total">
                <span>Total</span>
                <strong data-testid="order-total">{formatPrice(totalCents(order, tiers))}</strong>
              </p>
              <button
                type="button"
                className="button-primary"
                disabled={isHolding}
                onClick={onHold}
              >
                {isHolding ? 'Reserving your tickets…' : 'Continue to payment'}
              </button>
            </div>
          </>
        )}
        <p className="muted" role="status">
          {describeNextStep(count)}
        </p>
      </div>
    </div>
  );
}

function describeNextStep(count: number): string {
  if (count === 0) return `Add up to ${MAX_TICKETS_PER_ORDER} tickets to get started.`;
  if (count >= MAX_TICKETS_PER_ORDER) {
    return `You've reached the ${MAX_TICKETS_PER_ORDER}-ticket limit`;
  }
  return 'Reserved for 5 minutes while you pay.';
}
