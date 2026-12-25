import { useId, useState } from 'react';
import type { TierAvailability } from '../api/types';
import { formatPrice, TIER_DETAILS, TIER_NAMES } from '../format';
import { MAY_COME_BACK } from '../messages';
import { stockStatus } from '../stock';
import { TicketList } from './TicketList';

/** Low stock for a single tier. The concert list has its own, higher limit for a whole concert. */
const FEW_LEFT_IN_TIER = 5;

interface TierRowProps {
  eventId: string;
  tier: TierAvailability;
  quantity: number;
  /** False when the order is full. */
  canAdd: boolean;
  isLocked: boolean;
  onChange: (quantity: number) => void;
}

export function TierRow({ eventId, tier, quantity, canAdd, isLocked, onChange }: TierRowProps) {
  const [isListOpen, setIsListOpen] = useState(false);
  const listId = useId();
  const name = TIER_NAMES[tier.code];
  const hasNoneLeft = tier.available === 0;
  const isLow = !hasNoneLeft && tier.available <= FEW_LEFT_IN_TIER;
  const listName = tier.isNumbered ? 'seats' : 'tickets';

  return (
    <section className={hasNoneLeft ? 'tier tier-sold-out' : 'tier'} role="group" aria-label={name}>
      <div className="tier-main">
        <div className="tier-name">
          <h2>{name}</h2>
          <p className="muted">{TIER_DETAILS[tier.code]}</p>
          <div className="tier-stock">
            <span className={isLow ? 'stock-low' : undefined}>{describeStock(tier)}</span>
            {!hasNoneLeft && (
              <button
                type="button"
                className="button-link"
                aria-expanded={isListOpen}
                aria-controls={listId}
                onClick={() => setIsListOpen(!isListOpen)}
              >
                {isListOpen ? 'Hide' : 'View'} {listName}{' '}
                <span className="visually-hidden">in {name}</span>
              </button>
            )}
          </div>
        </div>
        <span className="tier-price">{formatPrice(tier.priceCents)}</span>
        <div className="stepper">
          <button
            type="button"
            aria-label={`Remove one ${name} ticket`}
            disabled={isLocked || quantity === 0}
            onClick={() => onChange(quantity - 1)}
          >
            −
          </button>
          <output aria-label={`${name} quantity`}>{quantity}</output>
          <button
            type="button"
            aria-label={`Add one ${name} ticket`}
            disabled={isLocked || !canAdd || quantity >= tier.available}
            onClick={() => onChange(quantity + 1)}
          >
            +
          </button>
        </div>
      </div>
      {isListOpen && !hasNoneLeft && <TicketList id={listId} eventId={eventId} tier={tier} />}
    </section>
  );
}

function describeStock(tier: TierAvailability): string {
  const { available, total } = tier;
  const status = stockStatus([tier]);
  if (status === 'soldOut') return 'Sold out';
  if (status === 'allReserved') return `All reserved. ${MAY_COME_BACK}.`;
  if (available <= FEW_LEFT_IN_TIER) return `Only ${available} left`;
  return `${available} of ${total} left`;
}
