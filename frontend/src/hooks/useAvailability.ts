import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { TierAvailability } from '../api/types';

const REFRESH_MS = 5_000;

/** What is left in each tier, refreshed every five seconds. */
export function useAvailability(eventId: string) {
  const [data, setData] = useState<TierAvailability[] | null>(null);
  const [hasError, setHasError] = useState(false);
  const latestRequest = useRef(0);

  const refresh = useCallback(async () => {
    const thisRequest = ++latestRequest.current;
    try {
      const { tiers } = await api.availability(eventId);
      // A slow, older answer must not replace a newer one.
      if (thisRequest !== latestRequest.current) return;
      setData(tiers);
      setHasError(false);
    } catch {
      if (thisRequest === latestRequest.current) setHasError(true);
    }
  }, [eventId]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return { data, hasError, refresh };
}
