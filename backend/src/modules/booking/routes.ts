import type { FastifyInstance } from 'fastify';
import type { Pool } from '../../shared/db.js';
import { requireIdempotencyKey, requireUserId } from '../../shared/headers.js';
import { createHold } from './hold.js';
import type { OrderItem } from './types.js';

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

export function bookingRoutes(app: FastifyInstance, { pool }: { pool: Pool }): void {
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
}
