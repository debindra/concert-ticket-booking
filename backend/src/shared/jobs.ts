/**
 * Runs `run` again and again, waiting `intervalMs` after each run finishes, so runs never overlap.
 * Returns a function that stops the job and waits for the current run to end.
 */
export function startJob(
  intervalMs: number,
  run: () => Promise<unknown>,
  onError: (error: unknown) => void,
): () => Promise<void> {
  let stopped = false;
  let current: Promise<void> = Promise.resolve();
  let timer = setTimeout(tick, intervalMs);

  function tick(): void {
    current = run()
      .then(() => undefined, onError)
      .then(() => {
        if (!stopped) timer = setTimeout(tick, intervalMs);
      });
  }

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
  };
}
