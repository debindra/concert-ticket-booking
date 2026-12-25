import { useId, useState } from 'react';
import type { TierAvailability } from '../api/types';
import { formatPrice, TIER_DETAILS, TIER_NAMES } from '../format';
import { MAY_COME_BACK } from '../messages';
import { TicketList } from './TicketList';

const FEW_LEFT = 5;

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
  const isSoldOut = tier.available === 0;
  const isLow = !isSoldOut && tier.available <= FEW_LEFT;
  const listName = tier.isNumbered ? 'seats' : 'tickets';

  return (
    <section className={isSoldOut ? 'tier tier-sold-out' : 'tier'} role="group" aria-label={name}>
      <div className="tier-main">
        <div className="tier-name">
          <h2>{name}</h2>
          <p className="muted">{TIER_DETAILS[tier.code]}</p>
          <div className="tier-stock">
            <span className={isLow ? 'stock-low' : undefined}>{describeStock(tier)}</span>
            {!isSoldOut && (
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
      {isListOpen && !isSoldOut && <TicketList id={listId} eventId={eventId} tier={tier} />}
    </section>
  );
}

function describeStock({ available, held, total }: TierAvailability): string {
  if (available === 0) return held > 0 ? `All reserved. ${MAY_COME_BACK}.` : 'Sold out';
  if (available <= FEW_LEFT) return `Only ${available} left`;
  return `${available} of ${total} left`;
}
