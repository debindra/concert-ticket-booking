import { useEffect, useMemo, useState } from 'react';

/**
 * Whole seconds until `expiresAt`. It measures from the server's own time, so a wrong clock on the
 * buyer's computer does not matter.
 */
export function useCountdown(expiresAt: string, serverTime: string): number {
  const deadline = useMemo(
    () => Date.now() + Date.parse(expiresAt) - Date.parse(serverTime),
    [expiresAt, serverTime],
  );
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  // `now` can be slightly older than a new deadline, so never show more than the real time left.
  const longest = Date.parse(expiresAt) - Date.parse(serverTime);
  return Math.max(0, Math.ceil(Math.min(deadline - now, longest) / 1000));
}
