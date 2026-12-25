import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { TierAvailability } from '../api/types';

const REFRESH_MS = 5_000;

/** What is left in each tier, refreshed every five seconds. */
export function useAvailability(eventId: string) {
  const [data, setData] = useState<TierAvailability[] | null>(null);
  const [hasError, setHasError] = useState(false);
  const lastStarted = useRef(0);
  const lastAnswered = useRef(0);

  const refresh = useCallback(async () => {
    const thisRequest = ++lastStarted.current;
    // A slow, older answer must not replace a newer one. Compare with the last answer and not the
    // last request: on a slow connection a newer request has always started already.
    const acceptAnswer = () => {
      if (thisRequest < lastAnswered.current) return false;
      lastAnswered.current = thisRequest;
      return true;
    };
    try {
      const { tiers } = await api.availability(eventId);
      if (!acceptAnswer()) return;
      setData(tiers);
      setHasError(false);
    } catch {
      if (acceptAnswer()) setHasError(true);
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
