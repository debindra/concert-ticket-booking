interface Lane<T> {
  /** Settles when the run that is going on now has ended. */
  current: Promise<void>;
  /** The run that waits for `current`. Callers that arrive before it starts all share it. */
  waiting: Promise<T> | null;
}

/**
 * Lets many simultaneous callers share one run of the same work, instead of each doing it alone.
 *
 * A caller never joins a run that has already started, because that run may have read the database
 * before the caller needed it. It waits for the next run, so its answer is always at least as new
 * as its question. However many callers arrive at once, at most one run is going on and one is
 * waiting for each key.
 *
 * All callers for one key must pass work that gives the same answer: only the first one's is used.
 */
export function createSharedRun<T>(): (key: string, run: () => Promise<T>) => Promise<T> {
  const lanes = new Map<string, Lane<T>>();

  return (key, run) => {
    const lane = lanes.get(key) ?? { current: Promise.resolve(), waiting: null };
    lanes.set(key, lane);
    if (lane.waiting) return lane.waiting;

    const result = lane.current.then(() => {
      // From here on the run has started, so later callers need the one after it.
      lane.waiting = null;
      return run();
    });
    lane.waiting = result;
    // A failed run must not stop the next one. Its own callers still get the failure.
    const ended = result.then(
      () => undefined,
      () => undefined,
    );
    lane.current = ended;
    // Forget a key once nothing is going on, so that the map does not grow with every key seen.
    void ended.then(() => {
      if (lane.current === ended && !lane.waiting) lanes.delete(key);
    });
    return result;
  };
}
