import type { FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

const MAX_LENGTH = 200;

function requiredHeader(request: FastifyRequest, name: string): string {
  const value = request.headers[name];
  if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_LENGTH) {
    throw new AppError(400, 'INVALID_REQUEST', `The ${name} header is required.`);
  }
  return value.trim();
}

/** The mocked user. There is no auth, so the server trusts this; a real system must not. */
export function requireUserId(request: FastifyRequest): string {
  return requiredHeader(request, 'x-user-id');
}

export function requireIdempotencyKey(request: FastifyRequest): string {
  return requiredHeader(request, 'idempotency-key');
}
