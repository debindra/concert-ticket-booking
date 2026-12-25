import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { apiError, dropConnection, startFakeServer } from './fake-server';

/** POST holds tickets, GET lists the user's bookings. */
const BOOKINGS = /^\/api\/bookings$/;
const BOOKING = /^\/api\/bookings\/[^/]+$/;
const PAY = /\/payment$/;
const CANCEL = /\/cancel$/;
/** Longer than the one-second pause between automatic retries. */
const RETRY = { timeout: 4000 };

function makeBooking(changes: Record<string, unknown> = {}) {
  return {
    id: 'abcd1234-0000-4000-8000-000000000000',
    eventId: 'event-1',
    status: 'held',
    totalCents: 20000,
    expiresAt: '2027-01-01T12:05:00Z',
    serverTime: '2027-01-01T12:00:00Z',
    items: [
      {
        tier: 'VIP',
        quantity: 2,
        unitPriceCents: 10000,
        seatedTogether: true,
        tickets: [
          { id: 4, rowLabel: 'A', seatNo: 4 },
          { id: 5, rowLabel: 'A', seatNo: 5 },
        ],
      },
    ],
    ...changes,
  };
}
const split = makeBooking({
  items: [{ ...makeBooking().items[0], seatedTogether: false }],
});
const payment = (status: string) => ({ id: 'payment-1', status });
const PAID = {
  body: { booking: makeBooking({ status: 'confirmed' }), payment: payment('succeeded') },
};

let server: ReturnType<typeof startFakeServer>;
beforeEach(() => {
  server = startFakeServer();
  window.location.hash = '#/concerts/event-1';
  server.on('POST', BOOKINGS, () => ({ status: 201, body: { booking: makeBooking() } }));
  server.on('GET', BOOKING, () => ({ body: { booking: makeBooking(), payment: null } }));
});

const click = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole('button', { name }));

async function chooseTwoVip() {
  render(<App />);
  await click('Add one VIP ticket');
  await click('Add one VIP ticket');
}
async function openPanel() {
  await chooseTwoVip();
  await click('Continue to payment');
  await screen.findByRole('heading', { name: /complete your payment/i });
}
const keys = (calls: { headers: Record<string, string> }[]) =>
  calls.map((call) => call.headers['idempotency-key']);

describe('holding tickets', () => {
  it('shows the seats, the time left and the total before payment', async () => {
    await openPanel();
    expect(server.sent('POST', BOOKINGS)[0]!.body).toEqual({
      eventId: 'event-1',
      items: [{ tier: 'VIP', quantity: 2 }],
    });
    expect(screen.getByText('A-4, A-5')).toBeVisible();
    expect(screen.getByText('Seated together')).toBeVisible();
    expect(screen.getByRole('timer')).toHaveTextContent('5:00');
    expect(screen.getByRole('button', { name: 'Pay $200' })).toBeEnabled();
    // Payment is the only thing to do now, so the ticket choices are gone.
    expect(screen.queryByRole('group', { name: 'VIP' })).not.toBeInTheDocument();
  });

  it('says so before payment when the seats are split', async () => {
    server.on('POST', BOOKINGS, () => ({ status: 201, body: { booking: split } }));
    await openPanel();
    expect(screen.getByText('These seats are not all together')).toBeVisible();
  });

  it('moves focus to the panel', async () => {
    await openPanel();
    expect(screen.getByRole('heading', { name: /complete your payment/i })).toHaveFocus();
  });

  it('offers the number that is left when there are not enough', async () => {
    server.on('POST', BOOKINGS, () => apiError(409, 'SOLD_OUT', { remaining: { VIP: 1 } }));
    await chooseTwoVip();
    await click('Continue to payment');
    expect(await screen.findByRole('alert')).toHaveTextContent('Only 1 VIP ticket is left.');
    await click('Change to 1');
    expect(screen.getByLabelText('VIP quantity')).toHaveTextContent('1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers to remove a tier that is sold out', async () => {
    server.on('POST', BOOKINGS, () => apiError(409, 'SOLD_OUT', { remaining: { VIP: 0 } }));
    await chooseTwoVip();
    await click('Continue to payment');
    expect(await screen.findByRole('alert')).toHaveTextContent('VIP is sold out.');
    await click('Remove VIP');
    expect(screen.getByLabelText('VIP quantity')).toHaveTextContent('0');
  });

  it('tries again by itself, with the same key, when the server is busy', async () => {
    let attempts = 0;
    server.on('POST', BOOKINGS, () =>
      ++attempts === 1 ? apiError(503, 'BUSY') : { status: 201, body: { booking: makeBooking() } },
    );
    await chooseTwoVip();
    await click('Continue to payment');
    expect(await screen.findByText('Lots of people are booking. Trying again…')).toBeVisible();
    await screen.findByRole('heading', { name: /complete your payment/i }, RETRY);
    expect(new Set(keys(server.sent('POST', BOOKINGS))).size).toBe(1);
  });

  it('repeats the same request when the connection drops, so nothing is held twice', async () => {
    let attempts = 0;
    server.on('POST', BOOKINGS, () =>
      ++attempts === 1 ? dropConnection() : { body: { booking: makeBooking() } },
    );
    await chooseTwoVip();
    await click('Continue to payment');
    await screen.findByRole('heading', { name: /complete your payment/i }, RETRY);
    expect(server.sent('POST', BOOKINGS)).toHaveLength(2);
    expect(new Set(keys(server.sent('POST', BOOKINGS))).size).toBe(1);
  });

  it('opens the existing hold when the buyer already has one', async () => {
    server.on('POST', BOOKINGS, () => apiError(409, 'ACTIVE_HOLD', { bookingId: 'other' }));
    await chooseTwoVip();
    await click('Continue to payment');
    expect(await screen.findByText(/You already have an unpaid order/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pay $200' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeEnabled();
  });

  it('cancels a hold', async () => {
    server.on('POST', CANCEL, () => ({ body: { booking: makeBooking({ status: 'cancelled' }) } }));
    await openPanel();
    await click('Cancel order');
    expect(await screen.findByText("Order cancelled. You weren't charged.")).toBeVisible();
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeVisible();
  });

  it.each([
    ['the connection drops', () => dropConnection()],
    ['the server fails', () => apiError(500, 'INTERNAL')],
  ])('never turns the pay button into "Try again" when cancelling and %s', async (_name, fail) => {
    server.on('POST', CANCEL, fail);
    await openPanel();
    await click('Cancel order');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't cancel your order.");
    expect(screen.getByRole('button', { name: 'Pay $200' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeEnabled();
  });
});

describe('paying', () => {
  it('shows a confirmation only after the server confirms', async () => {
    let finish = () => {};
    server.on('POST', PAY, async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      return PAID;
    });
    await openPanel();
    await click('Pay $200');
    expect(await screen.findByRole('button', { name: 'Processing payment…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel order' })).toBeDisabled();
    expect(screen.queryByText(/Booking confirmed/)).not.toBeInTheDocument();
    finish();
    expect(await screen.findByRole('heading', { name: 'Booking confirmed' })).toBeVisible();
    expect(screen.getByText('ABCD1234')).toBeVisible();
    expect(screen.getByText('A-4, A-5')).toBeVisible();
  });

  it('keeps the seats after a failed payment and retries as a new attempt', async () => {
    server.on('POST', PAY, (call) =>
      (call.body as { simulate: string }).simulate === 'failure'
        ? { body: { booking: makeBooking(), payment: payment('failed') } }
        : PAID,
    );
    await openPanel();
    await userEvent.click(screen.getByLabelText('Payment fails'));
    await click('Pay $200');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Payment failed. You weren't charged.");
    expect(alert).toHaveTextContent('Your tickets are still reserved');
    await userEvent.click(screen.getByLabelText('Payment succeeds'));
    await click('Try again');
    expect(await screen.findByRole('heading', { name: 'Booking confirmed' })).toBeVisible();
    expect(new Set(keys(server.sent('POST', PAY))).size).toBe(2);
  });

  it('checks the same payment when the connection drops', async () => {
    let attempts = 0;
    server.on('POST', PAY, () =>
      ++attempts === 1
        ? dropConnection()
        : PAID,
    );
    await openPanel();
    await click('Pay $200');
    expect(await screen.findByText("Checking your payment. Please don't pay again.")).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Booking confirmed' }, RETRY)).toBeVisible();
    expect(server.sent('POST', PAY)).toHaveLength(2);
    expect(new Set(keys(server.sent('POST', PAY))).size).toBe(1);
  });

  it('never claims "not charged" while the result is unknown, even after time runs out', async () => {
    let isOffline = true;
    server.on('POST', BOOKINGS, () => ({
      status: 201,
      body: { booking: makeBooking({ expiresAt: '2027-01-01T12:00:03Z' }) },
    }));
    server.on('POST', PAY, () => dropConnection());
    server.on('GET', BOOKING, () =>
      isOffline
        ? dropConnection()
        : PAID,
    );
    await openPanel();
    await click('Pay $200');
    expect(
      await screen.findByRole('button', { name: 'Check again' }, { timeout: 7000 }),
    ).toBeEnabled();
    expect(screen.getByRole('timer')).toHaveTextContent('0:00');
    expect(screen.queryByText(/not charged/i)).not.toBeInTheDocument();
    isOffline = false;
    expect(await screen.findByRole('heading', { name: 'Booking confirmed' }, RETRY)).toBeVisible();
  }, 15_000);

  it('keeps the hold when the payment service is down', async () => {
    server.on('POST', PAY, () => apiError(503, 'PAYMENT_UNAVAILABLE'));
    await openPanel();
    await click('Pay $200');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Payment is temporarily unavailable. You weren't charged.",
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('explains a refund when payment arrives too late', async () => {
    server.on('POST', PAY, () => ({
      body: { booking: makeBooking({ status: 'expired' }), payment: payment('refunded') },
    }));
    await openPanel();
    await click('Pay $200');
    expect(await screen.findByText(/after your time ran out, so we refunded you/)).toBeVisible();
    await click('Choose tickets again');
    expect(await screen.findByRole('heading', { name: 'Your order' })).toBeVisible();
  });
});

describe('guiding the buyer', () => {
  const step = () =>
    screen.getByRole('list', { name: 'Booking steps' }).querySelector('[aria-current="step"]')
      ?.textContent;

  it('shows the current step and a full ticket at the end', async () => {
    server.on('POST', PAY, () => PAID);
    await chooseTwoVip();
    expect(step()).toBe('Choose tickets');
    await click('Continue to payment');
    await screen.findByRole('heading', { name: /complete your payment/i });
    expect(step()).toBe('Pay');
    await click('Pay $200');
    await screen.findByRole('heading', { name: 'Booking confirmed' });
    expect(step()).toBe('Confirmed');
    const ticket = within(screen.getByRole('region', { name: 'Your booking' }));
    expect(ticket.getByText('Neon Nights Live')).toBeVisible();
    expect(ticket.getByText('Riverside Arena, London')).toBeVisible();
    // The order is finished, so the list must not keep showing its quantities.
    await click('Book more tickets');
    expect(screen.getByLabelText('VIP quantity')).toHaveTextContent('0');
  });

  it('counts down in the tab title while tickets are held', async () => {
    server.on('POST', CANCEL, () => ({ body: { booking: makeBooking({ status: 'cancelled' }) } }));
    await openPanel();
    await waitFor(() => expect(document.title).toMatch(/^\d:\d\d left · Neon Nights Live$/));
    await click('Cancel order');
    await screen.findByRole('button', { name: 'Continue to payment' });
    expect(document.title).not.toMatch(/left/);
  });
});

describe('when the hold ends', () => {
  it('says the tickets were released and lets the buyer start again', async () => {
    server.on('POST', BOOKINGS, () => ({
      status: 201,
      body: { booking: makeBooking({ expiresAt: '2027-01-01T12:00:01Z' }) },
    }));
    await chooseTwoVip();
    await click('Continue to payment');
    expect(await screen.findByText(/Your tickets were released/, {}, RETRY)).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
    await click('Choose tickets again');
    expect(await screen.findByRole('heading', { name: 'Your order' })).toBeVisible();
  });

  it('says the order was cancelled when that happened in another tab', async () => {
    server.on('POST', PAY, () => apiError(409, 'BOOKING_NOT_HELD'));
    await openPanel();
    server.on('GET', BOOKING, () => ({
      body: { booking: makeBooking({ status: 'cancelled' }), payment: null },
    }));
    await click('Pay $200');
    expect(await screen.findByRole('heading', { name: 'Order cancelled' })).toBeVisible();
    expect(screen.queryByText(/time ran out/)).not.toBeInTheDocument();
  });

  it('warns in the last minute', async () => {
    server.on('POST', BOOKINGS, () => ({
      status: 201,
      body: { booking: makeBooking({ expiresAt: '2027-01-01T12:00:50Z' }) },
    }));
    await openPanel();
    expect(screen.getByText('Less than a minute left')).toBeInTheDocument();
  });
});

describe('coming back to the page', () => {
  it('restores the hold after a refresh', async () => {
    server.on('GET', BOOKINGS, () => ({ body: { bookings: [makeBooking()] } }));
    render(<App />);
    expect(await screen.findByRole('heading', { name: /complete your payment/i })).toBeVisible();
  });

  it('follows a payment that was running when the page was refreshed', async () => {
    let checks = 0;
    server.on('GET', BOOKINGS, () => ({ body: { bookings: [makeBooking()] } }));
    server.on('GET', BOOKING, () =>
      ++checks < 3
        ? { body: { booking: makeBooking(), payment: payment('processing') } }
        : PAID,
    );
    render(<App />);
    expect(await screen.findByText("Checking your payment. Please don't pay again.")).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Booking confirmed' }, RETRY)).toBeVisible();
    expect(server.sent('POST', PAY)).toHaveLength(0);
  });

  it('does not claim "not charged" when time ran out but the payment is still running', async () => {
    const expired = makeBooking({ status: 'expired' });
    let status = 'processing';
    server.on('GET', BOOKINGS, () => ({ body: { bookings: [expired] } }));
    server.on('GET', BOOKING, () => ({ body: { booking: expired, payment: payment(status) } }));
    render(<App />);
    expect(await screen.findByText("Checking your payment. Please don't pay again.")).toBeVisible();
    expect(screen.queryByText(/not charged/i)).not.toBeInTheDocument();
    status = 'refunded';
    expect(await screen.findByText(/so we refunded you/, {}, RETRY)).toBeVisible();
  });

  it("never shows one user's hold to another", async () => {
    server.on('GET', BOOKINGS, (call) => ({
      body: { bookings: call.headers['x-user-id'] === 'asha' ? [makeBooking()] : [] },
    }));
    render(<App />);
    await screen.findByRole('heading', { name: /complete your payment/i });
    await userEvent.selectOptions(screen.getByLabelText('Demo: viewing as'), 'Ben');
    expect(screen.queryByRole('heading', { name: /complete your payment/i })).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Your order' })).toBeVisible();
  });

  it('shows only the hold that belongs to this concert', async () => {
    server.on('GET', BOOKINGS, () => ({
      body: { bookings: [makeBooking({ eventId: 'another-concert' })] },
    }));
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Your order' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: /complete your payment/i })).not.toBeInTheDocument();
  });

  it('lists past bookings with their concert', async () => {
    const confirmed = makeBooking({ status: 'confirmed' });
    server.on('GET', BOOKINGS, () => ({ body: { bookings: [confirmed] } }));
    server.on('GET', BOOKING, () => ({
      body: { booking: confirmed, payment: payment('succeeded') },
    }));
    render(<App />);
    await userEvent.click(await screen.findByRole('link', { name: 'My bookings' }));
    const list = await screen.findByRole('list', { name: 'My bookings' });
    await waitFor(() => expect(within(list).getByText('ABCD1234')).toBeVisible());
    expect(within(list).getByText('Confirmed')).toBeVisible();
    expect(within(list).getByText('Neon Nights Live')).toBeVisible();
  });
});

describe('clearing history', () => {
  const CLEAR = /\/clear-history$/;
  const confirmed = makeBooking({ status: 'confirmed' });
  const cancelled = makeBooking({
    id: 'eeee5678-0000-4000-8000-000000000000',
    status: 'cancelled',
  });

  beforeEach(() => {
    window.location.hash = '#/bookings';
  });

  it('removes ended bookings and keeps confirmed ones', async () => {
    let bookings = [cancelled, confirmed];
    server.on('GET', BOOKINGS, () => ({ body: { bookings } }));
    server.on('POST', CLEAR, () => {
      bookings = [confirmed];
      return { body: { cleared: 1 } };
    });
    render(<App />);
    expect(await screen.findByText('EEEE5678')).toBeVisible();
    await click('Clear cancelled and expired');
    await waitFor(() => expect(screen.queryByText('EEEE5678')).not.toBeInTheDocument());
    expect(screen.getByText('ABCD1234')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Clear/ })).not.toBeInTheDocument();
    expect(server.sent('POST', CLEAR)[0]?.headers['x-user-id']).toBe('asha');
  });

  it('keeps the list and explains when clearing fails', async () => {
    server.on('GET', BOOKINGS, () => ({ body: { bookings: [cancelled] } }));
    server.on('POST', CLEAR, dropConnection);
    render(<App />);
    await click('Clear cancelled and expired');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't clear your history.");
    expect(screen.getByText('EEEE5678')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Clear cancelled and expired' })).toBeEnabled();
  });
});
