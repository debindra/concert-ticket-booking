import type { FastifyInstance } from 'fastify';
import type { Pool } from '../../shared/db.js';
import { TIER_CODES, type Ticket, type TierCode } from '../../shared/types.js';
import { createTtlCache } from './cache.js';
import {
  getAvailability,
  listAvailableTickets,
  listEvents,
  type TierAvailability,
} from './queries.js';

/**
 * Availability may be about a second old. That is safe because it is only a display: holding a
 * ticket always checks the database, so an old count can never cause a double-booking.
 */
const AVAILABILITY_TTL_MS = 1000;
/** Browsers always ask again; a CDN may answer everyone from one copy for a second. */
const SHARED_CACHE_HEADER = 'public, max-age=0, s-maxage=1';

/** Postgres accepts either case, so without this one event could fill the cache with many keys. */
const cacheableId = (id: string) => id.toLowerCase();

export function catalogRoutes(app: FastifyInstance, { pool }: { pool: Pool }): void {
  const availability = createTtlCache<TierAvailability[]>(AVAILABILITY_TTL_MS);
  const tickets = createTtlCache<Ticket[]>(AVAILABILITY_TTL_MS);

  app.get('/api/events', async () => ({ events: await listEvents(pool) }));

  app.get<{ Params: { id: string } }>('/api/events/:id/availability', async (request, reply) => {
    const id = cacheableId(request.params.id);
    const tiers = await availability.get(id, () => getAvailability(pool, id));
    reply.header('cache-control', SHARED_CACHE_HEADER);
    return { tiers };
  });

  app.get<{ Params: { id: string }; Querystring: { tier: TierCode } }>(
    '/api/events/:id/tickets',
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['tier'],
          properties: { tier: { type: 'string', enum: TIER_CODES } },
        },
      },
    },
    async (request, reply) => {
      const id = cacheableId(request.params.id);
      const { tier } = request.query;
      const available = await tickets.get(`${id}:${tier}`, () =>
        listAvailableTickets(pool, id, tier),
      );
      reply.header('cache-control', SHARED_CACHE_HEADER);
      return { tickets: available };
    },
  );
}
