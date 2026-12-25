import type { FastifyInstance } from 'fastify';
import type { Pool } from '../../shared/db.js';
import { requireIdempotencyKey, requireUserId } from '../../shared/headers.js';
import { createHold } from './hold.js';
import { cancelBooking, clearHistory, getBooking, listBookings } from './lifecycle.js';
import type { OrderItem, PaymentPort } from './types.js';

/** Checks only the shape. The booking rules live in hold.ts, where they return clearer errors. */
const holdBody = {
  type: 'object',
  required: ['eventId', 'items'],
  properties: {
    eventId: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['tier', 'quantity'],
        properties: { tier: { type: 'string' }, quantity: { type: 'number' } },
      },
    },
  },
} as const;

export interface BookingRouteDeps {
  pool: Pool;
  payments: PaymentPort;
}

export function bookingRoutes(app: FastifyInstance, { pool, payments }: BookingRouteDeps): void {
  app.post<{ Body: { eventId: string; items: OrderItem[] } }>(
    '/api/bookings',
    { schema: { body: holdBody } },
    async (request, reply) => {
      const { booking, replayed } = await createHold(pool, {
        userId: requireUserId(request),
        idempotencyKey: requireIdempotencyKey(request),
        eventId: request.body.eventId,
        items: request.body.items,
      });
      return reply.status(replayed ? 200 : 201).send({ booking });
    },
  );

  app.get('/api/bookings', async (request) => ({
    bookings: await listBookings(pool, requireUserId(request)),
  }));

  app.post('/api/bookings/clear-history', async (request) => ({
    cleared: await clearHistory(pool, payments, requireUserId(request)),
  }));

  app.get<{ Params: { id: string } }>('/api/bookings/:id', (request) =>
    getBooking(pool, payments, requireUserId(request), request.params.id),
  );

  app.post<{ Params: { id: string } }>('/api/bookings/:id/cancel', async (request) => ({
    booking: await cancelBooking(pool, payments, requireUserId(request), request.params.id),
  }));
}
