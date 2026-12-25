import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { startJob } from '../src/shared/jobs.js';

describe('startJob', () => {
  it('never overlaps runs, and stop waits for the current one', async () => {
    let running = 0;
    let mostAtOnce = 0;
    let finished = 0;
    const stop = startJob(1, async () => {
      mostAtOnce = Math.max(mostAtOnce, ++running);
      await sleep(15);
      running--;
      finished++;
    }, vi.fn());
    await sleep(50);
    await stop();
    expect(mostAtOnce).toBe(1);
    expect(running).toBe(0);
    const finishedAtStop = finished;
    expect(finishedAtStop).toBeGreaterThan(1);
    await sleep(30);
    expect(finished).toBe(finishedAtStop);
  });

  it('reports an error and keeps going', async () => {
    const onError = vi.fn();
    let runs = 0;
    const stop = startJob(1, async () => {
      if (++runs === 1) throw new Error('database is down');
    }, onError);
    await sleep(30);
    await stop();
    expect(onError).toHaveBeenCalledOnce();
    expect(runs).toBeGreaterThan(1);
  });
});
