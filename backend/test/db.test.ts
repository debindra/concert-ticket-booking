import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createPool, warmUp, withTransaction } from '../src/shared/db.js';
import { testConfig, testPool } from './helpers.js';

/** Passes data on to the test database until `freeze` is called, then silently drops it all. */
async function startFreezableProxy() {
  const target = new URL(testConfig.databaseUrl);
  const sockets: net.Socket[] = [];
  let isFrozen = false;
  const server = net.createServer((client) => {
    const database = net.connect(Number(target.port), target.hostname);
    sockets.push(client, database);
    client.on('data', (data) => isFrozen || database.write(data));
    database.on('data', (data) => isFrozen || client.write(data));
    for (const socket of [client, database]) socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });

  const url = new URL(target);
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as net.AddressInfo).port);
  return { databaseUrl: url.href, freeze: () => (isFrozen = true) };
}

describe('database connections', () => {
  // Without a listener for the lost connection, Node would end the whole process here.
  it('fails only the open transaction when its connection is lost', async () => {
    const work = withTransaction(testPool, async (tx) => {
      const { rows } = await tx.query('SELECT pg_backend_pid() AS pid');
      await testPool.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
      await sleep(100);
      await tx.query('SELECT 1');
    });
    await expect(work).rejects.toThrow();
    expect((await testPool.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
  });

  it('stops a query that runs too long', async () => {
    const pool = createPool(testConfig, { queryTimeoutMs: 200 });
    onTestFinished(() => pool.end());
    await expect(pool.query('SELECT pg_sleep(3)')).rejects.toMatchObject({ code: '57014' });
  });

  it('gives up on a query when the database goes silent', async () => {
    const proxy = await startFreezableProxy();
    const pool = createPool(proxy, { queryTimeoutMs: 200 });
    await pool.query('SELECT 1');
    proxy.freeze();
    const result = await Promise.race([
      pool.query('SELECT 1').then(
        () => 'answered',
        () => 'gave up',
      ),
      sleep(4000, 'still waiting'),
    ]);
    expect(result).toBe('gave up');
  });

  it('opens every connection before the first request', async () => {
    const pool = createPool(testConfig);
    onTestFinished(() => pool.end());
    await warmUp(pool);
    expect(pool.totalCount).toBe(20);
    expect(pool.idleCount).toBe(20);
  });

  // Otherwise the first buyers after a quiet minute would all wait for new connections.
  it('keeps its connections open through a quiet time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());
    const pool = createPool(testConfig);
    onTestFinished(() => pool.end());
    await warmUp(pool);
    vi.advanceTimersByTime(60_000);
    expect(pool.totalCount).toBe(20);
  });
});
