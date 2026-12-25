import type {
  Booking,
  BookingWithPayment,
  ConcertEvent,
  OrderItem,
  PaymentOutcome,
  Ticket,
  TierAvailability,
  TierCode,
} from './types';

const TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** We never got a clear answer, so the server may or may not have done the work. */
  get isOutcomeUnknown(): boolean {
    return this.code === 'NETWORK' || this.code === 'INTERNAL';
  }
}

interface RequestOptions {
  userId?: string;
  idempotencyKey?: string;
  body?: unknown;
}

async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.userId) headers['x-user-id'] = options.userId;
  if (options.idempotencyKey) headers['idempotency-key'] = options.idempotencyKey;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  let response: Response;
  let data;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await response.json();
  } catch {
    // No connection, a timeout, or an answer from something other than our API.
    throw new ApiError(0, 'NETWORK', "We couldn't reach the server.");
  }
  if (!response.ok) {
    const { code = 'NETWORK', message = 'Something went wrong.', details } = data?.error ?? {};
    throw new ApiError(response.status, code, message, details);
  }
  return data as T;
}

export const api = {
  events: () => request<{ events: ConcertEvent[] }>('GET', '/api/events'),

  availability: (eventId: string) =>
    request<{ tiers: TierAvailability[] }>('GET', `/api/events/${eventId}/availability`),

  tickets: (eventId: string, tier: TierCode) =>
    request<{ tickets: Ticket[] }>('GET', `/api/events/${eventId}/tickets?tier=${tier}`),

  hold: (userId: string, idempotencyKey: string, eventId: string, items: OrderItem[]) =>
    request<{ booking: Booking }>('POST', '/api/bookings', {
      userId,
      idempotencyKey,
      body: { eventId, items },
    }),

  bookings: (userId: string) =>
    request<{ bookings: Booking[] }>('GET', '/api/bookings', { userId }),

  clearHistory: (userId: string) =>
    request<{ cleared: number }>('POST', '/api/bookings/clear-history', { userId }),

  booking: (userId: string, id: string) =>
    request<BookingWithPayment>('GET', `/api/bookings/${id}`, { userId }),

  pay: (userId: string, idempotencyKey: string, id: string, simulate: PaymentOutcome) =>
    request<BookingWithPayment>('POST', `/api/bookings/${id}/payment`, {
      userId,
      idempotencyKey,
      body: { simulate },
    }),

  cancel: (userId: string, id: string) =>
    request<{ booking: Booking }>('POST', `/api/bookings/${id}/cancel`, { userId }),
};
