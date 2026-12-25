import type { FastifyInstance } from 'fastify';
import { requireIdempotencyKey, requireUserId } from '../../shared/headers.js';
import { payBooking, type PaymentDeps } from './pay.js';
import type { PaymentOutcome } from './provider.js';

const paymentBody = {
  type: 'object',
  required: ['simulate'],
  properties: { simulate: { type: 'string', enum: ['success', 'failure'] } },
} as const;

export function paymentRoutes(app: FastifyInstance, deps: PaymentDeps): void {
  app.post<{ Params: { id: string }; Body: { simulate: PaymentOutcome } }>(
    '/api/bookings/:id/payment',
    { schema: { body: paymentBody } },
    (request) =>
      payBooking(
        deps,
        {
          userId: requireUserId(request),
          bookingId: request.params.id,
          idempotencyKey: requireIdempotencyKey(request),
          simulate: request.body.simulate,
        },
        (error) => request.log.error(error, 'The result of a charge is unknown'),
      ),
  );
}
