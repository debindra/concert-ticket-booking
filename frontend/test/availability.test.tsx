import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAvailability } from '../src/hooks/useAvailability';
import { dropConnection, startFakeServer } from './fake-server';

const AVAILABILITY = /\/availability$/;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const tiers = (available: number) => ({ body: { tiers: [{ code: 'VIP', available }] } });

let server: ReturnType<typeof startFakeServer>;
beforeEach(() => {
  vi.useFakeTimers();
  server = startFakeServer();
});

describe('ticket numbers on a slow connection', () => {
  it('appear even when every answer takes longer than the refresh interval', async () => {
    server.on('GET', AVAILABILITY, async () => {
      await wait(6000);
      return tiers(7);
    });
    const { result } = renderHook(() => useAvailability('event-1'));
    await pass(6100);
    expect(result.current.data?.[0]?.available).toBe(7);
  });

  it('show an error when every request fails slowly', async () => {
    server.on('GET', AVAILABILITY, async () => {
      await wait(6000);
      return dropConnection();
    });
    const { result } = renderHook(() => useAvailability('event-1'));
    await pass(6100);
    expect(result.current.hasError).toBe(true);
  });

  it('are never replaced by an older answer that arrives late', async () => {
    let requests = 0;
    server.on('GET', AVAILABILITY, async () => {
      if (++requests > 1) return tiers(2);
      await wait(7000);
      return tiers(9);
    });
    const { result } = renderHook(() => useAvailability('event-1'));
    await pass(8000);
    expect(requests).toBe(2);
    expect(result.current.data?.[0]?.available).toBe(2);
  });
});
