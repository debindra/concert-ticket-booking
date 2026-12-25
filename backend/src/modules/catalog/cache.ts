export interface TtlCache<T> {
  get(key: string, load: () => Promise<T>): Promise<T>;
}

/**
 * Remembers each value for `ttlMs`. Simultaneous requests for a missing value share one load, so
 * a busy sale sends about one query per second to the database instead of thousands.
 */
export function createTtlCache<T>(ttlMs: number, now: () => number = Date.now): TtlCache<T> {
  const entries = new Map<string, { value: Promise<T>; expiresAt: number }>();

  return {
    get(key, load) {
      const cached = entries.get(key);
      if (cached && now() < cached.expiresAt) return cached.value;

      // The entry stays valid while it loads; its lifetime starts when the value arrives.
      const entry = { value: load(), expiresAt: Infinity };
      entries.set(key, entry);
      entry.value.then(
        () => {
          entry.expiresAt = now() + ttlMs;
        },
        // Forget failures so that the next request tries again.
        () => entries.delete(key),
      );
      return entry.value;
    },
  };
}
