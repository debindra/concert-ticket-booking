import { describe, expect, it } from 'vitest';
import { createSharedRun } from '../src/shared/shared-run.js';

/** A job that the test finishes by hand, and that records when each run started. */
function manualJob() {
  const finish: Array<(value: number) => void> = [];
  const fail: Array<(error: Error) => void> = [];
  const run = () =>
    new Promise<number>((resolve, reject) => {
      finish.push(resolve);
      fail.push(reject);
    });
  return { run, finish, fail, started: () => finish.length };
}

/** Lets the promises that are ready run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('createSharedRun', () => {
  it('shares one run between simultaneous callers', async () => {
    const job = manualJob();
    const shared = createSharedRun<number>();
    const callers = Array.from({ length: 10 }, () => shared('key', job.run));
    await settle();
    expect(job.started()).toBe(1);
    job.finish[0]!(7);
    expect(await Promise.all(callers)).toEqual(Array(10).fill(7));
  });

  it('gives a caller that arrives during a run a new run, which starts after the first ends', async () => {
    const job = manualJob();
    const shared = createSharedRun<number>();
    const first = shared('key', job.run);
    await settle();

    // The first run may have read the database before these callers had their problem, so its
    // answer is too old for them.
    const late = [shared('key', job.run), shared('key', job.run)];
    await settle();
    expect(job.started()).toBe(1);

    job.finish[0]!(1);
    expect(await first).toBe(1);
    await settle();
    expect(job.started()).toBe(2);
    job.finish[1]!(2);
    expect(await Promise.all(late)).toEqual([2, 2]);
  });

  it('keeps different keys apart', async () => {
    const shared = createSharedRun<string>();
    const [a, b] = await Promise.all([shared('a', async () => 'A'), shared('b', async () => 'B')]);
    expect([a, b]).toEqual(['A', 'B']);
  });

  it('passes a failure to the callers of that run only', async () => {
    const job = manualJob();
    const shared = createSharedRun<number>();
    const first = shared('key', job.run);
    await settle();
    const second = shared('key', job.run);
    job.fail[0]!(new Error('down'));
    await expect(first).rejects.toThrow('down');
    await settle();
    job.finish[1]!(2);
    expect(await second).toBe(2);
  });

  it('runs again for a caller that arrives after everything has finished', async () => {
    let runs = 0;
    const shared = createSharedRun<number>();
    expect(await shared('key', async () => ++runs)).toBe(1);
    expect(await shared('key', async () => ++runs)).toBe(2);
  });
});
