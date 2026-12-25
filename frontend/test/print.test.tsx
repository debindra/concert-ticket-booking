import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { startFakeServer } from './fake-server';

const makeBooking = (reference: string, status: string, seatNo: number) => ({
  id: `${reference}-0000-4000-8000-000000000000`,
  eventId: 'event-1',
  status,
  totalCents: 10000,
  expiresAt: '2027-01-01T12:05:00Z',
  serverTime: '2027-01-01T12:00:00Z',
  items: [
    {
      tier: 'VIP',
      quantity: 1,
      unitPriceCents: 10000,
      seatedTogether: true,
      tickets: [{ id: seatNo, rowLabel: 'A', seatNo }],
    },
  ],
});

const sheet = () => document.querySelector<HTMLElement>('.print-sheet');
/** What the browser would have put on paper, and the name it would suggest for the PDF. */
let printed: { text: string; title: string }[];
let server: ReturnType<typeof startFakeServer>;

beforeEach(() => {
  printed = [];
  vi.stubGlobal('print', () =>
    printed.push({ text: sheet()?.textContent ?? '', title: document.title }),
  );
  server = startFakeServer();
  server.on('GET', /^\/api\/bookings$/, () => ({
    body: {
      bookings: [
        makeBooking('aaaa1111', 'confirmed', 1),
        makeBooking('bbbb2222', 'confirmed', 2),
        makeBooking('cccc3333', 'held', 3),
        makeBooking('dddd4444', 'cancelled', 4),
        makeBooking('eeee5555', 'expired', 5),
      ],
    },
  }));
  window.location.hash = '#/bookings';
});

it('offers a ticket only for confirmed bookings', async () => {
  render(<App />);
  const list = within(await screen.findByRole('list', { name: 'My bookings' }));
  const names = list.getAllByRole('button').map((button) => button.textContent);
  expect(names).toEqual([
    'Print or save as PDF: booking AAAA1111',
    'Print or save as PDF: booking BBBB2222',
  ]);
});

it('prints only the chosen ticket, then puts the page back', async () => {
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /booking BBBB2222/ }));

  expect(printed).toHaveLength(1);
  expect(printed[0]!.title).toBe('Neon Nights Live BBBB2222');
  expect(printed[0]!.text).toContain('Neon Nights Live');
  expect(printed[0]!.text).toContain('BBBB2222');
  expect(printed[0]!.text).toContain('Seat A-2');
  expect(printed[0]!.text).not.toContain('AAAA1111');

  act(() => void window.dispatchEvent(new Event('afterprint')));
  expect(sheet()).toBeNull();
  expect(document.title).toBe('My bookings · Encore');
});

it('labels seats and standing tickets', async () => {
  const booking = makeBooking('ffff6666', 'confirmed', 1);
  const [vip] = booking.items;
  booking.items = [
    { ...vip!, quantity: 2, tickets: [1, 2].map((n) => ({ id: n, rowLabel: 'A', seatNo: n })) },
    { ...vip!, tier: 'GA', tickets: [{ id: 9, rowLabel: 'GA', seatNo: 7 }] },
  ];
  server.on('GET', /^\/api\/bookings$/, () => ({ body: { bookings: [booking] } }));
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /booking FFFF6666/ }));

  expect(printed[0]!.text).toContain('Seats A-1, A-2');
  expect(printed[0]!.text).toContain('Standing, ticket no. GA-7');
});

it.each([
  // The same moment falls on different dates at these two venues.
  { timeZone: 'Pacific/Kiritimati', date: 'Mar 14', time: '9:30' },
  { timeZone: 'Pacific/Pago_Pago', date: 'Mar 13', time: '8:30' },
])('prints the date and time on the clocks at a venue in $timeZone', async (venue) => {
  const event = {
    id: 'event-1',
    name: 'Neon Nights Live',
    venue: 'Test Hall',
    startsAt: '2027-03-13T19:30:00.000Z',
    timeZone: venue.timeZone,
  };
  server.on('GET', /^\/api\/events$/, () => ({ body: { events: [event] } }));
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /booking AAAA1111/ }));

  const { text } = printed[0]!;
  const when = text.slice(text.indexOf('Date'), text.indexOf('Venue'));
  expect(when).toContain(venue.date);
  expect(when).toContain(venue.time);
  expect(text).toContain('In your time zone, this is');
});

it('leaves out the second time when the buyer is in the same time zone as the venue', async () => {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const startsAt = '2027-03-13T19:30:00.000Z';
  const event = { id: 'event-1', name: 'Neon Nights Live', venue: 'Test Hall', startsAt, timeZone };
  server.on('GET', /^\/api\/events$/, () => ({ body: { events: [event] } }));
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /booking AAAA1111/ }));
  expect(printed[0]!.text).not.toContain('In your time zone');
});
