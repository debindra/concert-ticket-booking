import cors from '@fastify/cors';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { bookingRoutes } from './modules/booking/index.js';
import { catalogRoutes } from './modules/catalog/index.js';
import {
  createSimulatedProvider,
  paymentPort,
  paymentRoutes,
  type PaymentProvider,
} from './modules/payment/index.js';
import type { Config } from './shared/config.js';
import type { Pool } from './shared/db.js';
import { AppError } from './shared/errors.js';

export interface AppDeps {
  pool: Pool;
  config: Config;
  /** Replaced in tests. */
  provider?: PaymentProvider;
}

/** Connects the modules. It does not listen on a port, so tests can call it directly. */
export function buildApp({
  pool,
  config,
  provider = createSimulatedProvider(),
}: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: { level: config.logLevel },
    // Reject wrong types instead of quietly converting them, such as "2" to 2.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });

  app.register(cors, { origin: config.corsOrigin });

  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send(errorBody('NOT_FOUND', 'This address does not exist.')),
  );

  app.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      // Every 503 we send is temporary, so tell the client when to come back.
      if (error.status === 503) reply.header('retry-after', '1');
      return reply.status(error.status).send(errorBody(error.code, error.message, error.details));
    }
    // Fastify's own client errors, such as malformed JSON or a failed schema check.
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.status(error.statusCode).send(errorBody('INVALID_REQUEST', error.message));
    }
    // Log the cause, but never send internal details to the client.
    request.log.error(error);
    return reply.status(500).send(errorBody('INTERNAL', 'Something went wrong. Please try again.'));
  });

  app.get('/health', async (request, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ok' };
    } catch (error) {
      request.log.error(error);
      return reply.status(503).send({ status: 'unavailable' });
    }
  });

  catalogRoutes(app, { pool });
  bookingRoutes(app, { pool, payments: paymentPort });
  paymentRoutes(app, { pool, provider });

  return app;
}

function errorBody(code: string, message: string, details?: unknown) {
  return { error: { code, message, details } };
}
