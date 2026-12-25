import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { USERS } from '../src/components/UserSwitcher';
import { startFakeServer } from './fake-server';

const CONCERTS = [
  {
    id: 'event-1',
    name: 'Neon Nights Live',
    venue: 'Riverside Arena, London',
    startsAt: '2027-03-13T19:30:00.000Z',
    timeZone: 'Europe/London',
    hasStarted: false,
  },
  {
    id: 'event-2',
    name: 'Midnight Strings',
    venue: 'Harbour Hall, Sydney',
    startsAt: '2027-04-02T09:00:00.000Z',
    timeZone: 'Australia/Sydney',
    hasStarted: false,
  },
];

let server: ReturnType<typeof startFakeServer>;
beforeEach(() => {
  server = startFakeServer();
  server.on('GET', /^\/api\/events$/, () => ({ body: { events: CONCERTS } }));
});

describe('the platform', () => {
  it('lists the upcoming concerts with the lowest price and what is left', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Upcoming concerts' })).toBeVisible();
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(first.getByText('Riverside Arena, London')).toBeVisible();
    expect(await first.findByText('From $10')).toBeVisible();
    expect(first.getByText('570 tickets left')).toBeVisible();
    expect(screen.getByRole('link', { name: /Midnight Strings/ })).toBeVisible();
  });

  it('marks a concert that is sold out, and does not link to it', async () => {
    server.available.VIP = server.available.FRONT_ROW = server.available.GA = 0;
    render(<App />);
    expect(await screen.findAllByText('Sold out')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Neon Nights Live' })).toBeVisible();
    expect(screen.queryByRole('link', { name: /Neon Nights Live/ })).toBeNull();
  });

  it('links to a sold-out concert again when tickets come back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.available.VIP = server.available.FRONT_ROW = server.available.GA = 0;
    render(<App />);
    expect(await screen.findAllByText('Sold out')).toHaveLength(2);
    server.available.GA = 1;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(first.getByText('Choose tickets')).toBeVisible();
  });

  describe('the order of the list', () => {
    /** Neon Nights Live, the first by date, has nothing left. */
    const emptyFirstConcert = (held: number) =>
      server.on('GET', /event-1\/availability$/, () => ({
        body: {
          tiers: [
            { code: 'GA', priceCents: 1000, isNumbered: false, available: 0, held, total: 500 },
          ],
        },
      }));
    const names = () =>
      within(screen.getByRole('list', { name: 'Upcoming concerts' }))
        .getAllByRole('heading')
        .map((heading) => heading.textContent);

    it('puts sold-out concerts last', async () => {
      emptyFirstConcert(0);
      render(<App />);
      expect(await screen.findByText('Sold out')).toBeVisible();
      expect(names()).toEqual(['Midnight Strings', 'Neon Nights Live']);
    });

    it('keeps the date order while tickets are only reserved', async () => {
      emptyFirstConcert(2);
      render(<App />);
      expect(await screen.findByText('All reserved')).toBeVisible();
      expect(names()).toEqual(['Neon Nights Live', 'Midnight Strings']);
    });
  });

  it('says that tickets may come back while the last ones are only reserved', async () => {
    server.available.VIP = server.available.FRONT_ROW = server.available.GA = 0;
    server.held.GA = 2;
    render(<App />);
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(await first.findByText('All reserved')).toBeVisible();
    expect(first.getByText('Some may come back in a few minutes')).toBeVisible();
    expect(first.queryByText('Sold out')).toBeNull();
    expect(first.queryByText('Choose tickets')).toBeNull();
  });

  it('does not call reserved tickets sold out when others are on sale', async () => {
    server.available.VIP = server.available.FRONT_ROW = 0;
    server.held.VIP = 1;
    render(<App />);
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(await first.findByText('VIP all reserved')).toBeVisible();
    expect(first.getByText('Front Row sold out')).toBeVisible();
  });

  it('leaves sold-out tickets out of the lowest price, and names them', async () => {
    server.available.GA = 0;
    render(<App />);
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(await first.findByText('From $50')).toBeVisible();
    expect(first.getByText('General Admission sold out')).toBeVisible();
  });

  it('stands out when few tickets are left', async () => {
    server.available.VIP = server.available.FRONT_ROW = 0;
    server.available.GA = 3;
    render(<App />);
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(await first.findByText('Only 3 tickets left')).toHaveClass('stock-low');
  });

  it("shows the venue's date and time first, wherever the buyer is", async () => {
    render(<App />);
    const london = await screen.findByRole('link', { name: /Neon Nights Live/ });
    const sydney = screen.getByRole('link', { name: /Midnight Strings/ });
    expect(london.querySelector('time')).toHaveTextContent(/13.*7:30|13.*19:30/);
    expect(sydney.querySelector('time')).toHaveTextContent(/2.*8:00|2.*20:00/);
    // A buyer cannot be in both places, so at least one concert also shows their own time.
    expect(screen.getAllByText(/your time/).length).toBeGreaterThan(0);
  });

  it('still opens concerts when prices cannot be loaded', async () => {
    server.on('GET', /\/availability$/, () => ({ status: 500, body: {} }));
    render(<App />);
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(await first.findByText("Couldn't load prices")).toBeVisible();
    expect(first.getByText('Choose tickets')).toBeVisible();
  });

  describe('with an unpaid order', () => {
    const unpaid = (changes: object = {}) => ({
      id: 'booking-1',
      eventId: 'event-1',
      status: 'held',
      totalCents: 20000,
      expiresAt: '2027-01-01T12:03:42.000Z',
      serverTime: '2027-01-01T12:00:00.000Z',
      items: [
        { tier: 'VIP', quantity: 2, unitPriceCents: 10000, seatedTogether: null, tickets: [] },
      ],
      ...changes,
    });
    const answerWith = (...bookings: object[]) =>
      server.on('GET', /^\/api\/bookings$/, () => ({ body: { bookings } }));
    const card = async (name: RegExp) => within(await screen.findByRole('link', { name }));

    it('marks only that concert as awaiting payment, with the time left', async () => {
      answerWith(unpaid());
      render(<App />);
      const first = await card(/Neon Nights Live/);
      expect(await first.findByText('Awaiting payment')).toBeVisible();
      expect(first.getByText(/^3:4[12] left$/)).toBeVisible();
      expect(first.getByText('2 tickets · $200')).toBeVisible();
      expect(first.getByText('Complete payment')).toBeVisible();
      const second = await card(/Midnight Strings/);
      expect(second.queryByText(/Awaiting payment/)).toBeNull();
      expect(second.getByText('Choose tickets')).toBeVisible();
    });

    it('still leads to the payment when the concert is sold out', async () => {
      server.available.VIP = server.available.FRONT_ROW = server.available.GA = 0;
      answerWith(unpaid());
      render(<App />);
      const first = await card(/Neon Nights Live/);
      expect(await first.findByText('Complete payment')).toBeVisible();
      // The other concert shows that the stock has loaded.
      expect(await screen.findByText('Sold out')).toBeVisible();
      expect(first.queryByText('Sold out')).toBeNull();
      expect(screen.getByRole('link', { name: /Neon Nights Live/ })).toBeVisible();
      expect(screen.queryByRole('link', { name: /Midnight Strings/ })).toBeNull();
    });

    it('shows nothing for orders that are paid, ended or out of time', async () => {
      answerWith(
        unpaid({ id: 'a', status: 'confirmed' }),
        unpaid({ id: 'b', status: 'cancelled' }),
        unpaid({ id: 'c', expiresAt: '2027-01-01T11:59:59.000Z' }),
      );
      render(<App />);
      expect(await screen.findAllByText('From $10')).toHaveLength(2);
      expect(screen.queryByText(/Awaiting payment/)).toBeNull();
    });

    it('goes back to normal when the time runs out', async () => {
      vi.useFakeTimers();
      answerWith(unpaid({ expiresAt: '2027-01-01T12:00:02.000Z' }));
      render(<App />);
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(screen.getByText(/Awaiting payment/)).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      expect(screen.queryByText(/Awaiting payment/)).toBeNull();
      expect(screen.getAllByText('Choose tickets')).toHaveLength(2);
    });

    it("does not show one buyer's order to another", async () => {
      server.on('GET', /^\/api\/bookings$/, ({ headers }) => ({
        body: { bookings: headers['x-user-id'] === firstUser ? [unpaid()] : [] },
      }));
      const firstUser = USERS[0]!.id;
      render(<App />);
      expect(await screen.findByText(/Awaiting payment/)).toBeVisible();
      await userEvent.selectOptions(screen.getByRole('combobox'), USERS[1]!.id);
      expect(screen.queryByText(/Awaiting payment/)).toBeNull();
    });

    it('keeps the list as it is when orders cannot be loaded', async () => {
      server.on('GET', /^\/api\/bookings$/, () => ({ status: 500, body: {} }));
      render(<App />);
      expect(await screen.findAllByText('From $10')).toHaveLength(2);
      expect(screen.getAllByText('Choose tickets')).toHaveLength(2);
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('leaves out a concert that has started', async () => {
    const [started, next] = CONCERTS;
    server.on('GET', /^\/api\/events$/, () => ({
      body: { events: [{ ...started, hasStarted: true }, next] },
    }));
    render(<App />);
    expect(await screen.findByRole('link', { name: /Midnight Strings/ })).toBeVisible();
    expect(screen.queryByText('Neon Nights Live')).not.toBeInTheDocument();
  });

  it('says so when there are no concerts', async () => {
    server.on('GET', /^\/api\/events$/, () => ({ body: { events: [] } }));
    render(<App />);
    expect(await screen.findByText(/No concerts are on sale/)).toBeVisible();
  });

  it('opens a concert and comes back to the list', async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole('link', { name: /Midnight Strings/ }));
    expect(
      await screen.findByRole('heading', { name: 'Midnight Strings', level: 1 }),
    ).toBeVisible();
    expect(await screen.findByRole('group', { name: 'VIP' })).toBeVisible();
    expect(server.sent('GET', /event-2\/availability$/).length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('link', { name: 'Concerts' }));
    expect(await screen.findByRole('heading', { name: 'Upcoming concerts' })).toBeVisible();
  });

  it('says so when a concert does not exist', async () => {
    window.location.hash = '#/concerts/nope';
    render(<App />);
    expect(await screen.findByText("We couldn't find that concert.")).toBeVisible();
    expect(screen.getByRole('link', { name: 'See all concerts' })).toBeVisible();
  });
});
