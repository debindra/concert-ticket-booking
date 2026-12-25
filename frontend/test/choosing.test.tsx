import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { apiError, startFakeServer } from './fake-server';

let server: ReturnType<typeof startFakeServer>;
beforeEach(() => {
  server = startFakeServer();
  window.location.hash = '#/concerts/event-1';
});

const tier = async (name: string) => within(await screen.findByRole('group', { name }));
async function add(name: string, times: number) {
  const button = (await tier(name)).getByRole('button', { name: `Add one ${name} ticket` });
  for (let i = 0; i < times; i++) await userEvent.click(button);
}

describe('choosing tickets', () => {
  it('shows the concert and every tier with its price and what is left', async () => {
    server.available.VIP = 12;
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Neon Nights Live' })).toBeVisible();
    expect(screen.getByText(/Riverside Arena, London/)).toBeVisible();
    expect((await tier('VIP')).getByText('$100')).toBeVisible();
    expect((await tier('VIP')).getByText('12 of 20 left')).toBeVisible();
    expect((await tier('Front Row')).getByText('$50')).toBeVisible();
    expect((await tier('General Admission')).getByText('$10')).toBeVisible();
  });

  it('says what each tier includes', async () => {
    render(<App />);
    expect((await tier('VIP')).getByText('Reserved seat with the best view')).toBeVisible();
    expect((await tier('Front Row')).getByText('Reserved seat close to the stage')).toBeVisible();
    expect((await tier('General Admission')).getByText('Standing, no reserved seat')).toBeVisible();
    expect(screen.getByText(/Prices are in US dollars/)).toBeVisible();
  });

  it('adds up the order', async () => {
    render(<App />);
    expect(await screen.findByText('Add up to 8 tickets to get started.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Continue to payment' })).not.toBeInTheDocument();
    await add('VIP', 2);
    await add('General Admission', 3);
    expect(screen.getByTestId('order-total')).toHaveTextContent('$230');
    expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeEnabled();
  });

  it('stops at 8 tickets and says why', async () => {
    render(<App />);
    await add('VIP', 4);
    await add('General Admission', 4);
    expect(screen.getByText("You've reached the 8-ticket limit")).toBeVisible();
    for (const button of screen.getAllByRole('button', { name: /^Add one/ })) {
      expect(button).toBeDisabled();
    }
    await userEvent.click(screen.getByRole('button', { name: 'Remove one VIP ticket' }));
    expect(screen.getByRole('button', { name: 'Add one VIP ticket' })).toBeEnabled();
  });

  it('stops at the number of tickets left', async () => {
    server.available.VIP = 3;
    render(<App />);
    expect((await tier('VIP')).getByText('Only 3 left')).toBeVisible();
    await add('VIP', 3);
    expect(screen.getByRole('button', { name: 'Add one VIP ticket' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add one Front Row ticket' })).toBeEnabled();
  });

  it('marks a sold-out tier', async () => {
    server.available.VIP = 0;
    render(<App />);
    expect((await tier('VIP')).getByText('Sold out')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add one VIP ticket' })).toBeDisabled();
  });

  it('says that a tier may come back while its last tickets are only reserved', async () => {
    server.available.VIP = 0;
    server.held.VIP = 2;
    render(<App />);
    const vip = await tier('VIP');
    expect(vip.getByText('All reserved. Some may come back in a few minutes.')).toBeVisible();
    expect(vip.queryByText('Sold out')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add one VIP ticket' })).toBeDisabled();
  });

  it('lists the available tickets of a tier', async () => {
    render(<App />);
    const toggle = (await tier('VIP')).getByRole('button', { name: 'View seats in VIP' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    const rowA = await screen.findByRole('list', { name: 'Row A' });
    expect(within(rowA).getByText('3')).toBeVisible();
    expect(within(screen.getByRole('list', { name: 'Row B' })).getByText('1')).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('offers to try again when loading fails', async () => {
    let isDown = true;
    server.on('GET', /\/api\/events$/, () =>
      isDown ? apiError(500, 'INTERNAL') : { body: { events: [EVENT] } },
    );
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load the concerts");
    isDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Neon Nights Live' })).toBeVisible();
  });

  it('remembers the chosen user in this window', async () => {
    const { unmount } = render(<App />);
    await userEvent.selectOptions(await screen.findByLabelText('Demo: viewing as'), 'Ben');
    unmount();
    render(<App />);
    expect(await screen.findByLabelText('Demo: viewing as')).toHaveDisplayValue('Ben');
  });
});

const EVENT = {
  id: 'event-1',
  name: 'Neon Nights Live',
  venue: 'Riverside Arena, London',
  startsAt: '2027-03-13T19:30:00.000Z',
};
