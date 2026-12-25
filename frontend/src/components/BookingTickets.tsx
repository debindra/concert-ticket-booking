import type { BookingItem } from '../api/types';
import { formatPrice, seatName, TIER_NAMES } from '../format';

/** The tickets of a booking, and whether each group sits together. */
export function BookingTickets({ items }: { items: BookingItem[] }) {
  return (
    <ul className="lines">
      {items.map((item) => (
        <li key={item.tier}>
          <div>
            <strong>
              {item.quantity} × {TIER_NAMES[item.tier]}
            </strong>
            {item.tickets.length > 0 && (
              <div className="seats">{item.tickets.map(seatName).join(', ')}</div>
            )}
            {item.seatedTogether === true && item.quantity > 1 && (
              <div className="muted">Seated together</div>
            )}
            {item.seatedTogether === false && (
              <div className="seats-split">These seats are not all together</div>
            )}
          </div>
          <span>{formatPrice(item.unitPriceCents * item.quantity)}</span>
        </li>
      ))}
    </ul>
  );
}
