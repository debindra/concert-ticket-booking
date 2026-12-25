import { vi } from 'vitest';

export interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}
type Reply = { status?: number; body: unknown };
type Handler = (call: Call) => Reply | Promise<Reply>;

/** Answers fetch() like the backend. A handler added later wins over an earlier one. */
export function startFakeServer() {
  const calls: Call[] = [];
  const handlers: { method: string; path: RegExp; handler: Handler }[] = [];
  const available = { VIP: 20, FRONT_ROW: 50, GA: 500 };
  const held = { VIP: 0, FRONT_ROW: 0, GA: 0 };

  const on = (method: string, path: RegExp, handler: Handler) =>
    handlers.unshift({ method, path, handler });

  on('GET', /^\/api\/events$/, () => ({
    body: {
      events: [
        {
          id: 'event-1',
          name: 'Neon Nights Live',
          venue: 'Riverside Arena, London',
          startsAt: '2027-03-13T19:30:00.000Z',
          timeZone: 'Europe/London',
          hasStarted: false,
        },
      ],
    },
  }));
  on('GET', /\/availability$/, () => ({
    body: {
      tiers: [
        {
          code: 'VIP',
          priceCents: 10000,
          isNumbered: true,
          available: available.VIP,
          held: held.VIP,
          total: 20,
        },
        {
          code: 'FRONT_ROW',
          priceCents: 5000,
          isNumbered: true,
          available: available.FRONT_ROW,
          held: held.FRONT_ROW,
          total: 50,
        },
        {
          code: 'GA',
          priceCents: 1000,
          isNumbered: false,
          available: available.GA,
          held: held.GA,
          total: 500,
        },
      ],
    },
  }));
  on('GET', /\/tickets\?tier=VIP$/, () => ({
    body: {
      tickets: [
        { id: 3, rowLabel: 'A', seatNo: 3 },
        { id: 11, rowLabel: 'B', seatNo: 1 },
      ],
    },
  }));
  on('GET', /^\/api\/bookings$/, () => ({ body: { bookings: [] } }));

  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    const call: Call = {
      method: init.method ?? 'GET',
      path,
      headers: Object.fromEntries(new Headers(init.headers)),
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
    calls.push(call);
    const match = handlers.find((h) => h.method === call.method && h.path.test(path));
    if (!match) throw new Error(`Fake server has no answer for ${call.method} ${path}`);
    const { status = 200, body } = await match.handler(call);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });

  return {
    calls,
    available,
    held,
    on,
    sent: (method: string, path: RegExp) =>
      calls.filter((call) => call.method === method && path.test(call.path)),
  };
}

export const apiError = (status: number, code: string, details?: unknown): Reply => ({
  status,
  body: { error: { code, message: `Server message for ${code}`, details } },
});

/** What fetch does when the connection drops. */
export function dropConnection(): never {
  throw new TypeError('Failed to fetch');
}
