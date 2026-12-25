import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { releaseExpired } from '../src/modules/booking/index.js';
import {
  createSimulatedProvider,
  ProviderUnavailableError,
  recoverPayments,
  type PaymentProvider,
} from '../src/modules/payment/index.js';
import { payBooking } from '../src/modules/payment/pay.js';
import { countRows, hold, passDeadline, resetDb, testConfig, testPool } from './helpers.js';

const charge = vi.fn<PaymentProvider['charge']>();
const provider: PaymentProvider = { charge };
const app = buildApp({ pool: testPool, config: testConfig, provider });

async function holdTwoVip(): Promise<{ id: string; expiresAt: string }> {
  return (await hold(app, [{ tier: 'VIP', quantity: 2 }])).json().booking;
}

function pay(
  bookingId: string,
  { simulate = 'success', key = randomUUID(), user = 'asha' }: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url: `/api/bookings/${bookingId}/payment`,
    headers: { 'x-user-id': user, 'idempotency-key': key },
    payload: { simulate },
  });
}

const soldTickets = () => countRows(`tickets WHERE status = 'sold'`);
const heldTickets = () => countRows(`tickets WHERE status = 'held'`);

beforeEach(async () => {
  await resetDb();
  charge.mockReset();
  charge.mockImplementation(async ({ outcome }) => outcome);
});

describe('paying for a booking', () => {
  it('confirms the booking and sells its tickets', async () => {
    const { id } = await holdTwoVip();
    const response = await pay(id);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      booking: { id, status: 'confirmed' },
      payment: { status: 'succeeded' },
    });
    expect(charge).toHaveBeenCalledWith({
      paymentId: response.json().payment.id,
      amountCents: 20000,
      outcome: 'success',
    });
    expect(await soldTickets()).toBe(2);
  });

  it('keeps the hold and its deadline after a failure, so the buyer can try again', async () => {
    const { id, expiresAt } = await holdTwoVip();
    const failed = await pay(id, { simulate: 'failure' });
    expect(failed.statusCode).toBe(200);
    expect(failed.json()).toMatchObject({
      booking: { status: 'held', expiresAt },
      payment: { status: 'failed' },
    });
    expect(await heldTickets()).toBe(2);

    const retried = await pay(id);
    expect(retried.json()).toMatchObject({
      booking: { status: 'confirmed' },
      payment: { status: 'succeeded' },
    });
  });

  it('charges once when a request is repeated', async () => {
    const { id } = await holdTwoVip();
    const first = await pay(id, { key: 'same' });
    const second = await pay(id, { key: 'same' });
    expect(second.statusCode).toBe(200);
    expect(second.json().payment).toEqual(first.json().payment);
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it('charges once when 10 payments arrive together', async () => {
    const { id } = await holdTwoVip();
    let finishCharge = () => {};
    charge.mockImplementation(
      () => new Promise((resolve) => (finishCharge = () => resolve('success'))),
    );
    const requests = Array.from({ length: 10 }, () => pay(id));
    // Nine are refused while the charge is still running; only then does the charge finish.
    let refused = 0;
    await new Promise<void>((resolve) => {
      for (const request of requests) {
        void request.then((response) => {
          if (response.statusCode === 409 && ++refused === 9) resolve();
        });
      }
    });
    finishCharge();
    const responses = await Promise.all(requests);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(responses.filter((r) => r.statusCode === 200)).toHaveLength(1);
    for (const response of responses.filter((r) => r.statusCode === 409)) {
      expect(response.json().error.code).toBe('PAYMENT_IN_PROGRESS');
    }
  });

  it('refunds a payment that succeeds after the hold was released', async () => {
    const { id } = await holdTwoVip();
    charge.mockImplementation(async () => {
      await passDeadline(id);
      await releaseExpired(testPool);
      return 'success';
    });
    const response = await pay(id);
    expect(response.json()).toMatchObject({
      booking: { status: 'expired' },
      payment: { status: 'refunded' },
    });
    expect(await countRows(`tickets WHERE status <> 'available'`)).toBe(0);
  });

  it('honours a payment that finishes late when nothing has released the hold', async () => {
    const { id } = await holdTwoVip();
    charge.mockImplementation(async () => {
      await passDeadline(id);
      return 'success';
    });
    expect((await pay(id)).json().booking.status).toBe('confirmed');
    expect(await soldTickets()).toBe(2);
  });

  it('does not start a payment after the deadline', async () => {
    const { id } = await holdTwoVip();
    await passDeadline(id);
    const response = await pay(id);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('HOLD_EXPIRED');
    expect(charge).not.toHaveBeenCalled();
  });

  it('does not charge again for a confirmed booking', async () => {
    const { id } = await holdTwoVip();
    await pay(id);
    const response = await pay(id);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('BOOKING_NOT_HELD');
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it('keeps the hold when the provider is unavailable', async () => {
    const { id } = await holdTwoVip();
    charge.mockRejectedValueOnce(new ProviderUnavailableError());
    const response = await pay(id);
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('PAYMENT_UNAVAILABLE');
    expect(response.headers['retry-after']).toBe('1');
    expect(await countRows(`payments WHERE status = 'failed'`)).toBe(1);
    expect((await pay(id)).json().booking.status).toBe('confirmed');
  });

  it('does not allow a second charge when the result is unknown', async () => {
    const { id } = await holdTwoVip();
    charge.mockRejectedValueOnce(new Error('socket timed out'));
    const response = await pay(id);
    expect(response.json()).toMatchObject({
      booking: { status: 'held' },
      payment: { status: 'processing' },
    });
    expect((await pay(id)).json().error.code).toBe('PAYMENT_IN_PROGRESS');
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it('reports the error behind an unknown result', async () => {
    const { id } = await holdTwoVip();
    const error = new Error('socket timed out');
    charge.mockRejectedValueOnce(error);
    const onUnknownResult = vi.fn();
    const input = { userId: 'asha', bookingId: id, idempotencyKey: 'key', simulate: 'success' } as const;
    await payBooking({ pool: testPool, provider }, input, onUnknownResult);
    expect(onUnknownResult).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("returns 404 for someone else's booking and 400 for an unknown outcome", async () => {
    const { id } = await holdTwoVip();
    expect((await pay(id, { user: 'ben' })).statusCode).toBe(404);
    expect((await pay(id, { simulate: 'maybe' })).statusCode).toBe(400);
    expect(charge).not.toHaveBeenCalled();
  });
});

describe('recovering interrupted payments', () => {
  /** Leaves a payment processing, as a server crash in the middle of a charge would. */
  async function interruptPayment(age: string): Promise<string> {
    const { id } = await holdTwoVip();
    charge.mockRejectedValueOnce(new Error('server stopped'));
    await pay(id);
    await testPool.query(`UPDATE payments SET created_at = now() - $1::interval`, [age]);
    charge.mockClear();
    return id;
  }

  it('finishes an old payment with its original ID, once', async () => {
    await interruptPayment('31 seconds');
    const { rows } = await testPool.query('SELECT id FROM payments');
    expect(await recoverPayments({ pool: testPool, provider }, vi.fn())).toBe(1);
    expect(charge).toHaveBeenCalledWith(expect.objectContaining({ paymentId: rows[0].id }));
    expect(await soldTickets()).toBe(2);
    expect(await recoverPayments({ pool: testPool, provider }, vi.fn())).toBe(0);
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it('leaves a payment that may still be running', async () => {
    await interruptPayment('5 seconds');
    expect(await recoverPayments({ pool: testPool, provider }, vi.fn())).toBe(0);
    expect(charge).not.toHaveBeenCalled();
  });

  it('reports a failure and tries again next time', async () => {
    await interruptPayment('31 seconds');
    const onError = vi.fn();
    charge.mockRejectedValueOnce(new Error('still down'));
    expect(await recoverPayments({ pool: testPool, provider }, onError)).toBe(0);
    expect(onError).toHaveBeenCalledOnce();
    expect(await recoverPayments({ pool: testPool, provider }, onError)).toBe(1);
  });
});

describe('the simulated provider', () => {
  it('returns the requested outcome', async () => {
    const simulated = createSimulatedProvider(1);
    const request = { paymentId: 'p', amountCents: 100 };
    expect(await simulated.charge({ ...request, outcome: 'success' })).toBe('success');
    expect(await simulated.charge({ ...request, outcome: 'failure' })).toBe('failure');
  });
});
