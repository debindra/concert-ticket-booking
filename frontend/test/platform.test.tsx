import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { startFakeServer } from './fake-server';

const CONCERTS = [
  {
    id: 'event-1',
    name: 'Neon Nights Live',
    venue: 'Riverside Arena, London',
    startsAt: '2027-03-13T19:30:00.000Z',
    timeZone: 'Europe/London',
  },
  {
    id: 'event-2',
    name: 'Midnight Strings',
    venue: 'Harbour Hall, Sydney',
    startsAt: '2027-04-02T09:00:00.000Z',
    timeZone: 'Australia/Sydney',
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

  it('marks a concert that is sold out', async () => {
    server.available.VIP = server.available.FRONT_ROW = server.available.GA = 0;
    render(<App />);
    const first = within(await screen.findByRole('link', { name: /Neon Nights Live/ }));
    expect(await first.findByText('Sold out')).toBeVisible();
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
