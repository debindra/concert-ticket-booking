import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Ticket, TierAvailability } from '../api/types';
import { Notice } from './Notice';

interface TicketListProps {
  id: string;
  eventId: string;
  tier: TierAvailability;
}

/** Every ticket still on sale in one tier. It reloads when the number left changes. */
export function TicketList({ id, eventId, tier }: TicketListProps) {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [hasError, setHasError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { code, available, isNumbered } = tier;

  useEffect(() => {
    let isCurrent = true;
    api.tickets(eventId, code).then(
      (result) => {
        if (!isCurrent) return;
        setTickets(result.tickets);
        setHasError(false);
      },
      () => isCurrent && setHasError(true),
    );
    return () => {
      isCurrent = false;
    };
  }, [eventId, code, available, attempt]);

  return (
    <div id={id} className="ticket-list">
      {hasError && (
        <Notice action={{ label: 'Try again', onClick: () => setAttempt((n) => n + 1) }}>
          We couldn't load this list.
        </Notice>
      )}
      {!tickets && !hasError && <p className="muted">Loading tickets…</p>}
      {tickets?.length === 0 && <p className="muted">No tickets left.</p>}
      {tickets && tickets.length > 0 && (
        <>
          <p className="muted">
            {isNumbered
              ? "Choose how many you want. We'll seat you together when we can."
              : 'Standing tickets: the number is only a ticket ID.'}
          </p>
          {groupByRow(tickets).map(([rowLabel, row]) => (
            <div key={rowLabel} className="seat-row">
              <h3>{isNumbered ? `Row ${rowLabel}` : 'Ticket'}</h3>
              <ul aria-label={isNumbered ? `Row ${rowLabel}` : 'Tickets'}>
                {row.map((ticket) => (
                  <li key={ticket.id}>{ticket.seatNo}</li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function groupByRow(tickets: Ticket[]): [string, Ticket[]][] {
  const rows = new Map<string, Ticket[]>();
  for (const ticket of tickets) {
    rows.set(ticket.rowLabel, [...(rows.get(ticket.rowLabel) ?? []), ticket]);
  }
  return [...rows];
}
