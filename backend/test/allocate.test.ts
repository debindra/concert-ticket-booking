import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { allocateTogether } from '../src/modules/booking/allocate.js';
import { DEMO_EVENT_ID } from '../src/shared/seed.js';
import { hold, inRolledBackTx, leaveVipSeats, resetDb, testConfig, testPool } from './helpers.js';

const app = buildApp({ pool: testPool, config: testConfig });
const ROW_B_1_TO_8 = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'];

type Seat = { rowLabel: string; seatNo: number };
const names = (tickets: Seat[] | null) => tickets?.map((t) => t.rowLabel + t.seatNo).sort();

async function holdVip(quantity: number) {
  const { booking } = (await hold(app, [{ tier: 'VIP', quantity }])).json();
  const item = booking.items[0];
  return { seats: names(item.tickets), together: item.seatedTogether };
}

describe('seating a group', () => {
  beforeEach(resetDb);

  it('uses the smallest gap that fits', async () => {
    await leaveVipSeats('A3', 'A4', ...ROW_B_1_TO_8);
    expect(await holdVip(2)).toEqual({ seats: ['A3', 'A4'], together: true });
  });

  it('skips a gap that is too small', async () => {
    await leaveVipSeats('A3', 'A4', ...ROW_B_1_TO_8);
    expect(await holdVip(3)).toEqual({ seats: ['B1', 'B2', 'B3'], together: true });
  });

  it('gives a lone seat to a single buyer first', async () => {
    await leaveVipSeats('A8', ...ROW_B_1_TO_8);
    expect(await holdVip(1)).toEqual({ seats: ['A8'], together: true });
  });

  it('does not treat the end of one row and the start of the next as neighbours', async () => {
    await leaveVipSeats('A10', 'B1');
    expect(await holdVip(2)).toEqual({ seats: ['A10', 'B1'], together: false });
  });

  it('splits the group and says so when no gap fits', async () => {
    await leaveVipSeats('A4', 'A5', 'B1');
    expect(await holdVip(3)).toEqual({ seats: ['A4', 'A5', 'B1'], together: false });
  });

  it('moves to another gap, without waiting, when the best one is locked', async () => {
    await leaveVipSeats('A3', 'A4', 'B1', 'B2', 'B3');
    await inRolledBackTx(async (asha) => {
      expect(names(await allocateTogether(asha, DEMO_EVENT_ID, 'VIP', 2))).toEqual(['A3', 'A4']);
      await inRolledBackTx(async (ben) => {
        expect(names(await allocateTogether(ben, DEMO_EVENT_ID, 'VIP', 2))).toEqual(['B1', 'B2']);
      });
    });
  });

  it('keeps no seats locked from a gap it could not take completely', async () => {
    await leaveVipSeats('A3', 'A4');
    await inRolledBackTx(async (asha) => {
      await asha.query(`SELECT id FROM tickets WHERE row_label = 'A' AND seat_no = 4 FOR UPDATE`);
      await inRolledBackTx(async (ben) => {
        expect(await allocateTogether(ben, DEMO_EVENT_ID, 'VIP', 2)).toBeNull();
        // A3 was locked for a moment. Another buyer must be able to take it now.
        await inRolledBackTx((carl) =>
          carl.query(`SELECT id FROM tickets WHERE row_label = 'A' AND seat_no = 3 FOR UPDATE NOWAIT`),
        );
      });
    });
  });
});
