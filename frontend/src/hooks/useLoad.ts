import { useCallback, useEffect, useState } from 'react';

/**
 * Loads data once, and again when `load` or `version` changes or `reload` is called. The old data
 * stays while new data loads. `load` must be a stable function, or it loads on every render.
 */
export function useLoad<T>(load: () => Promise<T>, version?: unknown) {
  const [data, setData] = useState<T | null>(null);
  const [hasError, setHasError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    load().then(
      (result) => {
        if (!isCurrent) return;
        setData(result);
        setHasError(false);
      },
      () => isCurrent && setHasError(true),
    );
    return () => {
      isCurrent = false;
    };
  }, [load, version, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data, hasError, reload };
}
