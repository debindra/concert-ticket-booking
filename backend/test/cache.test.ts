import { describe, expect, it, vi } from 'vitest';
import { createTtlCache } from '../src/modules/catalog/cache.js';

describe('createTtlCache', () => {
  it('shares one load between simultaneous requests', async () => {
    const load = vi.fn(async () => 'value');
    const cache = createTtlCache<string>(1000);
    const results = await Promise.all(Array.from({ length: 10 }, () => cache.get('key', load)));
    expect(results).toEqual(Array(10).fill('value'));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('loads again once the entry is 1000 ms old', async () => {
    let now = 0;
    let version = 0;
    const load = async () => ++version;
    const cache = createTtlCache<number>(1000, () => now);
    expect(await cache.get('key', load)).toBe(1);
    now = 999;
    expect(await cache.get('key', load)).toBe(1);
    now = 1000;
    expect(await cache.get('key', load)).toBe(2);
  });

  it('keeps different keys apart', async () => {
    const cache = createTtlCache<string>(1000);
    expect(await cache.get('a', async () => 'A')).toBe('A');
    expect(await cache.get('b', async () => 'B')).toBe('B');
  });

  it('does not remember a failed load', async () => {
    const cache = createTtlCache<string>(1000);
    await expect(cache.get('key', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await cache.get('key', async () => 'recovered')).toBe('recovered');
  });
});
