import { useEffect, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { Booking, ConcertEvent } from '../api/types';
import { bookingReference } from '../format';
import { PaperTicket } from './PaperTicket';

interface PrintTicketProps {
  event: ConcertEvent;
  booking: Booking;
  className: string;
}

/**
 * Opens the browser's print window, which can also save a PDF. The ticket is added next to the app
 * while it prints, and the print styles then hide the app itself.
 */
export function PrintTicket({ event, booking, className }: PrintTicketProps) {
  const [isPrinting, setIsPrinting] = useState(false);

  useEffect(() => {
    if (!isPrinting) return;
    // Browsers suggest the page title as the name of the PDF.
    const originalTitle = document.title;
    document.title = `${event.name} ${bookingReference(booking)}`;
    // Some phones return from print() at once, so only this event says that printing is over.
    const finish = () => setIsPrinting(false);
    window.addEventListener('afterprint', finish);
    return () => {
      window.removeEventListener('afterprint', finish);
      document.title = originalTitle;
    };
  }, [isPrinting, event, booking]);

  function print(): void {
    // The ticket has to be on the page before the browser takes its copy.
    flushSync(() => setIsPrinting(true));
    window.print();
  }

  return (
    <>
      <button type="button" className={className} onClick={print}>
        Print or save as PDF
        <span className="visually-hidden">: booking {bookingReference(booking)}</span>
      </button>
      {isPrinting &&
        createPortal(
          <div className="print-sheet">
            <PaperTicket event={event} booking={booking} />
          </div>,
          document.body,
        )}
    </>
  );
}
